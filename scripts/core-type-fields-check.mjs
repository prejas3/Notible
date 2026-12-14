// NO-293: Properties shows a type's own fields, plus fields from elsewhere only
// when the item holds a value in them. Run: npm run test:core-type-fields
import assert from "node:assert/strict";
import { CORE_TYPE_FIELDS, belongsToType, hasFilledValue, splitSchemaFields } from "../plugins/builtin/core-type-fields.ts";

const text = { type: "text" };
const names = (entries) => entries.map(([name]) => name);

// A note whose type schema picked up fields from migration 007 / an upsert.
const noteSchema = [["tags", { type: "tags" }], ["postToken", text], ["uri", text], ["status", { type: "select", options: ["a"] }]];
let split = splitSchemaFields("note", noteSchema, {});
assert.deepEqual(names(split.own), ["tags"], "a plain note shows only Tags");
assert.deepEqual(names(split.other), [], "empty foreign fields are hidden");

split = splitSchemaFields("note", noteSchema, { uri: "https://example.org", postToken: "  ", status: "a" });
assert.deepEqual(names(split.other), ["uri", "status"], "a foreign field with a value stays visible under Other fields");

// The item's own ad-hoc field of the same key is shown by its own section, once.
split = splitSchemaFields("note", noteSchema, { uri: "x", _customFields: [{ key: "uri", label: "URI", type: "url" }] });
assert.deepEqual(names(split.other), [], "a custom field is not shown twice");

const extended = [...noteSchema, ["storyPoints", { type: "number" }]];
assert.deepEqual(names(splitSchemaFields("note", extended, {}, ["storyPoints"]).own), ["tags", "storyPoints"]);
assert.deepEqual(names(splitSchemaFields("note", extended, { storyPoints: 0 }).other), ["storyPoints"]);

// Task keeps every field it really has; plugin and user types keep their whole schema.
split = splitSchemaFields("task", CORE_TYPE_FIELDS.task.map((name) => [name, text]), {});
assert.equal(split.own.length, CORE_TYPE_FIELDS.task.length, "task keeps all its own fields, empty or not");
split = splitSchemaFields("notible.library.item", [["isbn", text], ["link", text]], {});
assert.deepEqual(names(split.own), ["isbn", "link"], "a plugin type's schema is shown whole");
assert.ok(belongsToType(undefined, "anything"), "no type: nothing is filtered");

for (const [value, filled] of [[undefined, false], [null, false], ["", false], [" ", false], [[], false], [{}, false], [false, false], [0, true], [true, true], ["x", true], [["a"], true]]) {
  assert.equal(hasFilledValue(value), filled, `hasFilledValue(${JSON.stringify(value)})`);
}

console.log("core-type-fields check passed");
