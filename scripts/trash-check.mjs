import assert from "node:assert/strict";
import { purgeTitle, purgeResult, trashScope, units } from "../src/core/app/trash.ts";

const project = { id: "p", type: "project", batch: "new", until: null };
const task = { id: "t", type: "task", parent_id: "p", batch: "new", until: null };
const old = { ...task, id: "old", batch: "other" };
const held = { ...old, id: "protected", until: 123 };
const rows = [old, held, project, task];
assert.deepEqual(trashScope(rows, project).eligible, [project, old, task]);
assert.deepEqual(trashScope(rows, project, true).tree, [project, task]);
assert.deepEqual(trashScope(rows, { ...project, batch: null }, true).tree.map(r => r.id), ["p"]);
assert.deepEqual(trashScope(rows, null).held, [held]);
assert.equal(trashScope([held], null).eligible.length, 0);
assert.equal(purgeTitle([project, task], false), "Delete project and 1 task forever?");
assert.equal(purgeTitle([project, task], true), "Trwale usunąć projekt i 1 zadanie?");
assert.equal(purgeResult(1, 1, false), "1 item deleted for good. Protected in Trash: 1 item.");
assert.equal(purgeResult(2, 5, true), "Usunięto trwale 2 elementy. W koszu pod ochroną: 5 elementów.");
assert.deepEqual([1, 2, 12, 22].map(n => units(n, true)), ["1 element", "2 elementy", "12 elementów", "22 elementy"]);
console.log("Trash scope and plural checks passed.");
