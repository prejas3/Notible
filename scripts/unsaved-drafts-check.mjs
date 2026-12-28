// NO-478: text whose save failed is put aside and never replaces newer text.
import assert from "node:assert/strict";
import { draftKey, draftsOf, putAside, settleDraft } from "../src/core/app/unsavedDrafts.ts";

function storage() {
  const map = new Map();
  return { get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, String(v)), removeItem: (k) => void map.delete(k) };
}
const base = { title: "Plan", content: "one" };
const draftOf = (text, from = base) => { const store = storage(); putAside(store, draftKey("n", 1), text, from); return draftsOf(store, "n")[0].draft; };

const body = draftOf({ title: "Plan", content: "one two" });
assert.deepEqual(settleDraft(body, base), { title: "Plan", content: "one two" }, "nothing changed: the text comes back");
assert.equal(settleDraft(body, { title: "Plan", content: "one two" }), "saved", "it was saved after all");
assert.equal(settleDraft(body, { title: "Plan", content: "one three" }), "both", "newer text stays, and the draft too");
assert.deepEqual(settleDraft(body, { title: "Renamed", content: "one" }), { title: "Renamed", content: "one two" }, "a newer title stays");
assert.equal(settleDraft(draftOf({ title: "Plan", content: "one" }), { title: "Plan", content: "newer" }), "saved", "a draft without an edit never undoes newer text");

const title = draftOf({ title: "My plan" });
assert.deepEqual(settleDraft(title, { title: "Plan", content: "newer body" }), { title: "My plan", content: "newer body" });
assert.equal(settleDraft(title, { title: "Their plan", content: "one" }), "both");
assert.equal(settleDraft(title, { title: "My plan", content: "newer" }), "saved");

// Notible 1.3.0 and older kept no base: nobody knows which text is newer.
assert.equal(settleDraft({ title: "Plan", content: "one two" }, base), "both");
assert.equal(settleDraft({ title: "Plan", content: "one" }, base), "saved");

const store = storage();
store.setItem("notible.unsavedDraft.n", JSON.stringify({ title: "old", content: "old" }));
store.setItem("notible.unsavedDraft.n.0", "{broken");
putAside(store, draftKey("n", 5), { title: "a" }, base);
putAside(store, draftKey("n2", 6), { title: "another note" }, base);
store.setItem("notible-theme", "dark");
assert.deepEqual(draftsOf(store, "n").map((entry) => entry.key), ["notible.unsavedDraft.n", "notible.unsavedDraft.n.5"]);
assert.equal(store.length, 4, "only the unreadable entry is gone");
console.log("unsaved drafts check passed");
