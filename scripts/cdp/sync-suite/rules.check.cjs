// Proves that the sync suite's rules can fail (NO-466): npm run test:sync-suite-rules
// No app and no server: two windows are played by objects in memory. Every
// false pass found in review NO-510 is here.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const ui = require("./ui.cjs");
const tokens = require("../sync-tokens.cjs");
const { workers, judge, noWindow, lostPairing, tally } = require("./verdict.cjs");

const doc = (text) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const item = (id, title, text, more) => ({ id, type: "note", title, content: doc(text), props: "{}", archived_at: null, trashed_at: null, parent_id: null, ...more });
const link = (from_id, to_id) => ({ from_id, to_id, kind: "links_to", created_at: 1 });

/** Fresh rules and two connected windows. `write(rules, page)` is what the scenario did; `a` and `b` what is there afterwards. */
async function play({ write = () => {}, a = {}, b = a, sync = () => ({ state: "ok", problem: null, text: "" }), problem = () => null, waiting = false, connected = true, options = {} }) {
  delete require.cache[require.resolve("./rules.cjs")];
  const rules = require("./rules.cjs");
  const window = (label, data) => {
    const s = { label, data: { objects: [], relations: [], tombstones: [], relationTombstones: [], pluginData: [], conflicts: [], ...data }, now: null, syncs: 0 };
    s.page = { evaluate: async (_, input) => {
      if (!input) return "{}";
      const [command, args] = input;
      if (command === "sync_export") return structuredClone(s.data);
      if (command === "get_object") return s.now;
      if (command === "create_object") return { id: args.id };
      return null;
    } };
    rules.watch(s.page, label);
    return s;
  };
  const devices = [window("A", a), window("B", b)];
  Object.assign(ui, {
    open: async () => true, auto: async () => {}, connected: async () => connected, place: async () => "here", text: async () => "the page",
    waitingNamed: async () => waiting, problem: async (s) => problem(s), sync: async (s) => sync(s, ++s.syncs),
  });
  await write((s, command, args) => rules.invoke(devices[s].page, command, args), devices);
  const log = console.log;
  console.log = () => {};
  try { return (await rules.finish({ devices, ...options })).map((x) => `${x.rule}: ${x.detail}`); } finally { console.log = log; }
}
const breaks = async (name, setup, ...expected) => {
  const found = await play(setup);
  assert.equal(found.length, expected.length, `${name}: ${JSON.stringify(found)}`);
  expected.forEach((pattern, i) => assert.match(found[i], pattern, name));
};
const keeps = (name, setup) => breaks(name, setup);
const create = (id, title, text) => (invoke) => invoke(0, "create_object", { id, title, content: doc(text), type: "note" });
const both = (...steps) => async (...args) => { for (const step of steps) await step(...args); };
const copy = (id, title, text) => item(id, `${title} (conflict copy — A)`, text);

(async () => {
  // ---- lost
  const same = create("1", "same", "shared");
  await keeps("the item itself", { write: same, a: { objects: [item("1", "same", "shared")] } });
  await breaks("another item with the same title and text", { write: same, a: { objects: [item("2", "same", "shared")] } }, /^lost: content "shared" of "same".*on no device/, /^lost: title "same"/);
  await breaks("the text only as part of a longer one", { write: same, a: { objects: [item("1", "same", "shared and more")] } }, /^lost: content/);
  await breaks("the title only as part of a longer one", { write: same, a: { objects: [item("1", "same (2)", "shared")] } }, /^lost: title/);
  await breaks("on one device only", { write: same, a: { objects: [item("1", "same", "shared")] }, b: {} }, /^equal: A and B/, /^lost: content.*missing on B/, /^lost: title.*missing on B/);
  await keeps("a conflict copy", { write: same, a: { objects: [copy("9", "same", "shared")] } });
  await breaks("a copy of another item", { write: same, a: { objects: [copy("9", "other", "shared")] } }, /^lost: content/, /^lost: title/);
  await breaks("a copy that Core says is another item's", { write: same, a: { objects: [copy("9", "same", "shared")], conflicts: [{ originalId: "7", copyId: "9" }] } }, /^lost: content/, /^lost: title/);
  const twins = both(create("1", "same", "shared"), create("2", "same", "shared"));
  await breaks("one copy for two items", { write: twins, a: { objects: [copy("9", "same", "shared")] } }, /^lost: content/, /^lost: title/);
  await keeps("two copies for two items", { write: twins, a: { objects: [copy("8", "same", "shared"), copy("9", "same", "shared")] } });
  await keeps("copies that fit only one way round", { write: both(twins, (invoke, [a]) => { a.now = item("1", "same", "shared"); return invoke(0, "update_object", { id: "1", title: "first" }); }), a: { objects: [copy("8", "same", "shared"), copy("9", "first", "shared")] } });
  await keeps("replaced by someone who saw it", { write: both(same, (invoke, [a]) => { a.now = item("1", "same", "shared"); return invoke(0, "update_object", { id: "1", content: doc("newer") }); }), a: { objects: [item("1", "same", "newer")] } });
  await breaks("replaced by someone who had an older one", { write: both(same, (invoke, [a]) => { a.now = item("1", "same", "old"); return invoke(0, "update_object", { id: "1", content: doc("newer") }); }), a: { objects: [item("1", "same", "newer")] } }, /^lost: content "shared"/);
  await breaks("deleting one twin says nothing of the other", { write: both(twins, (invoke, [a]) => { a.now = item("1", "same", "shared"); return invoke(0, "delete_object", { id: "1" }); }), a: {} }, /^lost: content/, /^lost: title/);
  const linked = both(create("1", "one", "x"), create("2", "two", "y"), (invoke) => invoke(0, "create_relation", { fromId: "1", toId: "2", kind: "links_to" }));
  const ends = [item("1", "one", "x"), item("2", "two", "y")];
  await keeps("a link", { write: linked, a: { objects: ends, relations: [link("1", "2")] } });
  await breaks("a link that went", { write: linked, a: { objects: ends } }, /^lost: link 1 -> 2/);
  const record = (invoke) => invoke(0, "plugin_data_request", { op: "set", pluginId: "p", key: "k", value: { x: 1 } });
  await keeps("plugin data", { write: record, a: { pluginData: [{ plugin_id: "p", key: "k", value_json: '{"x":1}' }] } });
  await breaks("plugin data that went", { write: record, a: { pluginData: [{ plugin_id: "p", key: "k", value_json: "null" }] } }, /^lost: plugin data p\/k/);

  // ---- an allowed loss
  const loss = { allow: { why: "a reason", lost: [{ title: "same", kind: "content", text: "shared" }] } }, now = { objects: [item("1", "same", "other")] };
  await keeps("exactly the allowed text", { write: same, a: now, options: loss });
  await breaks("another text beside it", { write: both(same, create("3", "unique", "mine")), a: now, options: loss }, /^lost: content "mine" of "unique"/, /^lost: title "unique"/);
  await breaks("another field of it", { write: same, a: {}, options: loss }, /^lost: title "same"/);
  await breaks("an allowed loss that didn't happen", { write: same, a: { objects: [item("1", "same", "shared")] }, options: loss }, /^lost: the allowed loss.*did not happen/);
  for (const allow of [{ lost: "a reason" }, { why: "x", lost: [{ title: "same" }] }, { repeat: "a reason" }, { lost: loss.allow.lost }]) await assert.rejects(play({ options: { allow } }), /can't switch a rule off/);

  // ---- equal
  const one = item("1", "one", "x");
  for (const [name, a, b] of [
    ["an extra link", { objects: ends, relations: [link("1", "2")] }, { objects: ends }],
    ["a deletion", { tombstones: [{ object_id: "5", deleted_at: 1 }] }, {}],
    ["a removed link", { relationTombstones: [{ ...link("1", "2"), deleted_at: 1 }] }, {}],
    ["plugin data", { pluginData: [{ plugin_id: "p", key: "k", value_json: "1" }] }, { pluginData: [{ plugin_id: "p", key: "k", value_json: "2" }] }],
    ["the archive", { objects: [{ ...one, archived_at: 5 }] }, { objects: [one] }],
    ["the parent", { objects: [{ ...one, parent_id: "2" }] }, { objects: [one] }],
    ["one more copy", { objects: [one, copy("8", "one", "x"), copy("9", "one", "x")] }, { objects: [one, copy("8", "one", "x")] }],
  ]) await breaks(name, { a, b }, /^equal: A and B/);

  const far = [{ object_id: "1", deleted_at: Date.now() + 3 * 86400000 }];
  await keeps("a deletion the others may not take yet", { a: { tombstones: far }, b: {} });
  await breaks("the same, where the item is still there", { a: { tombstones: far }, b: { objects: [one] } }, /^equal: A and B/);

  // ---- syncs that fail; the first six calls settle, the last four are the quiet ones
  await breaks("quiet syncs that throw", { sync: (s, n) => { if (n > 3) throw new Error("no answer"); return { state: "ok", text: "" }; } }, ...Array(4).fill(/^says-why: quiet sync \d: [AB] doesn't sync \(stuck\): no answer/));
  await breaks("the very last sync", { sync: (s, n) => (s.label === "B" && n === 5 ? { state: "error", text: "refused" } : { state: "ok", text: "" }) }, /^says-why: quiet sync 2: B doesn't sync \(error\): refused/);
  await breaks("a problem beside an ok", { problem: (s) => (s.label === "A" && s.syncs > 3 ? "offline" : null) }, /quiet sync 1: A says "offline"/, /quiet sync 2: A says "offline"/);
  await keeps("a page that names what waits", { sync: () => ({ state: "error", text: "" }), waiting: true });
  await breaks("the last settling sync", { sync: (s, n) => { if (n === 3) throw new Error("no answer"); return { state: "ok", text: "" }; } }, /^says-why: A doesn't sync/, /^says-why: B doesn't sync/);
  await breaks("nobody connected", { connected: false }, /A is not connected at the end/, /B is not connected at the end/);
  await keeps("not connected, as the scenario says", { connected: false, options: { stopped: { A: null, B: null } } });
  await breaks("connected, although it should not be", { options: { stopped: { A: null } } }, /A should not be connected/);
  await breaks("no window left", { options: { devices: [] } }, /no window is open/);

  // ---- repeat
  await breaks("a quiet sync that changes something", { sync: (s, n) => { if (n === 5) s.data.objects.push(item("7", "again", "x")); return { state: "ok", text: "" }; } }, /^repeat: A changed.*"again" is extra/, /^repeat: B changed/);

  await breaks("a quiet sync that adds a deletion dated ahead", { sync: (s, n) => { if (s.label === "A" && n === 4) s.data.tombstones.push(...far); return { state: "ok", text: "" }; } }, /^repeat: A changed.*deletion 1 is extra/);

  // ---- the command
  assert.equal(workers(undefined, 16), 5);
  assert.equal(workers("3", 16), 3);
  for (const value of ["-1", "0", "x", "1.5", "33", "NaN", " "]) assert.throws(() => workers(value, 16), /SUITE_JOBS/, value);
  assert.equal(judge(0, "PASS one\nRULES kept").ok, true);
  assert.match(judge(0, "").why, /without checking/);
  assert.equal(judge(0, "PASS one\nFAIL two").ok, false);
  assert.equal(judge(1, "PASS one").ok, false);
  assert.equal(judge(null, "PASS one").ok, false, "killed");
  assert.equal(judge(3, "KNOWN why").known, "why");
  assert.equal(judge(3, "PASS one").ok, false);
  const gone = "FAIL A syncs\n     unknown: No matching entry found in secure storage";
  assert.deepEqual([{ ok: false, log: gone }, { ok: true, log: gone }, { ok: false, known: "why", log: gone }, { ok: false, log: "FAIL A syncs" }].map(lostPairing), [true, false, false, false], "only that failure is repeated");
  assert.equal(lostPairing({ ok: false, log: "PASS one\nFAIL the scenario ran to the end\n     No matching entry found in secure storage\n\n    at go\nUnpaired x" }), true);
  assert.equal(lostPairing({ ok: false, log: "FAIL the scenario ran to the end\n     Windows no longer has this device's sign-in for the server" }), true);
  for (const other of ["BROKEN lost | missing note | unique note gone\n", "FAIL B has the note\n", "FAIL took more than 8 minutes\n"]) {
    assert.equal(lostPairing({ ok: false, log: `${other}${gone}` }), false, `another failure stands: ${other}`);
    assert.equal(lostPairing({ ok: false, log: `${gone}\n${other}` }), false, `another failure stands: ${other}`);
    assert.equal(noWindow({ ok: false, log: `${other}FAIL the scenario ran to the end\n     CDP did not come up on port 1` }), false, other);
  }
  assert.equal(lostPairing({ ok: false, log: "BROKEN says-why | A doesn't sync: No matching entry found in secure storage" }), false, "nor is a broken rule repeated");
  assert.equal(noWindow({ ok: false, log: "FAIL the scenario ran to the end\n     CDP did not come up on port 1" }), true);
  const jobs = [{ name: "x" }, { name: "y" }], done = (name) => ({ job: { name }, ok: true });
  assert.equal(tally(jobs, jobs.map((j) => done(j.name))).ok, true);
  assert.deepEqual([tally(jobs, [done("x")]).ok, tally(jobs, [done("x")]).missing], [false, ["y"]]);
  assert.equal(tally(jobs, [done("x"), done("x")]).ok, false);
  assert.equal(tally(jobs, []).ok, false);
  assert.equal(tally([], []).ok, false);
  const run = spawnSync(process.execPath, [path.join(__dirname, "run.cjs"), "clock-ahead/server"], { encoding: "utf8", env: { ...process.env, SUITE_JOBS: "-1" } });
  assert.notEqual(run.status, 0, "the command refuses SUITE_JOBS=-1");
  assert.match(run.stderr, /SUITE_JOBS/);

  // ---- pairings
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const log = `Pairing ${id(1)}\nPairing ${id(2)}\nINFO Pairing ${id(5)}\nUnpaired ${id(1)}\nPairing ${id(3)}\n`;
  assert.deepEqual(tokens.left(log), [id(2), id(3)]);
  const store = new Set([id(2), id(3), id(4)].map((x) => `${x}.com.notible.sync.server.sandbox`)), calls = [];
  const cmdkey = (arg) => { calls.push(arg); if (arg === "/list") return [...store].join("\n"); if (arg.includes(id(3))) throw new Error("denied"); store.delete(arg.slice("/delete:".length)); return ""; };
  assert.deepEqual(tokens.removeLeft(log, cmdkey), [id(3)], "what could not be removed is named");
  assert.ok(store.has(`${id(4)}.com.notible.sync.server.sandbox`) && calls.length === 3, "another run's pairing is left alone");
  store.add(`${id(1)}.com.notible.sync.server.sandbox`);
  assert.deepEqual(tokens.removeReturned(log, cmdkey), [id(3)]);
  assert.deepEqual([...store].sort(), [id(3), id(4)].map((x) => `${x}.com.notible.sync.server.sandbox`), "a removed one that came back goes too");
  assert.deepEqual(tokens.removeLeft("PASS", () => assert.fail("nothing to do")), []);
  let answer = "The store is locked", respond;
  const page = { on: (_, listener) => { respond = listener; }, evaluate: async () => answer };
  const response = (command, body, sent, state = "ok") => ({ url: () => `http://ipc.localhost/${command}`, headers: () => ({ "tauri-response": state }), json: async () => body, request: () => ({ postData: () => JSON.stringify(sent) }) });
  const said = console.log;
  console.log = () => {};
  try {
    tokens.watch(page);
    await respond(response("sync_pair", { id: id(6) }));
    await respond(response("sync_pair", { id: id(7) }));
    await respond(response("sync_unpair", null, { id: id(6) }, "error"));
    assert.equal(tokens.pending(), 2, "a refused sync_unpair changes nothing");
    await respond(response("sync_unpair", null, { id: id(6) }));
    assert.equal(tokens.pending(), 1);
    await tokens.forget(page);
    assert.equal(tokens.pending(), 1, "still tracked after a refusal");
    answer = "No matching entry found in secure storage";
    await tokens.forget(page);
    assert.equal(tokens.pending(), 0);
  } finally { console.log = said; }
  console.log("sync suite rules check passed");
})().catch((error) => { console.error(error); process.exit(1); });
