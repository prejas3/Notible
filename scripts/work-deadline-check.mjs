import assert from "node:assert/strict";
import { workDeadline, matchesDeadline, workspaceHorizon } from "../plugins/builtin/work-deadline.ts";
import { previewRuleMatches, parsePluginAutomationRules } from "../plugins/builtin/automations.ts";

process.env.TZ = "Europe/Warsaw";
const sunday = new Date(2026, 11, 13, 12);
const classify = (props, type = "task", horizon = 7) => workDeadline(type, props, sunday, horizon);
const stamp = "2026-12-12T23:30:00Z";
assert.equal(classify({ due: stamp }).bucket, "today");
assert.equal(classify({ due: "2026-12-12" }).bucket, "overdue");
assert.equal(classify({ due: "2026-12-13T00:30:00+03:00" }).bucket, "overdue");
assert.equal(classify({ status: " DONE " }).bucket, null);
assert.equal(classify({ status: "done", due: "2026-12-13" }).thisWeek, false);
assert.equal(classify({ startDate: "2026-12-12", date: "2026-12-12" }).bucket, "missing");
assert.equal(classify({ due: "", targetDate: "2026-12-12" }).bucket, "overdue");
assert.equal(classify({ due: "2026-12-13", targetDate: "2026-12-12" }).bucket, "today");
for (const due of ["2026-02-29", "2026-02-30T10:00Z", "2026-02-11T25:00", "000", 123]) {
  assert.deepEqual(classify({ due }).invalid, ["due"]);
  assert.equal(classify({ due }).bucket, null);
  assert.equal(classify({ due, targetDate: "2026-12-13" }).bucket, "today");
}
for (const type of ["task", "issue", "milestone", "cycle", "release"]) {
  const next = classify({ due: "2026-12-20" }, type);
  assert.equal(matchesDeadline(next, "soon"), true);
  assert.equal(matchesDeadline(next, "this_week"), false);
  assert.equal(classify({ due: "2026-12-20" }, type, 6).bucket, "later");
  assert.equal(classify({ due: "2026-12-07" }, type).thisWeek, true);
}
for (const type of ["financial_entry", "time_entry", "calendar_event", "extension"]) {
  assert.equal(classify({ due: "2026-12-12" }, type).bucket, null);
  assert.equal(matchesDeadline(classify({}, type), "no_date"), false);
}
assert.equal(classify({ _workDeadline: true, due: stamp }, "extension").bucket, "today");
for (const [start, due] of [["2026-03-28", "2026-03-30"], ["2026-10-24", "2026-10-26"]]) {
  assert.equal(workDeadline("task", { due }, new Date(start + "T12:00"), 2).days, 2);
}
assert.equal(await workspaceHorizon({ id: "p", type: "project", parent_id: "s" },
  async (id) => ({ id, type: "space", props: '{"_nextUpDays":14}' })), 14);

const legacy = { id: "r", version: 2, name: "test", trigger: { type: "manual" }, actions: [],
  conditions: { kind: "group", combinator: "and", children: [{ kind: "condition", operator: "overdue", field: "custom" }] } };
const records = [stamp, "2026-02-30", "2026-12-12"].map((custom) => ({ props: JSON.stringify({ custom, due: "2026-12-31" }) }));
assert.deepEqual(previewRuleMatches(legacy, records, sunday), records);
const [accepted] = parsePluginAutomationRules([{ ...legacy, localOverdue: true }]);
assert.deepEqual(previewRuleMatches(accepted, records, sunday), [records[2]]);
console.log("Shared work deadline checks passed");
