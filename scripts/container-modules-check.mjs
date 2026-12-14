import assert from "node:assert/strict";
import { moduleId, availableModules, defaultModules, filterTabsByModules, legacyListedTabs, normaliseModules, offeredModules } from "../src/product/container-modules.ts";
import { contentRules, isFilled } from "../plugins/builtin/module-content.ts";

const snapshot = [
  { pluginId: "notible.views", objectTabs: [
    { id: "tasks", label: "Tasks", description: "A board of this container's tasks.", objectTypes: ["project", "folder"], defaultFor: ["project"] },
    { id: "table", label: "Table", description: "A flat cross-container list.", objectTypes: ["space"] },
    { id: "overview", label: "Overview", description: "Projects, deadlines, recent activity.", objectTypes: ["space"], defaultFor: ["space"] },
  ] },
  { pluginId: "notible.planning", objectTabs: [
    { id: "finance", label: "Finance", description: "Budget, cost and time tracking.", objectTypes: ["project"] },
  ] },
  { pluginId: "notible.automations", objectTabs: [
    { id: "automations", label: "Automations", description: "Rules that react to record changes.", objectTypes: ["project", "folder", "space"], defaultFor: ["project"] },
  ] },
];

// moduleId
assert.equal(moduleId("notible.views", "tasks"), "notible.views:tasks");

// availableModules: kind gate
const forProject = availableModules(snapshot, "project");
assert.deepEqual(forProject.map((r) => r.id).sort(), ["notible.automations:automations", "notible.planning:finance", "notible.views:tasks"]);
assert.equal(forProject.find((r) => r.id === "notible.views:tasks").defaultForKind, true);
assert.equal(forProject.find((r) => r.id === "notible.planning:finance").defaultForKind, false);
const forSpace = availableModules(snapshot, "space");
assert.deepEqual(forSpace.map((r) => r.id).sort(), ["notible.automations:automations", "notible.views:overview", "notible.views:table"]);

// defaultModules
assert.deepEqual(defaultModules(snapshot, "project").sort(), ["notible.automations:automations", "notible.views:tasks"]);
assert.deepEqual(defaultModules(snapshot, "space"), ["notible.views:overview"]);

// filterTabsByModules
const items = [
  { pluginId: "notible.views", tab: { id: "tasks" } },
  { pluginId: "notible.planning", tab: { id: "finance" } },
  { pluginId: "notible.automations", tab: { id: "automations" } },
];
assert.deepEqual(filterTabsByModules(items, undefined).map((i) => i.tab.id), ["tasks", "finance", "automations"], "no _modules → unchanged");
assert.deepEqual(filterTabsByModules(items, []).map((i) => i.tab.id), ["tasks", "finance", "automations"], "empty _modules → unchanged");
assert.deepEqual(filterTabsByModules(items, ["notible.views:tasks", "notible.automations:automations"]).map((i) => i.tab.id), ["tasks", "automations"]);
assert.deepEqual(filterTabsByModules(items, ["notible.gone:ghost"]).map((i) => i.tab.id), [], "unknown ids → nothing matches, no throw");

// R4 (0.93.3). Rows follow the tab order, whatever order the plugins loaded in.
{
  const snap = [
    { pluginId: "notible.finance", objectTabs: [{ id: "finance", label: "Finance", objectTypes: ["project"], order: 4 }] },
    { pluginId: "notible.views", objectTabs: [{ id: "tasks", label: "Tasks", objectTypes: ["project"], order: 0 }] },
  ];
  assert.deepEqual(availableModules(snap, "project").map((row) => row.label), ["Tasks", "Finance"]);
}
// D8: Finance moved from Planning to its own plugin; a project that chose the old id keeps its tab.
assert.deepEqual(normaliseModules(["notible.planning:finance", "notible.views:tasks"]), ["notible.finance:finance", "notible.views:tasks"]);
assert.deepEqual(filterTabsByModules([{ pluginId: "notible.finance", tab: { id: "finance" } }], ["notible.planning:finance"]).length, 1);
// NO-229 RULE:CALENDAR-KEPT: a saved Planning Calendar also turns on the project Calendar (views, module "tasks").
{
  assert.deepEqual(normaliseModules(["notible.planning:timeline", "notible.planning:calendar"]),
    ["notible.planning:timeline", "notible.planning:calendar", "notible.views:calendar"], "old id kept, new one added");
  const tabs = [
    { pluginId: "notible.views", tab: { id: "tasks" } },
    { pluginId: "notible.views", tab: { id: "calendar", module: "tasks" } },
    { pluginId: "notible.views", tab: { id: "notes", module: "tasks" } },
    { pluginId: "notible.planning", tab: { id: "timeline" } },
    { pluginId: "notible.planning", tab: { id: "calendar" } },
  ];
  const on = (enabled) => filterTabsByModules(tabs, enabled).map((item) => `${item.pluginId}:${item.tab.id}`);
  assert.deepEqual(on(["notible.planning:timeline", "notible.planning:calendar"]),
    ["notible.views:calendar", "notible.planning:timeline", "notible.planning:calendar"], "Calendar without Tasks, Notes stays off");
  assert.deepEqual(on(normaliseModules(["notible.planning:timeline", "notible.planning:calendar"])), on(["notible.planning:timeline", "notible.planning:calendar"]), "a Modules save (normalised list) keeps it");
  assert.deepEqual(on(["notible.planning:timeline"]), ["notible.planning:timeline"], "no saved Planning Calendar: no Calendar without Tasks");
}
// D3: plugins that are off are offered; running ones are not.
assert.deepEqual(offeredModules([{ pluginId: "notible.finance" }], "project").map((offer) => offer.pluginId), ["notible.planning", "notible.automations"]);
assert.deepEqual(offeredModules([], "space").map((offer) => offer.pluginId), ["notible.planning"]);

// NO-211: a tab with `module` goes with its sibling's module and is not a module of its own.
{
  const snap = [{ pluginId: "a", objectTabs: [
    { id: "tasks", label: "Tasks", objectTypes: ["project"], defaultFor: ["project"], order: 0 },
    { id: "notes", label: "Notes", objectTypes: ["project"], order: 2, module: "tasks" },
    { id: "board", label: "Board", objectTypes: ["project"], order: 3 },
  ] }, { pluginId: "b", objectTabs: [{ id: "tasks", label: "Other", objectTypes: ["project"], order: 4 }] }];
  assert.deepEqual(availableModules(snap, "project").map((row) => row.id), ["a:tasks", "a:board", "b:tasks"], "Notes is not offered as a module");
  const items = snap.flatMap((entry) => entry.objectTabs.map((tab) => ({ pluginId: entry.pluginId, tab })));
  const ids = (enabled) => filterTabsByModules(items, enabled).map((item) => `${item.pluginId}:${item.tab.id}`);
  assert.deepEqual(ids(["a:tasks"]), ["a:tasks", "a:notes"], "Tasks on brings Notes, saved lists need no migration");
  assert.deepEqual(ids(["a:board"]), ["a:board"], "Tasks off hides Notes");
  assert.deepEqual(ids(["b:tasks"]), ["b:tasks"], "another plugin's tasks module does not switch it on");
  assert.equal(ids(undefined).length, 4, "no module list shows everything");
}
// NO-228 RULE:LEGACY-QUIET-MODULES: with no module list, the picker lists defaults, modules with
// content, tabs that cannot say, and the open tab; a joined tab follows its module's answer.
{
  const has = async () => true;
  const items = [
    { pluginId: "v", tab: { id: "tasks", defaultFor: ["project"] } },
    { pluginId: "v", tab: { id: "calendar", module: "tasks" } },
    { pluginId: "p", tab: { id: "timeline", hasContent: has } },
    { pluginId: "p", tab: { id: "milestones", hasContent: has } },
    { pluginId: "f", tab: { id: "finance", hasContent: has } },
    { pluginId: "w", tab: { id: "board", hasContent: has } },
    { pluginId: "x", tab: { id: "third-party" } },
  ];
  const ids = (content, keep, kind = "project") => legacyListedTabs(items, kind, new Map(Object.entries(content)), keep).map((item) => item.tab.id);
  assert.deepEqual(ids({}), ["tasks", "calendar", "third-party"], "nothing known yet: defaults, their joined tabs and tabs that cannot say");
  assert.deepEqual(ids({ "p:milestones": true, "f:finance": false }), ["tasks", "calendar", "milestones", "third-party"], "a module with content is listed, an empty one is not");
  assert.deepEqual(ids({}, "board"), ["tasks", "calendar", "board", "third-party"], "the open tab is never hidden");
  assert.deepEqual(ids({ "p:timeline": true }, undefined, "folder"), ["tasks", "calendar", "timeline", "third-party"], "a tab that cannot say stays listed on any kind");
  const rec = (type, props = {}, content = "") => ({ id: type, type, title: type, props: JSON.stringify(props), content });
  assert.equal(contentRules.timeline([rec("task", { status: "todo" })]), false, "undated work is not on a timeline");
  assert.equal(contentRules.timeline([rec("task", { due: "2026-12-10" })]), true);
  assert.equal(contentRules.timeline([rec("financial_entry", { date: "2026-12-10" })]), false, "a dated cost is not timeline work");
  assert.equal(contentRules.planning([rec("milestone")]), true);
  assert.equal(contentRules.planning([rec("task")]), false);
  assert.equal(contentRules.finance({}, []), false);
  assert.equal(contentRules.finance({ plannedBudget: "" }, []), false, "a cleared budget is empty");
  assert.equal(contentRules.finance({ plannedBudget: 5000 }, []), true);
  assert.equal(contentRules.finance({ plannedBudget: 0 }, []), true, "a budget of 0 was set on purpose");
  assert.equal(contentRules.finance({}, [rec("time_entry")]), true);
  assert.equal(contentRules.calendar({ _projectCalendars: { connections: [] } }, []), false);
  assert.equal(contentRules.calendar({ _projectCalendars: { connections: [{ id: "google:x" }] } }, []), true);
  assert.equal(contentRules.calendar({}, [rec("calendar_event")]), true);
  assert.equal(contentRules.workTable({}, [rec("note")]), false);
  assert.equal(contentRules.workTable({}, [rec("issue")]), true);
  const board = (nodes) => rec("whiteboard", { _containerBoard: true }, JSON.stringify({ version: 1, nodes, edges: [] }));
  assert.equal(contentRules.board([board([])]), false, "an opened, empty board is empty");
  assert.equal(contentRules.board([board([{ id: "n" }])]), true);
  assert.equal(contentRules.board([{ ...board([{ id: "n" }]), props: "{}" }]), false, "another whiteboard in the folder is not its board");
  assert.equal(isFilled([]), false);
}
{
  // RULE:HAS-CONTENT-TIMEOUT (NO-226): one plugin's hasContent that never settles must not keep every module out.
  const { readFileSync } = await import("node:fs");
  const panel = readFileSync(new URL("../src/product/CorePluginContainerPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /RULE:HAS-CONTENT-TIMEOUT[\s\S]*Promise\.race\(\[[\s\S]*tab\.hasContent!\(containerId\)[\s\S]*resolve\(true\), 3000/, "hasContent answers race a 3 s timeout that counts as content");
}
console.log("container-modules-check: ok");
