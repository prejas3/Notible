import type { ContentIndexEntry, PluginObject, ViewMount } from "../../packages/plugin-api/src/index.ts";
import "./surface.css";
import "./workspace-dashboard-ui.css";
import { defaultStatus, isClosedStatus, NEW_PROJECT_PROPS, statusLabel as formatStatusLabel } from "./task-statuses.ts";
import { CONTAINER_TYPES, descendantsOf } from "./workspace-objects.ts";
import { formatTimestamp } from "../../src/core/ui/logic.ts";
import { appLocale } from "./app-locale.ts";

/**
 * The workspace dashboard, written against the **public** plugin contract.
 *
 * This is deliberate dogfooding. Every other builtin surface renders through
 * Core's privileged React path; this one gets exactly what a stranger's plugin
 * gets — `mount`, `context.data`, `context.data.index`, `openObject` — so that
 * "is the API good enough to build a real product surface with?" has an
 * answer that is demonstrated rather than asserted.
 *
 * It replaces a read-only list of deadlines. The complaint that produced this
 * rewrite was precise: you could see what was due but you could not get *into*
 * a project from here, so the view was a report rather than a place to start
 * work from.
 */

const DAY_MS = 86_400_000;
/** How far ahead "coming up" reaches. Two weeks fits on one screen. */
const HORIZON_DAYS = 14;
/** Titles Sync ("(conflict copy — device, date)") and Teams ("(conflict copy,
 * name)") give the losing version. No `$` anchor: Sync may truncate the title. */
export const isConflictCopy = (title: string | null | undefined) => /\(conflict copy\b/.test(title ?? "");
function normalizeStatus(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function propsOf(object: PluginObject): Record<string, unknown> {
  try {
    const parsed = JSON.parse(object.props) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** CCS/1 RULE:Only explicit deadlines qualify. Calendar dates use local days. */
function dueOf(object: PluginObject): number | null {
  const { due, targetDate } = propsOf(object);
  for (const raw of [due, targetDate]) {
    if (typeof raw !== "string") continue;
    const date = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/)?.[1];
    if (!date) continue;
    const calendarDay = new Date(date);
    if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== date) continue;
    const time = new Date(raw === date ? date + "T00:00:00" : raw).getTime();
    if (Number.isFinite(time)) return time;
  }
  return null;
}

function dayDiff(time: number, today: number): number {
  return Math.round((new Date(time).setHours(0, 0, 0, 0) - today) / DAY_MS);
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * Whole sentences with a `{count}`, never "za" + n + "dni".
 *
 * This surface was written in Polish, hardcoded, before the application had a
 * translation layer at all. Fragments glued around a number cannot be
 * translated in either direction — their order is fixed here, in the code, so
 * no locale file could repair the grammar of a language that puts them
 * elsewhere.
 */
function whenLabel(days: number, t: Translate): string {
  if (!Number.isFinite(days)) return t("No due date");
  if (days < 0) return days === -1 ? t("yesterday") : t("{count} days ago", { count: Math.abs(days) });
  if (days === 0) return t("today");
  if (days === 1) return t("tomorrow");
  return t("in {count} days", { count: days });
}

function el(tag: string, text?: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** A row that opens something when clicked. Buttons, not divs: this view is
 * navigation, and navigation has to work from the keyboard. */
function openRow(label: string, meta: string, onOpen: () => void, className = "wd-row"): HTMLElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.append(el("span", label, "wd-row-label"));
  if (meta) node.append(el("span", meta, "wd-row-meta"));
  node.addEventListener("click", onOpen);
  return node;
}

/** Object types Triage can hold before it's sorted into a project. */
const TRIAGE_TYPES = new Set(["task", "issue"]);
const TRIAGE_TYPE_OPTIONS = ["task", "issue", "note"];

function section(title: string, count?: number): HTMLElement {
  const node = el("section", undefined, "wd-section");
  const heading = el("div", undefined, "wd-section-head");
  heading.append(el("h3", title, "wd-section-title"));
  if (count !== undefined) heading.append(el("span", String(count), "wd-section-count"));
  node.append(heading);
  return node;
}

/** Types that are a unit of work, so "no due date" is worth surfacing for
 * them and not for every stray note. */
const WORK_TYPES = new Map([
  ["task", "Task"], ["issue", "Issue"], ["milestone", "Milestone"], ["cycle", "Cycle"], ["release", "Release"],
]);

const PRIORITY_RANK = new Map([["urgent", 4], ["high", 3], ["medium", 2], ["low", 1]]);

function readableLabel(value: string): string {
  const words = normalizeStatus(value).replaceAll("-", " ");
  if (words === "todo") return "To do";
  if (words === "review") return "In review";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function textProp(object: PluginObject, key: string): string {
  const value = propsOf(object)[key];
  return typeof value === "string" ? value : "";
}

function statusLabel(object: PluginObject, t: Translate): string {
  const status = normalizeStatus(textProp(object, "status"));
  if (!status) return t("No status");
  if (status === "active" && object.type === "cycle") return t("Active (cycle status)").replace(/ \(cycle status\)$/, "");
  return formatStatusLabel(status, t);
}

/** The counts strip. The state of the workspace has to be legible before you
 * read a single row. */
function metrics(entries: Array<[string, number]>): HTMLElement {
  const row = el("div", undefined, "wd-metrics");
  for (const [label, value] of entries) {
    const cell = el("div", undefined, "wd-metric");
    cell.append(el("strong", String(value), "wd-metric-value"));
    cell.append(el("span", label, "wd-metric-label"));
    row.append(cell);
  }
  return row;
}

/**
 * "Bez terminu" is a nudge, not a rule: plenty of tasks legitimately have no
 * deadline, and a list you cannot silence stops being read. So instead of
 * making every dateless item look like a defect, each one can be dismissed —
 * per workspace, in the plugin's own storage, and reversible from the section
 * header.
 */
function ignoreKey(containerId: string): string {
  return "wd-ignored:" + containerId;
}

/**
 * Quick capture: one field, Enter creates a task with no project. Sorting it
 * out happens later, in the Triage section — the bar itself never asks for
 * more than a title, or it stops being quick.
 */
function captureBar(t: Translate, onCapture: (title: string) => void): HTMLElement {
  const bar = el("div", undefined, "wd-capture");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "wd-capture-input";
  const label = t("Capture a task");
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const title = input.value.trim();
    if (!title) return;
    input.value = "";
    onCapture(title);
  });
  bar.append(input);
  return bar;
}

export const mountWorkspaceDashboard: ViewMount = ({ container, plugin, containerId, openObject }) => {
  const t: Translate = (key, values) => plugin.i18n.t(key, values);
  const root = el("div", undefined, "wd-root");
  const body = el("div", t("Loading…"), "wd-body");
  root.append(body);
  container.append(root);

  let disposed = false;
  let renderRevision = 0;
  let showAllCheckboxes = false;
  let controls: Array<{ dispose(): void }> = [];
  function disposeControls() {
    for (const control of controls) control.dispose();
    controls = [];
  }

  async function render() {
    const revision = ++renderRevision;
    if (!containerId) {
      body.replaceChildren(el("p", t("This view needs a workspace."), "wd-empty"));
      return;
    }
    // CONFLICT-COPY-HIDE: sync/Teams conflict copies stay in the tree (next to
    // the original, for review) but are not work to plan, so the dashboard
    // skips them (Hive #1, 03.10). ponytail: matched by title, the only marker
    // existing copies carry; a props flag would need all three sync plugins.
    const everything = (await descendantsOf(plugin.data.objects, containerId)).filter((object) => !isConflictCopy(object.title));
    if (disposed || revision !== renderRevision) return;

    const today = new Date().setHours(0, 0, 0, 0);
    const leaves = everything.filter((object) => !CONTAINER_TYPES.has(object.type));
    const projects = everything.filter((object) => object.type === "project");
    const closedProjects = new Set(projects.filter((project) => isClosedStatus(propsOf(project).status)).map((project) => project.id));
    const titleOf = new Map(everything.map((object) => [object.id, object.title || t("Untitled")]));
    const parents = new Map(everything.map((object) => [object.id, object.parent_id]));
    function ancestorsOf(object: PluginObject): Set<string> {
      const ancestors = new Set<string>();
      for (let parent = object.parent_id; parent && parent !== object.id && !ancestors.has(parent); parent = parents.get(parent)) {
        ancestors.add(parent);
      }
      return ancestors;
    }
    function compareWork(left: PluginObject, right: PluginObject): number {
      const leftRank = PRIORITY_RANK.get(normalizeStatus(textProp(left, "priority"))) ?? 0;
      const rightRank = PRIORITY_RANK.get(normalizeStatus(textProp(right, "priority"))) ?? 0;
      return rightRank - leftRank || titleOf.get(left.id)!.localeCompare(titleOf.get(right.id)!);
    }

    // What a row needs to be worth reading: which project it belongs to, how
    // urgent it is, and where it stands. The old view showed a bare title and
    // a date, which is why it read as a report rather than a place to start.
    const open = leaves.filter((object) => WORK_TYPES.has(object.type) && !isClosedStatus(propsOf(object).status))
      .map((object) => ({ object, due: dueOf(object) }));
    const dated = open
      .filter((entry): entry is { object: PluginObject; due: number } => entry.due !== null)
      .map((entry) => ({ ...entry, days: dayDiff(entry.due, today) }))
      .sort((left, right) => left.days - right.days || compareWork(left.object, right.object));

    const overdue = dated.filter((entry) => entry.days < 0);
    const dueToday = dated.filter((entry) => entry.days === 0);
    const nextSevenDays = dated.filter((entry) => entry.days > 0 && entry.days <= 7);
    const later = dated.filter((entry) => entry.days > 7 && entry.days <= HORIZON_DAYS);
    const ignored = new Set(plugin.storage.get<string[]>(ignoreKey(containerId)) ?? []);
    const dateless = open.filter(({ object, due }) => due === null && ![...ancestorsOf(object)].some((id) => closedProjects.has(id))).map(({ object }) => object);
    const undated = dateless.filter((object) => !ignored.has(object.id)).sort(compareWork);

    function setIgnored(next: Set<string>) {
      plugin.storage.set(ignoreKey(containerId!), [...next]);
      void render();
    }

    disposeControls();
    body.replaceChildren();
    body.append(metrics([
      [t("overdue"), overdue.length],
      [t("today"), dueToday.length],
      [t("next 7 days"), nextSevenDays.length], // CCS/1 RULE:METRIC-LABELS-LOWERCASE The counts strip is lowercase throughout; group headings stay capitalised (NO-124).
      [t("no due date"), undated.length],
    ]));

    const capture = captureBar(t, (title) => {
      void plugin.data.types.list().then((types) => plugin.data.objects.create({
        type: "task", title, parentId: containerId!, props: JSON.stringify({ status: defaultStatus(types, "task") }),
      })).then(() => void render());
    });
    body.append(capture);

    const columns = el("div", undefined, "wd-columns");
    const main = el("div", undefined, "wd-column wd-column-main");
    const side = el("div", undefined, "wd-column");
    columns.append(main, side);
    body.append(columns);

    // Triage: things captured straight onto the workspace, not yet inside a
    // project. Sorting one out (project + type) makes it disappear from here
    // — it stopped being unsorted.
    const triaged = everything.filter((object) => object.parent_id === containerId && TRIAGE_TYPES.has(object.type));
    let triageSection: HTMLElement | undefined;
    if (triaged.length > 0) {
      triageSection = section(t("Triage"), triaged.length);
      for (const object of triaged) {
        const row = el("div", undefined, "wd-triage-row");
        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "wd-row wd-triage-title";
        openButton.append(el("span", object.title || t("Untitled"), "wd-row-label"));
        openButton.addEventListener("click", () => void openObject(object.id));
        row.append(openButton);

        const typeHost = el("div", undefined, "wd-triage-select");
        controls.push(plugin.ui.mountSelect(typeHost, {
          value: object.type,
          ariaLabel: t("Type"),
          options: TRIAGE_TYPE_OPTIONS.map((option) => ({ value: option, label: option.charAt(0).toUpperCase() + option.slice(1) })),
          onChange: (value) => void plugin.data.objects.setType(object.id, value, object.updated_at).then(() => void render()),
        }));
        row.append(typeHost);

        const projectHost = el("div", undefined, "wd-triage-select");
        controls.push(plugin.ui.mountSelect(projectHost, {
          value: "",
          ariaLabel: t("Project"),
          options: [
            { value: "", label: t("No project") },
            ...projects.map((project) => ({ value: project.id, label: project.title || t("Untitled") })),
          ],
          onChange: (value) => {
            if (value) void plugin.data.objects.move(object.id, value).then(() => void render());
          },
        }));
        row.append(projectHost);

        triageSection.append(row);
      }
    }

    function attentionRow(entry: { object: PluginObject; days: number }): HTMLElement {
      const parentTitle = entry.object.parent_id ? titleOf.get(entry.object.parent_id) : undefined;
      const priority = normalizeStatus(textProp(entry.object, "priority"));
      const row = document.createElement("button");
      row.type = "button";
      row.className = entry.days < 0 ? "wd-row wd-attention-row is-overdue" : "wd-row wd-attention-row";
      const heading = el("span", undefined, "wd-attention-heading");
      heading.append(el("span", entry.object.title || t("Untitled"), "wd-row-label"));
      if (Number.isFinite(entry.days)) heading.append(el("span", whenLabel(entry.days, t), "wd-row-meta"));
      row.append(heading);
      const tags = el("span", undefined, "wd-row-tags");
      tags.append(el("span", t(WORK_TYPES.get(entry.object.type)!), "wd-chip"));
      tags.append(el("span", statusLabel(entry.object, t), "wd-chip"));
      if (parentTitle) tags.append(el("span", parentTitle, "wd-chip"));
      if (priority && priority !== "none") tags.append(el("span", t(readableLabel(priority)), "wd-chip wd-priority-" + priority));
      row.append(tags);
      row.addEventListener("click", () => void openObject(entry.object.id));
      return row;
    }

    const groups: Array<[string, Array<{ object: PluginObject; days: number }>]> = [
      [t("Overdue"), overdue],
      [t("Due today"), dueToday],
      [t("Next 7 days"), nextSevenDays],
      [t("Later (up to 14 days)"), later],
    ];
    let anyAttention = false;
    for (const [title, entries] of groups) {
      if (entries.length === 0) continue;
      anyAttention = true;
      const group = section(title, entries.length);
      for (const entry of entries) group.append(attentionRow(entry));
      main.append(group);
    }
    if (!anyAttention) {
      const clear = section(t("Needs attention"), 0);
      clear.append(el("p", t("Nothing is due in the next two weeks."), "wd-empty"));
      main.append(clear);
    }

    if (undated.length > 0 || ignored.size > 0) {
      const group = section(t("No due date"), undated.length);
      for (const object of undated) {
        const wrap = el("div", undefined, "wd-row-wrap");
        wrap.append(attentionRow({ object, days: Number.NaN }));
        const dismiss = el("button", t("Ignore"), "wd-ignore") as HTMLButtonElement;
        dismiss.type = "button";
        dismiss.title = t("Stop showing this item under “No due date”");
        dismiss.addEventListener("click", () => setIgnored(new Set([...ignored, object.id])));
        wrap.append(dismiss);
        group.append(wrap);
      }
      if (undated.length === 0) group.append(el("p", t("Everything without a due date is ignored."), "wd-empty"));
      if (ignored.size > 0) {
        const restore = el("button", t("Restore ignored ({count})", { count: ignored.size }), "wd-ignore") as HTMLButtonElement;
        restore.type = "button";
        restore.addEventListener("click", () => setIgnored(new Set()));
        group.append(restore);
      }
      main.append(group);
    }
    if (triageSection) main.append(triageSection);

    // CCS/1 RULE:Project summaries share the deadline list's open-work filter.
    const activeProjects = projects.filter((project) => !closedProjects.has(project.id));
    if (activeProjects.length > 0) {
      const projectSection = section(t("Projects"), activeProjects.length);
      const summaryById = new Map(activeProjects.map((object) => [
        object.id, { object, open: 0, withDue: 0, earliest: undefined as number | undefined },
      ]));
      for (const { object, due } of open) {
        for (const parent of ancestorsOf(object)) {
          if (closedProjects.has(parent)) break;
          const summary = summaryById.get(parent);
          if (summary) {
            summary.open += 1;
            if (due !== null) {
              summary.withDue += 1;
              const days = dayDiff(due, today);
              summary.earliest = Math.min(summary.earliest ?? days, days);
            }
          }
        }
      }
      const summaries = Array.from(summaryById.values()).sort((left, right) => right.open - left.open);
      for (const summary of summaries) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "wd-project";
        card.append(el("span", summary.object.title || t("Untitled"), "wd-row-label"));
        card.append(el("span", t("Open: {count} (with due date: {dated})", { count: summary.open, dated: summary.withDue }), "wd-row-meta"));
        if (summary.earliest !== undefined) {
          card.append(el("span", t("Earliest deadline: {date}", { date: whenLabel(summary.earliest, t) }),
            summary.earliest < 0 ? "wd-row-meta wd-overdue-date" : "wd-row-meta"));
        }
        card.addEventListener("click", () => void openObject(summary.object.id));
        projectSection.append(card);
      }
      side.append(projectSection);
    }

    // CCS/1 RULE: Scope the index before pagination, including ignored and closed sources.
    try {
      const key = `wd-ignored-checklists:${containerId}`;
      const ignoredSources = new Set(plugin.storage.get<string[]>(key) ?? []);
      const missing = await Promise.all([...ignoredSources].filter((id) => !titleOf.has(id)).map(async (id) =>
        await plugin.data.objects.get(id) ? null : id,
      ));
      if (disposed || revision !== renderRevision) return;
      for (const id of missing) if (id) ignoredSources.delete(id);
      if (missing.some(Boolean)) plugin.storage.set(key, [...ignoredSources]);
      const objectIds = everything.filter((object) =>
        !ignoredSources.has(object.id) && !isClosedStatus(propsOf(object).status),
      ).map((object) => object.id);
      const openTasks: ContentIndexEntry[] = [];
      const limit = 5000;
      while (objectIds.length > 0) {
        const page = await plugin.data.index.query({ kind: "task", checked: false, objectIds, limit, offset: openTasks.length });
        if (disposed || revision !== renderRevision) return;
        openTasks.push(...page);
        if (page.length < limit) break;
      }
      if (openTasks.length > 0 || ignoredSources.size > 0) {
        const inNotes = section(t("Unfinished in notes"), openTasks.length);
        const list = el("div");
        const toggle = el("button", undefined, "wd-ignore") as HTMLButtonElement;
        toggle.type = "button";
        function renderCheckboxes() {
          list.replaceChildren();
          const seen = new Set<string>();
          for (const task of showAllCheckboxes ? openTasks : openTasks.slice(0, 10)) {
            const id = task.object_id;
            const wrap = el("div", undefined, "wd-row-wrap");
            wrap.append(openRow(task.value, titleOf.get(id) || t("Untitled note"), () => void openObject(id)));
            if (!seen.has(id)) {
              seen.add(id);
              const ignore = el("button", t("Ignore"), "wd-ignore") as HTMLButtonElement;
              ignore.type = "button";
              ignore.title = t("Hide checkboxes from this item");
              ignore.addEventListener("click", () => {
                plugin.storage.set(key, [...ignoredSources, id]);
                void render();
              });
              wrap.append(ignore);
            }
            list.append(wrap);
          }
          toggle.textContent = showAllCheckboxes ? t("Show less") : t("Show all");
          toggle.setAttribute("aria-expanded", String(showAllCheckboxes));
        }
        renderCheckboxes();
        inNotes.append(list);
        if (openTasks.length > 10) {
          toggle.addEventListener("click", () => { showAllCheckboxes = !showAllCheckboxes; renderCheckboxes(); });
          inNotes.append(toggle);
        }
        if (ignoredSources.size > 0) {
          const restore = el("button", t("Restore ignored ({count})", { count: ignoredSources.size }), "wd-ignore") as HTMLButtonElement;
          restore.type = "button";
          restore.addEventListener("click", () => { plugin.storage.set(key, []); void render(); });
          inNotes.append(restore);
        }
        side.append(inNotes);
      }
    } catch {
      // The content index is optional to this view: an older host without it
      // should still get the attention list rather than an error screen.
    }

    const recent = [...leaves].sort((left, right) => right.updated_at - left.updated_at).slice(0, 8);
    if (recent.length > 0) {
      const recentSection = section(t("Recently changed"));
      for (const object of recent) {
        recentSection.append(openRow(
          object.title || t("Untitled"),
          formatTimestamp(new Date(object.updated_at), appLocale(), false),
          () => void openObject(object.id),
        ));
      }
      side.append(recentSection);
    }

    if (leaves.length === 0 && projects.length === 0) {
      // Buttons, not just a sentence (S5): an empty overview is where people
      // decide what to make first.
      const empty = el("div", undefined, "wd-empty-start");
      empty.append(el("p", t("This workspace is empty. Add a project, a note or a task to see something here."), "wd-empty"));
      const create = (type: "project" | "note", label: string) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = type === "project" ? "ns-btn-primary" : "ns-btn";
        button.textContent = label;
        button.addEventListener("click", () => {
          const content = type === "note" ? JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }) : undefined;
          void plugin.data.objects.create({ type, title: "", parentId: containerId!, ...(content ? { content } : {}), ...(type === "project" ? { props: JSON.stringify({ status: "planned", priority: "none", ...NEW_PROJECT_PROPS }) } : {}) })
            .then((object) => openObject(object.id, { focusTitle: true }));
        });
        return button;
      };
      const actions = el("div", undefined, "wd-empty-actions");
      actions.append(create("project", t("New project")), create("note", t("New note")));
      empty.append(actions);
      body.replaceChildren(empty, capture);
    }
  }

  void render().catch((error: unknown) => {
    body.replaceChildren(el("p", error instanceof Error ? error.message : String(error), "wd-empty"));
  });

  // Recompute when anything changes — including changes made by other
  // plugins, which is the property that makes Core's event set worth having.
  const subscription = plugin.events.on("workspace.changed", () => {
    void render().catch(() => {});
  });

  return {
    dispose: () => {
      disposed = true;
      disposeControls();
      subscription.dispose();
      root.remove();
    },
  };
};
