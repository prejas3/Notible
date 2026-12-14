import { workDeadline } from "../plugins/builtin/work-deadline.ts";
// scripts/views-parity-check.mjs
// ponytail: pure CSV parser/serializer + column-state round-trip. No React.
// Run: node --experimental-strip-types scripts/views-parity-check.mjs
import assert from "node:assert/strict";
import { parseDelimited, objectsToCsv, viewsFromObject, passesTypeFilter, viewCreateDefaults, monthGrid, VIEW_LAYOUTS, matchesQuickFilter, quickFilterCount, toggleQuick, isThisWeek, containerRecords, notesRows, sortNotesRows } from "../plugins/builtin/views.ts";

const is = (field, value) => ({ kind: "condition", operator: "equals", field, value });
assert.deepEqual(viewCreateDefaults({ kind: "group", combinator: "and", children: [
  is("type", "issue"), is("due", "2026-12-03"), is("priority", "high"), is("priority", "low"),
  { kind: "group", combinator: "and", children: [is("status", "review")] },
  { kind: "group", combinator: "or", children: [is("status", "blocked"), is("status", "done")] },
] }), { type: "issue", due: "2026-12-03", status: "review" });

// parseDelimited
{
  const p = parseDelimited('a,b,c\n1,"x,y",3\r\n"he said ""hi""",,z\n');
  assert.deepEqual(p.headers, ["a", "b", "c"]);
  assert.deepEqual(p.rows, [["1", "x,y", "3"], ['he said "hi"', "", "z"]]);

  const tsv = parseDelimited("a\tb\tc\n1\t2\t3");
  assert.deepEqual(tsv.headers, ["a", "b", "c"], "tab-separated auto-detected");

  const ragged = parseDelimited("a,b,c\n1,2");
  assert.deepEqual(ragged.rows, [["1", "2", ""]], "short rows padded to header width");

  const multiline = parseDelimited('a,b\n"line1\nline2",x\n');
  assert.deepEqual(multiline.rows, [["line1\nline2", "x"]], "newline inside quotes kept");
}

// objectsToCsv + round-trip
{
  const objs = [
    { id: "1", type: "task", title: "Plain", props: JSON.stringify({ status: "open", priority: "high", due: "2026-01-02", tags: ["a", "b"], notes: "no comma" }) },
    { id: "2", type: "task", title: 'Has, comma "and" quote', props: JSON.stringify({ status: "done", notes: "multi\nline" }) },
  ];
  const csv = objectsToCsv(objs);
  const head = csv.trim().split("\r\n")[0];
  assert.deepEqual(head.split(",").slice(0, 6), ["title", "type", "status", "priority", "due", "tags"]);
  assert.ok(head.includes("notes"), "custom prop key in header");

  const back = parseDelimited(csv);
  assert.equal(back.rows.length, 2);
  const row0 = Object.fromEntries(back.headers.map((h, i) => [h, back.rows[0][i]]));
  assert.equal(row0.title, "Plain");
  assert.equal(row0.status, "open");
  assert.equal(row0.tags, "a; b");
  const row1 = Object.fromEntries(back.headers.map((h, i) => [h, back.rows[1][i]]));
  assert.equal(row1.title, 'Has, comma "and" quote', "comma+quote round-trips through quoting");
  assert.equal(row1.notes, "multi\nline", "embedded newline round-trips");
}

// column state round-trips through viewsFromObject
{
  const container = {
    id: "c1", type: "collection",
    props: JSON.stringify({ _views: [{
      id: "v", name: "V", layout: "table",
      columnSort: { id: "status", desc: true },
      columnWidths: { title: 240, status: 90 },
      columnFilters: { priority: "high" },
    }] }),
  };
  const [v] = viewsFromObject(container);
  assert.deepEqual(v.columnSort, { id: "status", desc: true });
  assert.deepEqual(v.columnWidths, { title: 240, status: 90 });
  assert.deepEqual(v.columnFilters, { priority: "high" });
}

// passesTypeFilter: explicit filter is exact; no filter hides structural types
{
  assert.equal(passesTypeFilter("task", "task"), true);
  assert.equal(passesTypeFilter("issue", "task"), false);
  assert.equal(passesTypeFilter("whiteboard", "whiteboard"), true, "explicit filter still lets structural types through");
  assert.equal(passesTypeFilter("task", undefined), true, "records show with no filter");
  assert.equal(passesTypeFilter("whiteboard", undefined), false, "whiteboard hidden from an unfiltered view");
  assert.equal(passesTypeFilter("folder", undefined), false);
}

// a project with no _views defaults to a task Kanban
{
  const [v] = viewsFromObject({ id: "p1", type: "project", props: "{}" });
  assert.equal(v.layout, "kanban");
  assert.equal(v.typeFilter, "task", "default project view is scoped to tasks");
}

// retired layouts normalise to gallery on read (no DB rewrite)
{
  assert.ok(!VIEW_LAYOUTS.includes("form"), "form is gone from the layout list");
  assert.equal(VIEW_LAYOUTS.length, 5);
  const container = { id: "c", type: "collection", props: JSON.stringify({ _views: [
    { id: "a", name: "A", layout: "form" },
    { id: "b", name: "B", layout: "canvas" },
    { id: "c", name: "C", layout: "table" },
  ] }) };
  const [a, b, c] = viewsFromObject(container);
  assert.equal(a.layout, "gallery", "form -> gallery");
  assert.equal(b.layout, "gallery", "canvas -> gallery");
  assert.equal(c.layout, "table", "known layout untouched");
}

// monthGrid: Monday-first, whole weeks only (not a fixed 6), month flagged
{
  const sep = monthGrid(2026, 8); // September 2026: Tue 1st, 30 days -> 5 weeks
  assert.equal(sep.length, 35, "Sep 2026 spans 5 weeks, not 6");
  assert.equal(sep.length % 7, 0);
  assert.equal(new Date(sep[0].iso + "T00:00:00").getDay(), 1, "first cell is a Monday");
  assert.equal(sep[0].iso, "2026-08-31");
  assert.equal(sep[sep.length - 1].iso, "2026-10-04");
  assert.equal(sep.filter((cell) => cell.inMonth).length, 30, "September has 30 days");
  assert.ok(!sep[0].inMonth && !sep[sep.length - 1].inMonth, "padded on both ends");

  // A month that starts Saturday and runs 31 days needs 6 weeks.
  const may = monthGrid(2026, 4); // May 2026 starts Fri 1st -> check width is a week multiple
  assert.equal(may.length % 7, 0);
  assert.ok(may.length >= 35 && may.length <= 42);
  assert.equal(may.filter((cell) => cell.inMonth).length, 31);
}

console.log("views-parity-check: OK");

// NO-222 quick chips: Due chips OR, Priority chips OR, groups AND; "No date" = open work without a date.
{
  const now = new Date(2026, 11, 10, 12); // Thursday
  const open = (date, priority = "") => ({ deadline: workDeadline("task", { due: date }, now), priority });
  const done = (date) => ({ deadline: workDeadline("task", { due: date, status: "done" }, now), priority: "" });
  assert.equal(open("2026-12-09").deadline.bucket === "overdue", true);
  assert.equal(done("2026-12-09").deadline.bucket === "overdue", false, "finished work is never overdue");
  assert.equal(open("2026-12-10").deadline.bucket === "overdue", false, "today is not overdue");
  assert.equal(open("").deadline.bucket === "overdue", false);
  assert.equal(isThisWeek("2026-12-07", now), true, "Monday of this week");
  assert.equal(isThisWeek("2026-12-13", now), true, "Sunday of this week");
  assert.equal(isThisWeek("2026-12-14", now), false, "next Monday");
  assert.equal(isThisWeek("2026-12-06", now), false, "last Sunday");
  assert.equal(matchesQuickFilter(open(""), undefined), true);
  assert.equal(matchesQuickFilter(open(""), { due: ["no_date"] }), true);
  assert.equal(matchesQuickFilter(done(""), { due: ["no_date"] }), false, "finished undated work is not 'No date'");
  assert.equal(matchesQuickFilter(open("2026-12-01"), { due: ["no_date", "overdue"] }), true, "Due chips OR");
  assert.equal(matchesQuickFilter(open("2026-12-01", "high"), { due: ["overdue"], priority: ["low"] }), false, "groups AND");
  assert.equal(matchesQuickFilter(open("", "High"), { priority: ["high", "urgent"] }), true, "priority ignores case");
  assert.equal(quickFilterCount({ due: ["overdue"], priority: ["high", "low"] }), 3);
  assert.equal(toggleQuick(undefined, "due", "overdue")?.due?.[0], "overdue");
  assert.equal(toggleQuick({ due: ["overdue"] }, "due", "overdue"), undefined, "last chip off stores no filter");
  assert.deepEqual(toggleQuick({ due: ["overdue"] }, "priority", "high"), { due: ["overdue"], priority: ["high"] });
  // Old views without quick keep working, and quick survives the read.
  const [kept] = viewsFromObject({ id: "p", type: "project", props: JSON.stringify({ _views: [{ id: "v", name: "V", layout: "kanban", quick: { due: ["no_date"] } }] }) });
  assert.deepEqual(kept.quick, { due: ["no_date"] }, "quick survives viewsFromObject");
}
console.log("views quick-filter checks passed");

// NO-211: a container's records reach into its folders (any depth) but not into nested projects.
{
  const o = (id, type, parent_id, updated_at = 1, title = id) => ({ id, type, parent_id, title, props: "{}", content: "", created_at: 1, updated_at });
  const all = [
    o("n1", "note", "P", 10), o("f1", "folder", "P", 5, "Research"), o("n2", "note", "f1", 30), o("f2", "folder", "f1", 4, "Vendors"),
    o("n3", "note", "f2", 20), o("t1", "task", "f2"), o("sub", "project", "P"), o("n4", "note", "sub"),
  ];
  const context = { data: { objects: { query: async ({ parentId }) => all.filter((x) => x.parent_id === parentId) } } };
  const records = await containerRecords(context, "P");
  assert.deepEqual(records.map((x) => x.id).sort(), ["f1", "f2", "n1", "n2", "n3", "sub", "t1"], "folders are entered, a nested project is not");
  const rows = notesRows("P", records, new Map([["n2", 2], ["n3", 1]]));
  const row = (id) => rows.find((x) => x.id === id);
  assert.equal(rows.length, 5, "three notes and two folders");
  assert.equal(row("n1").folder, ""); assert.equal(row("n1").folderId, null);
  assert.equal(row("n3").folder, "Research / Vendors"); assert.equal(row("n3").folderId, "f2");
  assert.equal(row("f1").open, 3, "a folder counts the open checkboxes of every note under it");
  assert.equal(row("f2").open, 1);
  assert.equal(row("f1").changed, 30, "a folder changed when a note in it did");
  assert.deepEqual(sortNotesRows(rows.filter((x) => x.kind === "note"), "changed", "desc").map((x) => x.id), ["n2", "n3", "n1"]);
  assert.deepEqual(sortNotesRows(rows.filter((x) => x.kind === "note"), "open", "desc").map((x) => x.id), ["n2", "n3", "n1"]);
  console.log("notes view checks passed");
}
