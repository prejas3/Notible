// NO-478: text whose save failed is put aside and never replaces newer text.
import assert from "node:assert/strict";
import { draftKey, draftsOf, laterDraft, putAside, settleDraft } from "../src/core/app/unsavedDrafts.ts";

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
// Both places can hold a draft of one opening (a refused write goes to localStorage). Each `start` is a new window on the same disk.
{
  const local = storage(), disk = new Map();
  let refuse = false, unreadable = false;
  globalThis.localStorage = new Proxy(local, { ownKeys: () => Array.from({ length: local.length }, (_, i) => local.key(i)), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  const later = (fn) => setTimeout(fn, 1);
  const drafts = (transaction) => ({
    put(value, key) { if (refuse) throw new Error("refused write"); disk.set(key, value); },
    delete(key) { disk.delete(key); },
    openCursor() {
      if (unreadable) throw new Error("unreadable");
      const request = {}, rows = [...disk];
      const step = () => { const row = rows.shift(); request.result = row ? { key: row[0], value: row[1], continue: () => later(step) } : null; request.onsuccess(); };
      later(step);
      return request;
    },
    transaction,
  });
  globalThis.indexedDB = { open() { const request = { result: { transaction() { const t = { objectStore: () => drafts(t) }; later(() => t.oncomplete?.()); return t; } } }; later(() => request.onsuccess()); return request; } };
  const settled = () => new Promise((resolve) => setTimeout(resolve, 40));
  let window = 0;
  const start = async () => { const module = await import(`../src/core/app/unsavedDraftStore.ts?window=${window += 1}`); await module.loadDrafts(); await settled(); return module.draftStore; };
  const texts = (from) => draftsOf(from, "n").map(({ draft }) => draft.content).sort();
  const wipe = () => { disk.clear(); while (local.length) local.removeItem(local.key(0)); };
  const type = async (into, content, refused) => { refuse = refused; putAside(into, draftKey("n", 1), { title: "Plan", content }, base); await settled(); refuse = false; };
  const error = console.error;
  console.error = () => {};
  try {
    for (const order of [[true, false], [false, true]]) {
      const now = await start();
      await type(now, "one first", order[0]);
      const old = [new Map(disk), local.length ? [local.key(0), local.getItem(local.key(0))] : null];
      await type(now, "one first second", order[1]);
      if (order[0]) assert.equal(local.length, 0, "a write that lands retires the refused one");
      assert.deepEqual(texts(await start()), ["one first second"], `refused ${order}: the newer text`);
      // The older one is still on disk: localStorage reaches it late.
      if (old[1]) local.setItem(...old[1]); else for (const entry of old[0]) disk.set(...entry);
      const next = await start();
      assert.deepEqual(texts(next), ["one first second"], `refused ${order}: also with the older one still there`);
      next.removeItem(draftKey("n", 1));
      await settled();
      assert.deepEqual([disk.size, local.length], [0, 0], "a save clears both places");
    }
    // Put aside by different windows, or by an older Notible: nobody knows, so both stay, also over more starts.
    const entry = (content, order) => JSON.stringify({ title: "Plan", content, base: { title: "Plan", content: "3:x" }, order });
    for (const [a, b] of [[{ run: "a", n: 9 }, { run: "b", n: 1 }], [undefined, { run: "b", n: 1 }], [undefined, undefined]]) {
      wipe();
      local.setItem(draftKey("n", 1), entry("in localStorage", a));
      disk.set(draftKey("n", 1), entry("in the database", b));
      for (let i = 0; i < 3; i += 1) assert.deepEqual(texts(await start()), ["in localStorage", "in the database"], "both texts are kept");
      assert.deepEqual([disk.size, local.length], [2, 0]);
    }
    // The database can't be read: what it holds isn't replaced by the older text.
    wipe();
    local.setItem(draftKey("n", 1), entry("older", { run: "a", n: 1 }));
    disk.set(draftKey("n", 1), entry("newer", { run: "a", n: 2 }));
    unreadable = true;
    const blind = await start();
    unreadable = false;
    assert.deepEqual(texts(blind), ["older"]);
    draftsOf(blind, "n").forEach(({ key }) => blind.removeItem(key)); // it was saved
    await settled();
    assert.deepEqual(texts(await start()), ["newer"], "still there at the next start");
  } finally { console.error = error; }
}
assert.equal(laterDraft("{broken", "{}"), null);
console.log("unsaved drafts check passed");
