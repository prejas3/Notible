// Guards the one thing that actually broke: the workspace dashboard's list of
// "closed" statuses drifting away from the status options the builtin type
// schemas ship, which left items closed as e.g. "closed" counted as overdue
// for ever. Source-level on purpose — the view module imports CSS, so it
// cannot be imported from node.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const view = readFileSync("plugins/builtin/workspace-dashboard-ui.ts", "utf8");
const require = createRequire(import.meta.url);
const taskStatuses = require("../plugins/builtin/task-statuses.ts");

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
// Teams actually write, and the filter must be applied to `everything`.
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
assert.match(view, /descendantsOf\(plugin\.data\.objects, containerId\)\)\.filter\(\(object\) => !isConflictCopy\(object\.title\)\)/, "dashboard no longer filters conflict copies");

// Exercise the real mount with a minimal DOM and the public plugin API.
class Element {
  className = "";
  children = [];
  textContent = "";
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  listeners = {};
  attributes = {};
  addEventListener(name, callback) { this.listeners[name] = callback; }
  setAttribute(name, value) { this.attributes[name] = value; }
  remove() {}
  get text() { return [this.textContent, ...this.children.map((child) => child.text)].filter(Boolean).join(" "); }
  withClass(name) {
    const descendants = this.children.flatMap((child) => child.withClass(name));
    return this.className.split(" ").includes(name) ? [this, ...descendants] : descendants;
  }
}

const exports = {};
const { outputText } = ts.transpileModule(view, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const viewImports = {
  "./task-statuses.ts": taskStatuses,
  "./workspace-objects.ts": require("../plugins/builtin/workspace-objects.ts"),
  "../../src/core/ui/logic.ts": require("../src/core/ui/logic.ts"),
  "./app-locale.ts": { appLocale: () => "en-GB" },
};
runInNewContext(outputText, { exports, document: { createElement: () => new Element() }, require: (path) => viewImports[path] ?? {} });

const root = new Element();
const objects = [];
let updated = 0;
function add(title, type, props = {}, parent_id = "project") {
  objects.push({ id: title, title, type, props: JSON.stringify(props), parent_id, updated_at: ++updated });
}
function offsetDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}
add("project", "project", {}, "workspace");
add("Root note", "note", {}, "workspace");
add("Closed project", "project", { status: " Complete " }, "workspace");
add("Closed project folder", "folder", {}, "Closed project");
add("Undated in closed project", "task", {}, "Closed project folder");
add("Sprint", "folder", {}, "project");
add("Medium task", "task", { due: offsetDate(-2), priority: "medium", status: "IN_PROGRESS" });
add("Urgent task", "task", { due: offsetDate(-2) + "T18:00", priority: "urgent", status: "open" }, "Sprint");
for (let index = 0; index < 11; index++) add(`Overdue ${index}`, "task", { due: offsetDate(-2) });
add("Today's issue", "issue", { due: offsetDate(0) });
add("This week's milestone", "milestone", { targetDate: offsetDate(5) });
add("Later cycle", "cycle", { targetDate: offsetDate(10), status: "active" });
add("Future release", "release", { targetDate: offsetDate(30) });
for (let index = 0; index < 11; index++) add(`Undated ${index}`, "task", { priority: index === 10 ? "high" : "none" });
add("Old record date", "task", { date: offsetDate(-10) });
add("Invalid deadline", "task", { due: "2020-02-31" });
add("Paid invoice", "financial_entry", { status: "paid", date: offsetDate(-10), due: offsetDate(-10) });
add("Finished invoice", "financial_entry", { status: "finished", date: offsetDate(-10) });
add("Open invoice", "financial_entry", { status: "pending", due: offsetDate(-10) });
add("Time log", "time_entry", { date: offsetDate(-10), targetDate: offsetDate(-10) });
add("Dated note", "note", { due: offsetDate(-10) });
add("Finished task", "task", { status: " DONE ", due: offsetDate(-10) });
add("Merged task", "task", { status: " Merged " });
add("Shipped release", "release", { status: "released", targetDate: offsetDate(-10) });
const checkboxRows = [
  ...Array.from({ length: 12 }, (_, line) => ({ object_id: "Root note", kind: "task", checked: false, value: `Checkbox ${line}`, line })),
  { object_id: "Root note", kind: "task", checked: true, value: "Checked" },
  { object_id: "Merged task", kind: "task", checked: false, value: "Closed source" },
  { object_id: "Other workspace", kind: "task", checked: false, value: "Other workspace" },
];
const stored = new Map([["wd-ignored:workspace", ["Undated 0"]], ["wd-ignored-checklists:workspace", ["Removed source"]]]);

exports.mountWorkspaceDashboard({
  container: root,
  containerId: "workspace",
  plugin: {
    i18n: { t: (key, values = {}) => key.replace(/\{(\w+)\}/g, (_, name) => values[name]) },
    storage: { get: (key) => stored.get(key), set: (key, value) => stored.set(key, value) },
    data: {
      objects: { query: async ({ parentId }) => objects.filter((object) => object.parent_id === parentId), get: async (id) => objects.find((object) => object.id === id) ?? null },
      index: { query: async ({ kind, checked, objectIds }) => {
        assert.equal(kind, "task");
        assert.equal(checked, false);
        assert.equal(objectIds.includes("Merged task"), false);
        assert.equal(objectIds.includes("Other workspace"), false);
        return checkboxRows.filter((item) => item.checked === checked && objectIds.includes(item.object_id));
      } },
    },
    events: { on: () => ({ dispose() {} }) },
  },
});
await new Promise(setImmediate);
assert.equal(root.withClass("wd-triage-title").some((row) => row.text === "Root note"), false);
const attention = (title) => root.withClass("wd-section").find((section) => section.withClass("wd-section-title")[0].text === title);
const metrics = root.withClass("wd-metric");
for (const [index, title, expected] of [[0, "Overdue", 13], [1, "Due today", 1], [2, "Next 7 days", 1], [3, "No due date", 12]]) {
  const group = attention(title);
  assert.ok(group, `missing section ${title}: ${root.text}`);
  assert.equal(Number(metrics[index].withClass("wd-metric-value")[0].text), expected, title);
  assert.equal(Number(group.withClass("wd-section-count")[0].text), expected, title);
  assert.equal(group.withClass("wd-attention-row").length, expected, title);
}
// NO-124: the counts strip reads in one case.
assert.deepEqual(metrics.map((metric) => metric.withClass("wd-metric-label")[0].text), ["overdue", "today", "next 7 days", "no due date"]);
const rowTitles = (title) => attention(title).withClass("wd-attention-row").map((row) => row.withClass("wd-row-label")[0].text);
assert.deepEqual(rowTitles("Overdue").slice(0, 2), ["Urgent task", "Medium task"]);
assert.deepEqual(rowTitles("No due date").slice(0, 3), ["Undated 10", "Invalid deadline", "Old record date"]);
assert.match(attention("Later (up to 14 days)").text, /Cycle Active/);
assert.match(attention("Due today").text, /Issue No status/);
assert.match(attention("Overdue").withClass("wd-attention-row")[0].text, /Task Open Sprint Urgent/);
assert.match(attention("Overdue").text, /Task In progress/);
assert.doesNotMatch(root.withClass("wd-column-main")[0].text, /invoice|Time log|Dated note|Finished task|Shipped release/);
assert.match(attention("Recently changed").text, /Paid invoice/);
assert.match(attention("Recently changed").text, /Time log/);
for (const date of attention("Recently changed").withClass("wd-row-meta")) {
  assert.match(date.text, /^\d{4}-\d{2}-\d{2}$/);
}
assert.match(root.withClass("wd-project")[0].text, /Open: 30 \(with due date: 17\) Earliest deadline: 2 days ago/);
assert.equal(root.withClass("wd-project").length, 1);
assert.ok(!rowTitles("No due date").includes("Undated in closed project"));
assert.equal(stored.get("wd-ignored-checklists:workspace").length, 0);
const checkboxes = () => attention("Unfinished in notes");
assert.equal(checkboxes().withClass("wd-section-count")[0].text, "12");
assert.equal(checkboxes().withClass("wd-row").length, 10);
checkboxes().withClass("wd-ignore").find((button) => button.text === "Show all").listeners.click();
assert.equal(checkboxes().withClass("wd-row").length, 12);
checkboxes().withClass("wd-ignore").find((button) => button.text === "Ignore").listeners.click();
await new Promise(setImmediate);
assert.deepEqual(Array.from(stored.get("wd-ignored-checklists:workspace")), ["Root note"]);
assert.equal(checkboxes().withClass("wd-section-count")[0].text, "0");
checkboxes().withClass("wd-ignore").find((button) => button.text === "Restore ignored (1)").listeners.click();
await new Promise(setImmediate);
assert.equal(checkboxes().withClass("wd-row").length, 12);

const emptyRoot = new Element();
const creates = [];
const opened = [];
exports.mountWorkspaceDashboard({
  container: emptyRoot,
  containerId: "empty-workspace",
  openObject: (id) => opened.push(id),
  plugin: {
    i18n: { t: (key) => key },
    storage: { get: () => [] },
    data: {
      objects: {
        query: async () => [],
        create: async (object) => { creates.push(object); return { id: object.type }; },
      },
      index: { query: async () => [] },
      types: { list: async () => [{ name: "task", schema: JSON.stringify({ fields: { status: { options: ["done", "triage", "todo"] } } }) }] },
    },
    events: { on: () => ({ dispose() {} }) },
  },
});
await new Promise(setImmediate);
const empty = emptyRoot.withClass("wd-empty-start")[0];
assert.equal(empty.withClass("wd-empty")[0].text, "This workspace is empty. Add a project, a note or a task to see something here.");
const actions = empty.withClass("wd-empty-actions")[0].children;
assert.deepEqual(actions.map((button) => [button.text, button.className]), [
  ["New project", "ns-btn-primary"],
  ["New note", "ns-btn"],
]);
const [newProject] = actions;
const capture = emptyRoot.withClass("wd-capture-input")[0];
assert.equal(capture.placeholder, "Capture a task");
assert.equal(capture.attributes["aria-label"], "Capture a task");
capture.value = "Follow up";
capture.listeners.keydown({ key: "Enter" });
await new Promise(setImmediate);
newProject.listeners.click();
await new Promise(setImmediate);
assert.deepEqual(creates.map(({ type, title, parentId }) => [type, title, parentId]), [
  ["task", "Follow up", "empty-workspace"],
  ["project", "", "empty-workspace"],
]);
assert.deepEqual(opened, ["project"]);
assert.equal(JSON.parse(creates[0].props).status, "triage");

console.log(`workspace-dashboard check ok (${options.length} schema options)`);
