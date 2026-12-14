import { workDeadline } from "./work-deadline.ts";
import { watchLocalDay } from "./watch-local-day.ts";
import type { PluginContext, PluginObject, ViewMount } from "../../packages/plugin-api/src/index.ts";
import "./surface.css";
import "./workspace-dashboard-ui.css";
import { defaultStatus, isClosedStatus, NEW_PROJECT_PROPS, statusLabel as formatStatusLabel } from "./task-statuses.ts";
import { CONTAINER_TYPES, descendantsOf } from "./workspace-objects.ts";
import { nextUpDaysOf } from "./next-up-horizon.ts";

/**
 * The workspace dashboard, written against the **public** plugin contract.
 *
 * This is deliberate dogfooding. Every other builtin surface renders through
 * Core's privileged React path; this one gets exactly what a stranger's plugin
 * gets — `mount`, `context.data`, `openObject` — so that "is the API good
 * enough to build a real product surface with?" has an answer that is
 * demonstrated rather than asserted.
 *
 * CCS/1 RULE:WORKSPACE-TWO-JOBS (NO-215) The Workspace does two things: it gets
 * you into a project, and it shows work that is overdue or due within the
 * workspace's horizon. Undated work, checkboxes in notes and recent activity
 * were removed on purpose (NO-209); don't add sections back here, the project
 * level (NO-210) is where such views go.
 */

/** Titles Sync ("(conflict copy — device, date)") and Teams ("(conflict copy,
 * name)") give the losing version. No `$` anchor: Sync may truncate the title. */
export const isConflictCopy = (title: string | null | undefined) => /\(conflict copy\b/.test(title ?? "");
function normalizeStatus(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function propsOf(object: PluginObject | null | undefined): Record<string, unknown> {
  if (!object) return {};
  try {
    const parsed = JSON.parse(object.props) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * Whole sentences with a `{count}`, never "za" + n + "dni": fragments glued
 * around a number cannot be translated into a language that orders them
 * differently.
 */
function whenLabel(days: number, t: Translate): string {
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

function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", text, className) as HTMLButtonElement;
  node.type = "button";
  node.addEventListener("click", onClick);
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

/** Types that are a unit of work: the only ones Next up and the project counts
 * look at (no notes, finance or time entries — NO-115). */
const WORK_TYPES = new Map([
  ["task", "Task"], ["issue", "Issue"], ["milestone", "Milestone"], ["cycle", "Cycle"], ["release", "Release"],
]);

const PRIORITY_RANK = new Map([["urgent", 4], ["high", 3], ["medium", 2], ["low", 1]]);

function readableLabel(value: string): string {
  const words = normalizeStatus(value).replaceAll("-", " ");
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

/**
 * CCS/1 RULE:WD-LEGACY-KEYS (NO-215) "No due date" and "Unfinished in notes"
 * kept per-device ignore lists (`wd-ignored:<id>`, `wd-ignored-checklists:<id>`).
 * Both sections are gone, so their keys are deleted once per app session on
 * the first mount. Local storage only: nothing synced held them.
 */
const LEGACY_KEY_PREFIXES = ["wd-ignored:", "wd-ignored-checklists:"];
let legacyKeysCleared = false;
function clearLegacyKeys(storage: PluginContext["storage"]) {
  if (legacyKeysCleared) return;
  legacyKeysCleared = true;
  try {
    for (const key of storage.keys()) {
      if (LEGACY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) storage.delete(key);
    }
  } catch {
    // Cleanup is housekeeping; the dashboard must render without it.
  }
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
  clearLegacyKeys(plugin.storage);

  let disposed = false;
  let renderRevision = 0;
  let showEmptyProjects = false;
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
    const [descendants, workspace] = await Promise.all([
      descendantsOf(plugin.data.objects, containerId),
      plugin.data.objects.get(containerId),
    ]);
    const everything = descendants.filter((object) => !isConflictCopy(object.title));
    if (disposed || revision !== renderRevision) return;

    const horizon = nextUpDaysOf(propsOf(workspace));
    const now = new Date();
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

    const deadlines = leaves.map((object) => ({ object, deadline: workDeadline(object.type, propsOf(object), now, horizon) }));
    const open = deadlines.filter(({ deadline }) => deadline.eligible && !deadline.closed).map(({ object }) => object);
    // CCS/1 RULE:NEXT-UP Overdue always, plus today through +N inclusive.
    const nextUp = deadlines.flatMap(({ object, deadline }) =>
      deadline.days !== null && deadline.bucket && deadline.bucket !== "later" ? [{ object, days: deadline.days }] : [])
      .sort((left, right) => left.days - right.days || compareWork(left.object, right.object));

    disposeControls();
    body.replaceChildren();

    const capture = captureBar(t, (title) => {
      void plugin.data.types.list().then((types) => plugin.data.objects.create({
        type: "task", title, parentId: containerId!, props: JSON.stringify({ status: defaultStatus(types, "task") }),
      })).then(() => void render());
    });
    body.append(capture);

    if (leaves.length === 0 && projects.length === 0) {
      // Buttons, not just a sentence (S5, NO-118): an empty overview is where
      // people decide what to make first.
      const empty = el("div", undefined, "wd-empty-start");
      empty.append(el("p", t("This workspace is empty. Add a project, a note or a task to see something here."), "wd-empty"));
      const create = (type: "project" | "note", label: string) => button(label, type === "project" ? "ns-btn-primary" : "ns-btn", () => {
        const content = type === "note" ? JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }) : undefined;
        void plugin.data.objects.create({ type, title: "", parentId: containerId!, ...(content ? { content } : {}), ...(type === "project" ? { props: JSON.stringify({ status: "planned", priority: "none", ...NEW_PROJECT_PROPS }) } : {}) })
          .then((object) => openObject(object.id, { focusTitle: true }));
      });
      const actions = el("div", undefined, "wd-empty-actions");
      actions.append(create("project", t("New project")), create("note", t("New note")));
      empty.append(actions);
      body.replaceChildren(empty, capture);
      return;
    }

    // Projects first (Szymon, NO-215): getting into a project is the
    // Workspace's first job, and one line of chips never pushes it below the
    // fold the way a busy Next up would at 1024×700.
    const activeProjects = projects.filter((project) => !closedProjects.has(project.id));
    if (activeProjects.length > 0) {
      const openCount = new Map(activeProjects.map((project) => [project.id, 0]));
      for (const object of open) {
        for (const parent of ancestorsOf(object)) {
          if (closedProjects.has(parent)) break;
          const count = openCount.get(parent);
          if (count !== undefined) openCount.set(parent, count + 1);
        }
      }
      const byOpen = [...activeProjects].sort((left, right) => openCount.get(right.id)! - openCount.get(left.id)!
        || titleOf.get(left.id)!.localeCompare(titleOf.get(right.id)!));
      const busy = byOpen.filter((project) => openCount.get(project.id)! > 0);
      const idle = byOpen.filter((project) => openCount.get(project.id) === 0);
      const projectSection = section(t("Projects"));
      projectSection.classList.add("wd-projects");
      const chips = el("div", undefined, "wd-project-chips");
      const chip = (project: PluginObject) => {
        const node = button("", "wd-project", () => void openObject(project.id));
        node.append(el("span", titleOf.get(project.id)!, "wd-project-title"));
        const count = openCount.get(project.id)!;
        if (count > 0) node.append(el("span", String(count), "wd-project-count"));
        node.title = t("{count} open", { count });
        return node;
      };
      for (const project of busy) chips.append(chip(project));
      if (idle.length > 0) {
        if (showEmptyProjects) for (const project of idle) chips.append(chip(project));
        const fold = button(
          showEmptyProjects ? t("Hide projects with no open work") : t("+{count} with no open work", { count: idle.length }),
          "wd-project-fold",
          () => { showEmptyProjects = !showEmptyProjects; void render(); },
        );
        fold.setAttribute("aria-expanded", String(showEmptyProjects));
        chips.append(fold);
      }
      projectSection.append(chips);
      body.append(projectSection);
    }

    function nextUpRow(entry: { object: PluginObject; days: number }): HTMLElement {
      const parentTitle = entry.object.parent_id ? titleOf.get(entry.object.parent_id) : undefined;
      const priority = normalizeStatus(textProp(entry.object, "priority"));
      const row = button("", entry.days < 0 ? "wd-row wd-attention-row is-overdue" : "wd-row wd-attention-row", () => void openObject(entry.object.id));
      const heading = el("span", undefined, "wd-attention-heading");
      heading.append(el("span", entry.object.title || t("Untitled"), "wd-row-label"));
      heading.append(el("span", whenLabel(entry.days, t), "wd-row-meta"));
      row.append(heading);
      const tags = el("span", undefined, "wd-row-tags");
      // "Task" on nine rows out of ten says nothing (NO-209): only other types get a chip.
      if (entry.object.type !== "task") tags.append(el("span", t(WORK_TYPES.get(entry.object.type) ?? entry.object.type), "wd-chip"));
      tags.append(el("span", statusLabel(entry.object, t), "wd-chip"));
      if (parentTitle) tags.append(el("span", parentTitle, "wd-chip"));
      if (priority && priority !== "none") tags.append(el("span", t(readableLabel(priority)), "wd-chip wd-priority-" + priority));
      row.append(tags);
      return row;
    }

    const nextUpSection = section(t("Next up"), nextUp.length > 0 ? nextUp.length : undefined);
    nextUpSection.classList.add("wd-next-up");
    if (nextUp.length === 0) {
      const quiet = horizon === 1 ? t("Nothing is due today or tomorrow.") : t("Nothing is due in the next {count} days.", { count: horizon });
      nextUpSection.append(el("p", quiet, "wd-empty"));
    }
    for (const entry of nextUp) nextUpSection.append(nextUpRow(entry));
    body.append(nextUpSection);

    // Triage: things captured straight onto the workspace, not yet inside a
    // project. Sorting one out (project + type) makes it disappear from here
    // — it stopped being unsorted. Shown only when it has something.
    const triaged = everything.filter((object) => object.parent_id === containerId && TRIAGE_TYPES.has(object.type));
    if (triaged.length > 0) {
      const triageSection = section(t("Triage"), triaged.length);
      for (const object of triaged) {
        const row = el("div", undefined, "wd-triage-row");
        const openButton = button("", "wd-row wd-triage-title", () => void openObject(object.id));
        openButton.append(el("span", object.title || t("Untitled"), "wd-row-label"));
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
      body.append(triageSection);
    }
  }

  void render().catch((error: unknown) => {
    body.replaceChildren(el("p", error instanceof Error ? error.message : String(error), "wd-empty"));
  });

  // Recompute when anything changes — including the horizon saved in
  // "Modules and view settings" and changes made by other plugins.
  const stopClock = watchLocalDay(() => void render().catch(() => {}));
  const subscription = plugin.events.on("workspace.changed", () => {
    void render().catch(() => {});
  });

  return {
    dispose: () => {
      disposed = true;
      disposeControls();
      stopClock();
      subscription.dispose();
      root.remove();
    },
  };
};
