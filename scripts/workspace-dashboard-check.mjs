// The Workspace dashboard (NO-215: two jobs — into a project, and work that is
// overdue or due within the horizon) and its horizon setting.
//
// Source-level where it must be: the view module imports CSS, so it is
// transpiled and run in a VM with a minimal DOM and the public plugin API.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const view = readFileSync("plugins/builtin/workspace-dashboard-ui.ts", "utf8");
const require = createRequire(import.meta.url);
const taskStatuses = require("../plugins/builtin/task-statuses.ts");
const horizon = require("../plugins/builtin/next-up-horizon.ts");

// Every status option any builtin type offers that means "no longer open".
const MEANS_CLOSED = /^(done|completed?|closed|resolved|cancell?ed|archived|released|merged)$/;
const schemas = ["work-models.ts", "planning.ts", "finance.ts"]
  .map((file) => readFileSync(`plugins/builtin/${file}`, "utf8"))
  .join("\n");
const options = [...schemas.matchAll(/status: \{ type: "select", options: \[([^\]]*)\]/g)]
  .flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((option) => option[1]));
assert.ok(options.length > 0, "no status option lists found in the builtin schemas");

for (const option of options) {
  if (!MEANS_CLOSED.test(option)) continue;
  assert.ok(taskStatuses.isClosedStatus(option), `status "${option}" is shipped by a builtin type but the workspace dashboard still counts it as open`);
}

// CONFLICT-COPY-HIDE (Hive #1): the title pattern must match what Sync and
// Teams actually write, and the filter must be applied to what the view reads.
const pattern = view.match(/export const isConflictCopy = .*?\/(.+?)\/\.test/);
assert.ok(pattern, "isConflictCopy not found");
const isCopy = (title) => new RegExp(pattern[1]).test(title);
for (const file of ["plugins/notible-sync/main.js", "plugins/notible-sync-simple/main.js", "plugins/notible-teams/main.js"]) {
  assert.match(readFileSync(file, "utf8"), /\(conflict copy/, `${file} no longer writes "(conflict copy" -- update isConflictCopy`);
}
assert.ok(isCopy("Notible (conflict copy, Alex Doe)"));
assert.ok(isCopy("Plan (conflict copy)"));
assert.ok(isCopy("Plan (conflict copy — Laptop, 03.10.2026"), "truncated Sync title");
assert.ok(!isCopy("Notible"));
assert.ok(!isCopy("Resolving a conflict copy storm"));
assert.match(view, /descendants\.filter\(\(object\) => !isConflictCopy\(object\.title\)\)/, "dashboard no longer filters conflict copies");

// NO-215: the removed sections stay removed, logic included. The content
// index API itself stays (public, used by Graph and the workbench example).
assert.doesNotMatch(view, /index\.query|ContentIndexEntry/, "the dashboard calls the content index again");
assert.doesNotMatch(view, /formatTimestamp|\.updated_at\s*-|t\("(Recently changed|Unfinished in notes|No due date|Ignore|overdue)"|function metrics\(/,
  "a removed section (counts strip, no due date, checkboxes, recent) is back");
const pluginApi = readFileSync("packages/plugin-api/src/index.ts", "utf8");
assert.match(pluginApi, /interface ContentIndexQuery[\s\S]*?objectIds\?[\s\S]*?checked\?[\s\S]*?offset\?/, "public ContentIndexQuery lost objectIds/checked/offset");

// ---------- the horizon (next-up-horizon.ts) ----------
assert.equal(horizon.NEXT_UP_DAYS_KEY, "_nextUpDays");
assert.equal(horizon.NEXT_UP_DEFAULT_DAYS, 7);
assert.deepEqual([...horizon.NEXT_UP_CHOICES], [3, 7, 14, 30]);
assert.equal(horizon.nextUpDaysOf(undefined), 7, "missing props");
assert.equal(horizon.nextUpDaysOf({}), 7, "missing key");
for (const bad of [0, -3, 366, 2.5, "14", null, Number.NaN, true]) {
  assert.equal(horizon.nextUpDaysOf({ _nextUpDays: bad }), 7, `invalid ${String(bad)} falls back to 7`);
}
for (const good of [1, 3, 14, 30, 45, 365]) assert.equal(horizon.nextUpDaysOf({ _nextUpDays: good }), good);
assert.equal(horizon.parseCustomDays(" 45 "), 45);
assert.equal(horizon.parseCustomDays("1"), 1);
assert.equal(horizon.parseCustomDays("365"), 365);
for (const bad of ["", "0", "366", "-2", "2.5", "1e2", "abc", "12 days"]) assert.equal(horizon.parseCustomDays(bad), null, `custom "${bad}" is rejected`);
assert.deepEqual(horizon.withNextUpDays({ _modules: ["notible.views:overview"], status: "x" }, 14),
  { _modules: ["notible.views:overview"], status: "x", _nextUpDays: 14 }, "saved next to _modules, other props kept");
assert.throws(() => horizon.withNextUpDays({}, 0), RangeError);

// The dialog and the panel use those helpers (the component needs the app's
// host to render, so its wiring is checked at source; the click-through is
// scripts/cdp/scenarios/workspace-next-up.cjs).
const picker = readFileSync("src/product/ContainerModulePicker.tsx", "utf8");
assert.match(picker, /t\("Modules and view settings"\)/, "dialog not renamed");
assert.match(picker, /showHorizon && row\.id === OVERVIEW_MODULE_ID/, "horizon control is not under the Overview row");
assert.match(picker, /OVERVIEW_MODULE_ID = "notible\.views:overview"/);
assert.match(picker, /const showHorizon = editMode && objectKind === "space" && nextUpDays !== undefined/, "horizon shown outside workspace edit mode");
assert.match(picker, /NEXT_UP_CHOICES\.map/, "preset choices not from NEXT_UP_CHOICES");
assert.match(picker, /parseCustomDays\(customText\)/, "custom value not validated by parseCustomDays");
assert.match(picker, /disabled=\{horizonInvalid\}/, "Save is not disabled for an invalid custom value");
assert.match(picker, /showHorizon \? \{ nextUpDays: horizonDays! \} : undefined/, "the horizon is not passed to onConfirm");
const panel = readFileSync("src/product/CorePluginContainerPanel.tsx", "utf8");
assert.match(panel, /props = withNextUpDays\(props, settings\.nextUpDays\)/, "the horizon is not saved on the object");
assert.match(panel, /nextUpDays=\{objectType === "space" \? nextUpDays : undefined\}/, "panel does not pass the stored horizon to the dialog");

// ---------- the real mount, with a minimal DOM and the public plugin API ----------
class Element {
  className = "";
  children = [];
  textContent = "";
  title = "";
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  listeners = {};
  attributes = {};
  classList = { add: (name) => { this.className = [this.className, name].filter(Boolean).join(" "); } };
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute(name, value) { this.attributes[name] = value; }
  remove() {}
  get text() { return [this.textContent, ...this.children.map((child) => child.text)].filter(Boolean).join(" "); }
  withClass(name) {
    const descendants = this.children.flatMap((child) => child.withClass(name));
    return this.className.split(" ").includes(name) ? [this, ...descendants] : descendants;
  }
}

const { outputText } = ts.transpileModule(view, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const viewImports = {
  "./work-deadline.ts": require("../plugins/builtin/work-deadline.ts"),
  "./watch-local-day.ts": { watchLocalDay: () => () => {} },
  "./task-statuses.ts": taskStatuses,
  "./workspace-objects.ts": require("../plugins/builtin/workspace-objects.ts"),
  "./next-up-horizon.ts": horizon,
};
/** A fresh module per mount: the legacy-key cleanup runs once per module instance (once per app session). */
function loadView() {
  const exports = {};
  runInNewContext(outputText, { exports, document: { createElement: () => new Element() }, require: (path) => viewImports[path] ?? {} });
  return exports;
}

function offsetDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}

function workspaceFixture(workspaceProps = {}) {
  const objects = [];
  let updated = 0;
  const add = (title, type, props = {}, parent_id = "project") => {
    objects.push({ id: title, title, type, props: JSON.stringify(props), parent_id, updated_at: ++updated });
  };
  add("workspace", "space", workspaceProps, null);
  add("project", "project", {}, "workspace");
  add("Root note", "note", {}, "workspace");
  add("Closed project", "project", { status: " Complete " }, "workspace");
  add("Closed project folder", "folder", {}, "Closed project");
  add("Undated in closed project", "task", {}, "Closed project folder");
  add("Idle B", "project", {}, "workspace");
  add("Idle A", "project", {}, "workspace");
  add("Idle B note", "note", {}, "Idle B");
  add("Small project", "project", {}, "workspace");
  add("Small task", "task", {}, "Small project");
  add("Sprint", "folder", {}, "project");
  add("Medium task", "task", { due: offsetDate(-2), priority: "medium", status: "IN_PROGRESS" });
  add("Urgent task", "task", { due: offsetDate(-2) + "T18:00", priority: "urgent", status: "open" }, "Sprint");
  add("Long overdue", "task", { due: offsetDate(-400) });
  add("Today's issue", "issue", { due: offsetDate(0) });
  add("Due on day 7", "milestone", { targetDate: offsetDate(7) });
  add("Due on day 8", "task", { due: offsetDate(8) });
  add("Later cycle", "cycle", { targetDate: offsetDate(10), status: "active" });
  add("Due on day 14", "task", { due: offsetDate(14), priority: "high" });
  add("Due on day 15", "task", { due: offsetDate(15) });
  for (let index = 0; index < 4; index++) add(`Undated ${index}`, "task", { priority: index === 3 ? "high" : "none" });
  add("Old record date", "task", { date: offsetDate(-10) });
  add("Invalid deadline", "task", { due: "2020-02-31" });
  add("Paid invoice", "financial_entry", { status: "paid", date: offsetDate(-10), due: offsetDate(-10) });
  add("Open invoice", "financial_entry", { status: "pending", due: offsetDate(-1) });
  add("Time log", "time_entry", { date: offsetDate(-1), targetDate: offsetDate(-1) });
  add("Dated note", "note", { due: offsetDate(-1) });
  add("Finished task", "task", { status: " DONE ", due: offsetDate(-1) });
  add("Shipped release", "release", { status: "released", targetDate: offsetDate(-1) });
  add("Captured idea", "task", { status: "triage" }, "workspace");
  add("Copy (conflict copy, Alex)", "task", { due: offsetDate(-1) });
  return objects;
}

async function mount(objects, { stored = new Map(), view: module = loadView() } = {}) {
  const root = new Element();
  const opened = [];
  const creates = [];
  const listeners = [];
  const indexCalls = [];
  module.mountWorkspaceDashboard({
    container: root,
    containerId: "workspace",
    openObject: (id) => opened.push(id),
    plugin: {
      i18n: { t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name]) },
      storage: {
        get: (key) => stored.get(key) ?? null,
        set: (key, value) => stored.set(key, value),
        delete: (key) => stored.delete(key),
        keys: () => [...stored.keys()],
      },
      ui: { mountSelect: (host, options) => { host.select = options; return { dispose() {} }; } },
      data: {
        objects: {
          query: async ({ parentId }) => objects.filter((object) => object.parent_id === parentId),
          get: async (id) => objects.find((object) => object.id === id) ?? null,
          create: async (object) => { creates.push(object); return { id: object.type }; },
          move: async () => {},
          setType: async () => {},
        },
        index: { query: async (query) => { indexCalls.push(query); return []; } },
        types: { list: async () => [{ name: "task", schema: JSON.stringify({ fields: { status: { options: ["done", "triage", "todo"] } } }) }] },
      },
      events: { on: (name, callback) => { listeners.push([name, callback]); return { dispose() {} }; } },
    },
  });
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  return { root, opened, creates, listeners, indexCalls, stored };
}

const sectionTitled = (root, title) => root.withClass("wd-section").find((section) => section.withClass("wd-section-title")[0].text === title);
const sectionTitles = (root) => root.withClass("wd-section-title").map((heading) => heading.text);
const nextUpTitles = (root) => sectionTitled(root, "Next up").withClass("wd-attention-row").map((row) => row.withClass("wd-row-label")[0].text);

// Default horizon (7), with the old ignore keys of two workspaces in storage.
{
  const stored = new Map([
    ["wd-ignored:workspace", ["Undated 0"]],
    ["wd-ignored:other", ["x"]],
    ["wd-ignored-checklists:workspace", ["Root note"]],
    ["unrelated-key", 1],
  ]);
  const view = loadView();
  const { root, opened, indexCalls, listeners } = await mount(workspaceFixture(), { stored, view });

  // Page order: capture, Projects, Next up, Triage. Nothing else.
  assert.deepEqual(root.withClass("wd-body")[0].children.map((child) => child.className), ["wd-capture", "wd-section wd-projects", "wd-section wd-next-up", "wd-section"]);
  assert.deepEqual(sectionTitles(root), ["Projects", "Next up", "Triage"]);
  assert.equal(root.withClass("wd-metric").length + root.withClass("wd-metrics").length, 0, "counts strip is back");
  assert.equal(indexCalls.length, 0, "the dashboard queried the content index");

  // Next up: overdue always (even 400 days back), day 0..7, sorted by date then priority.
  assert.deepEqual(nextUpTitles(root), ["Long overdue", "Urgent task", "Medium task", "Today's issue", "Due on day 7"]);
  assert.equal(sectionTitled(root, "Next up").withClass("wd-section-count")[0].text, "5");
  const all = nextUpTitles(root).join("|");
  assert.doesNotMatch(all, /Undated|Old record date|Invalid deadline|invoice|Time log|Dated note|Finished|Shipped|conflict copy|Due on day 8/,
    "undated, non-work, closed, conflict-copy or beyond-horizon work listed");
  // NO-115 metadata; the type chip only when it isn't Task.
  const rows = sectionTitled(root, "Next up").withClass("wd-attention-row");
  assert.equal(rows[1].text, "Urgent task 2 days ago Open Sprint Urgent");
  assert.equal(rows[2].text, "Medium task 2 days ago In progress project Medium");
  assert.equal(rows[3].text, "Today's issue today Issue No status project");
  assert.match(rows[4].text, /^Due on day 7 in 7 days Milestone /);
  assert.ok(rows[0].className.includes("is-overdue") && !rows[3].className.includes("is-overdue"));
  rows[1].listeners.click();
  assert.deepEqual(opened, ["Urgent task"]);

  // Projects: one line of chips with the open count; 0-open projects folded.
  const projects = sectionTitled(root, "Projects");
  const chips = () => projects.withClass("wd-project").map((chip) => chip.text);
  assert.deepEqual(chips(), ["project 15", "Small project 1"], "closed project listed, or counts wrong");
  const fold = projects.withClass("wd-project-fold")[0];
  assert.equal(fold.text, "+2 with no open work");
  assert.equal(fold.attributes["aria-expanded"], "false");
  assert.doesNotMatch(projects.text, /with due date|Earliest deadline/);
  projects.withClass("wd-project")[1].listeners.click();
  assert.deepEqual(opened, ["Urgent task", "Small project"]);
  fold.listeners.click();
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  const expanded = sectionTitled(root, "Projects");
  assert.deepEqual(expanded.withClass("wd-project").map((chip) => chip.text), ["project 15", "Small project 1", "Idle A", "Idle B"]);
  assert.equal(expanded.withClass("wd-project-fold")[0].text, "Hide projects with no open work");

  // Triage still works: only loose tasks/issues on the workspace itself.
  const triage = sectionTitled(root, "Triage");
  assert.deepEqual(triage.withClass("wd-triage-title").map((row) => row.text), ["Captured idea"]);

  // The old ignore keys are deleted on the first mount, nothing else is.
  assert.deepEqual([...stored.keys()], ["unrelated-key"]);
  // ...and only once per session: a second mount of the same module leaves new keys alone.
  stored.set("wd-ignored:later", ["y"]);
  await mount(workspaceFixture(), { stored, view });
  assert.ok(stored.has("wd-ignored:later"), "cleanup ran again on a later mount");

  // It re-renders on workspace.changed (the horizon is saved through that path).
  assert.deepEqual(listeners.map(([name]) => name), ["workspace.changed"]);
}

// A stored horizon is respected: day N in, N+1 out, overdue always.
{
  const { root } = await mount(workspaceFixture({ _modules: ["notible.views:overview"], _nextUpDays: 14 }));
  const titles = nextUpTitles(root);
  assert.ok(titles.includes("Due on day 14") && titles.includes("Due on day 8") && titles.includes("Later cycle"));
  assert.ok(!titles.includes("Due on day 15"), "day N+1 included");
  assert.ok(titles.includes("Long overdue"));
}
{
  const { root } = await mount(workspaceFixture({ _nextUpDays: 1 }));
  assert.deepEqual(nextUpTitles(root), ["Long overdue", "Urgent task", "Medium task", "Today's issue"]);
}
for (const invalid of [0, 400, "14", 2.5]) {
  const { root } = await mount(workspaceFixture({ _nextUpDays: invalid }));
  assert.ok(nextUpTitles(root).includes("Due on day 7") && !nextUpTitles(root).includes("Due on day 8"), `invalid ${invalid} did not fall back to 7`);
}

// Nothing due: one quiet line with the horizon, no count, and the projects still lead in.
{
  const objects = [];
  const add = (id, type, parent_id, props = {}) => objects.push({ id, title: id, type, parent_id, props: JSON.stringify(props), updated_at: 1 });
  add("workspace", "space", null, { _nextUpDays: 30 });
  add("Notible", "project", "workspace");
  for (let index = 0; index < 3; index++) add(`Undated ${index}`, "task", "Notible");
  const { root } = await mount(objects);
  const nextUp = sectionTitled(root, "Next up");
  assert.equal(nextUp.withClass("wd-section-count").length, 0, "an empty Next up shows a count");
  assert.equal(nextUp.withClass("wd-empty")[0].text, "Nothing is due in the next 30 days.");
  assert.equal(nextUp.withClass("wd-attention-row").length, 0, "undated work listed");
  assert.deepEqual(sectionTitled(root, "Projects").withClass("wd-project").map((chip) => chip.text), ["Notible 3"]);
  assert.equal(sectionTitled(root, "Triage"), undefined, "an empty Triage is shown");
}
{
  const objects = [{ id: "workspace", title: "w", type: "space", parent_id: null, props: JSON.stringify({ _nextUpDays: 1 }), updated_at: 1 },
    { id: "p", title: "Only project", type: "project", parent_id: "workspace", props: "{}", updated_at: 1 }];
  const { root } = await mount(objects);
  assert.equal(sectionTitled(root, "Next up").withClass("wd-empty")[0].text, "Nothing is due today or tomorrow.");
  // A project with nothing open: only the fold, which expands to it.
  assert.equal(sectionTitled(root, "Projects").withClass("wd-project").length, 0);
  assert.equal(sectionTitled(root, "Projects").withClass("wd-project-fold")[0].text, "+1 with no open work");
}

// Empty workspace (NO-118): New project / New note, and capture still creates a task.
{
  const { root, creates, opened } = await mount([{ id: "workspace", title: "w", type: "space", parent_id: null, props: "{}", updated_at: 1 }]);
  const empty = root.withClass("wd-empty-start")[0];
  assert.equal(empty.withClass("wd-empty")[0].text, "This workspace is empty. Add a project, a note or a task to see something here.");
  const actions = empty.withClass("wd-empty-actions")[0].children;
  assert.deepEqual(actions.map((action) => [action.text, action.className]), [
    ["New project", "ns-btn-primary"],
    ["New note", "ns-btn"],
  ]);
  const capture = root.withClass("wd-capture-input")[0];
  assert.equal(capture.placeholder, "Capture a task");
  assert.equal(capture.attributes["aria-label"], "Capture a task");
  capture.value = "Follow up";
  capture.listeners.keydown({ key: "Enter" });
  await new Promise(setImmediate);
  actions[0].listeners.click();
  await new Promise(setImmediate);
  assert.deepEqual(creates.map(({ type, title, parentId }) => [type, title, parentId]), [
    ["task", "Follow up", "workspace"],
    ["project", "", "workspace"],
  ]);
  assert.deepEqual(opened, ["project"]);
  assert.equal(JSON.parse(creates[0].props).status, "triage");
}

console.log(`workspace-dashboard check ok (${options.length} schema options)`);
