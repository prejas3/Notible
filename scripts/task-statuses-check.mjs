// R4 T2 (repair plan D2): which task statuses a project shows.
//   node --experimental-strip-types scripts/task-statuses-check.mjs
import assert from "node:assert/strict";
import { boardStatusesForTypes, defaultStatus, emptyStatusColumns, isClosedStatus, NEW_PROJECT_PROPS, orderStatuses, schemaField, SIMPLE_TASK_STATUSES, shownStatuses, statusChoices, statusColor, statusForType, visibleKanbanColumns } from "../plugins/builtin/task-statuses.ts";
import { WORK_MODEL_DEFINITIONS } from "../plugins/builtin/work-models.ts";

for (const status of ["done", "completed", "complete", "closed", "resolved", "cancelled", "canceled", "archived", "released", "merged"]) {
  assert.equal(isClosedStatus(`  ${status.toUpperCase()}  `), true, status);
}
for (const status of ["review", "in review", "in progress", "undone", "", undefined, ["done"]]) {
  assert.equal(isClosedStatus(status), false, String(status));
}

const all = WORK_MODEL_DEFINITIONS.find((model) => model.name === "task").fields.status.options;
assert.equal(all.length, 13, "the Task type includes review and merged");
assert.ok(all.includes("review") && all.includes("merged"));
for (const status of SIMPLE_TASK_STATUSES) assert.ok(all.includes(status), `${status} is a real task status`);

// Simple projects show four; other projects show all configured statuses.
assert.deepEqual(shownStatuses(all, { ...NEW_PROJECT_PROPS }, "task"), ["todo", "in-progress", "blocked", "done"]);
assert.deepEqual(shownStatuses(all, {}, "task"), all);
assert.deepEqual(shownStatuses(all, undefined, "task"), all);
assert.deepEqual(shownStatuses(all, { statusSet: "all" }, "task"), all);
// Only tasks: issues keep their own lifecycle.
const issue = WORK_MODEL_DEFINITIONS.find((model) => model.name === "issue").fields.status.options;
const types = WORK_MODEL_DEFINITIONS.map(({ name, fields }) => ({ name, schema: JSON.stringify({ fields }) }));
types.push({ name: "note", schema: "{}" });
types.push({ name: "custom", schema: '{"fields":{"status":{"type":"text"}}}' });
assert.equal(defaultStatus(types, "task", NEW_PROJECT_PROPS), "todo");
assert.equal(defaultStatus(types, "task"), "triage");
assert.equal(defaultStatus(types, "issue", NEW_PROJECT_PROPS), "triage");
assert.equal(statusForType(types, "custom", "  Waiting for input  "), "Waiting for input");
assert.deepEqual(boardStatusesForTypes(types, ["task", "note"], NEW_PROJECT_PROPS, SIMPLE_TASK_STATUSES), SIMPLE_TASK_STATUSES);
assert.ok(boardStatusesForTypes(types, ["task", "issue"], NEW_PROJECT_PROPS, SIMPLE_TASK_STATUSES).includes("resolved"));
assert.equal(Boolean(schemaField(types, "note", "status")), false);
assert.equal(statusForType(types, "note", "done"), undefined);
assert.equal(statusForType(types, "issue", "todo"), undefined);
assert.equal(statusForType(types, "issue", "Resolved"), "resolved");
assert.deepEqual(shownStatuses(issue, { ...NEW_PROJECT_PROPS }, "issue"), issue);
// A schema without those statuses falls back to its own list.
assert.deepEqual(shownStatuses(["a", "b"], { ...NEW_PROJECT_PROPS }, "task"), ["a", "b"]);

// A picker still offers a record's own status when it is outside the shown set.
assert.deepEqual(statusChoices(["todo", "done"], "triage"), ["todo", "done", "triage"]);
assert.deepEqual(statusChoices(["todo", "done"], "Done"), ["todo", "done"]);
assert.deepEqual(statusChoices(["todo", "done"], ""), ["todo", "done"]);

const columns = ["todo", "in-progress", "blocked", "resolved", "__none__"];
const grouped = new Map(columns.map((column) => [column, []]));
grouped.get("in-progress").push("task");
grouped.get("resolved").push("legacy task");
grouped.get("__none__").push("unstatused task");
assert.deepEqual(visibleKanbanColumns(columns, grouped, false), ["in-progress", "resolved", "__none__"]);
assert.deepEqual(visibleKanbanColumns(columns, grouped, true), columns);
grouped.get("in-progress").pop();
grouped.get("blocked").push("task");
assert.deepEqual(visibleKanbanColumns(columns, grouped, false), ["blocked", "resolved", "__none__"]);
assert.ok(visibleKanbanColumns(columns, grouped, true).includes("in-progress"), "the next drag can return the last card");
assert.deepEqual(emptyStatusColumns(columns.slice(0, 3), [" In-progress ", "Resolved", ""]), ["todo", "blocked"]);
assert.deepEqual(orderStatuses(["todo", "done", "In review", "closed"]), ["todo", "In review", "done", "closed"]);
assert.equal(statusColor("In progress"), statusColor("in-progress"));
assert.equal(statusColor("In progress"), "var(--notible-color-blue)");
assert.notEqual(statusColor("In progress"), statusColor("blocked"));

console.log("task-statuses-check: ok");
