// What Sync meets on a real computer: a plugin only one device has, a full
// browser storage, two keys in one folder, a renewed certificate, and both
// Sync plugins side by side.
const fs = require("node:fs");
const path = require("node:path");
const L = require("../lab.cjs");
const { add, check, copies, delForGood, device, edit, folderPlace, get, go, info, join, make, move, run, same, sleep, textOf, ui, until, world } = L;

/** NO-469: a table arrives where Notible Tables isn't installed; nothing else waits for it. */
async function missingPlugin() {
  const tables = async (s) => { await L.install(s, L.other("notible-tables")); await sleep(1500); };
  const { a, b } = await world(2);
  await tables(a);
  const table = (await make(a, "table", "Travel costs")).id, note = await add(a, "beside it", "a note");
  await run(a);
  const r = await run(b);
  info("B says:", r.state, r.text.slice(0, 260));
  check(await textOf(b, note) === "a note", "the note beside it arrives");
  check(/Tables/.test(r.text), "B names the plugin it needs", r.text.slice(0, 300));
  const later = await add(b, "from B", "sent while a table waits");
  await run(b);
  await run(a);
  check(await textOf(a, later) === "sent while a table waits", "B still sends its own notes");
  await tables(b);
  await go(b, a, b);
  check(Boolean(await get(b, table)), "with the plugin installed the table arrives");
}

/** NO-465, NO-481: the browser storage is full. Notes and the notice of a move must not depend on it. */
async function fullStorage() {
  const { a, b } = await world(2);
  const note = await add(a, "n", "one");
  await go(a, b);
  await a.page.evaluate(() => { let n = 0; for (let size = 1 << 20; size >= 1; size >>= 1) for (;;) try { localStorage.setItem(`filler${n}`, "x".repeat(size)); n++; } catch { break; } });
  await edit(a, note, "two");
  await run(a);
  await run(b);
  check(await textOf(b, note) === "two", "an edit is still sent");
  await edit(b, note, "three");
  await go(b);
  await run(a);
  check(await textOf(a, note) === "three", "and one from B taken");
  await L.reload(a);
  await run(a);
  await go(b);
  check(!(await copies(a)).length && !(await copies(b)).length, "without copies");
  await a.page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith("filler")) localStorage.removeItem(key); });
  await L.reload(a);
}

/** NO-464, NO-482: two devices each made their own key in one folder. */
async function twoKeys() {
  const at = folderPlace("keys");
  const [a, b] = await Promise.all([device("A"), device("B")]);
  const x = await add(a, "from A", "a"), y = await add(b, "from B", "b");
  await L.first(a, at);
  const problem = await ui.first(b, at);
  const r = await run(b);
  info("B says:", problem, r.state, r.text.slice(0, 260));
  check(r.state === "error" || !await ui.connected(b), "the one with another key says so");
  check(!await get(a, y) && !await get(b, x), "neither took the other's");
  await move(b, at, a.key);
  await go(a, b, a, b);
  check(Boolean(await get(a, y) && await get(b, x)), "with A's key both have both");
}

/** NO-472, NO-482: the server's certificate is renewed. */
async function renewedCertificate() {
  const { at, a, b } = await world(2);
  const one = await add(a, "one", "1"), two = await add(b, "two", "2");
  await go(a, b, a);
  await L.server.offline((data) => fs.rmSync(path.join(data, "tls"), { recursive: true }));
  await edit(a, one, "A meanwhile");
  await edit(b, two, "B meanwhile");
  for (const s of [a, b]) {
    const r = await run(s);
    check(r.state === "error" && /certificate/.test(r.problem), `${s.label}: the new certificate is named`, `${r.problem}: ${r.text.slice(0, 200)}`);
    await ui.disconnect(s, { anyway: true });
    check(!await move(s, at, s.key), `${s.label} connects again`, await ui.text(s));
  }
  await go(a, b, a, b);
  for (const s of [a, b]) check(await textOf(s, one) === "A meanwhile" && await textOf(s, two) === "B meanwhile", `${s.label} has what both wrote meanwhile`);
}

/** NO-482: both Sync plugins on A and B, each in its own folder, both by themselves. */
async function bothPlugins() {
  const ids = { full: "notible.sync", simple: "notible.sync.simple" };
  const at = { full: folderPlace("full"), simple: folderPlace("simple") };
  const list = [await device("A"), await device("B")], [a, b] = list;
  const turn = async (s, which, on) => {
    const version = JSON.parse(fs.readFileSync(path.join(L.plugin(which === "simple"), "plugin.json"), "utf8")).version;
    await L.raw(s.page, "set_plugin_registry_state", { pluginId: ids[which], version, pluginState: on ? "active" : "disabled", lastError: null });
  };
  const only = async (which) => { for (const s of list) { for (const w of ["full", "simple"]) await turn(s, w, w === which); s.simple = which === "simple"; await L.reload(s); } };
  await L.first(a, at.full);
  await join(b, at.full, a);
  for (const s of list) { await turn(s, "full", false); s.simple = true; await L.install(s, L.plugin(true)); }
  await L.first(a, at.simple);
  await join(b, at.simple, a);
  const one = await add(a, "one", "1"), gone = await add(a, "gone", "x");
  for (const which of ["simple", "full"]) { await only(which); await go(a, b, a); }
  // Now both at once, only by themselves.
  for (const which of ["simple", "full"]) { await only(which); for (const s of list) await ui.auto(s, true); }
  for (const s of list) { await turn(s, "simple", true); await L.reload(s); }
  await edit(a, one, "edited on A");
  await delForGood(a, gone);
  for (const s of list) await L.reload(s);
  await until("B gets A's edit by itself", async () => await textOf(b, one) === "edited on A" && !await get(b, gone), 60000);
  await edit(b, one, "then on B");
  await L.reload(b);
  await sleep(12000);
  await L.reload(a);
  await until("A gets B's edit by itself", async () => await textOf(a, one) === "then on B", 60000);
  for (const which of ["simple", "full"]) { await only(which); for (const s of list) await ui.auto(s, false); await go(a, b, a, b); await same(`with ${which}`, a, b); }
  // When both plugins take the same edit at one moment, each has its own history of
  // it, and now and then one keeps a spare copy (also before NO-508). Nothing is lost.
  const spare = await copies(a);
  if (spare.length) console.log("NOTE spare copies from two plugins at once:", spare.join(", "));
  check(spare.length <= 1, "at most one spare copy", spare.join(", "));
}

module.exports = {
  "missing-plugin": { on: ["folder", "simple"], covers: "NO-469", run: missingPlugin },
  "browser-storage-full": { on: ["server", "folder", "simple"], covers: "NO-465 NO-481", run: fullStorage },
  "two-keys-in-a-folder": { on: ["folder"], covers: "NO-464 NO-482", run: twoKeys },
  "renewed-certificate": { on: ["server"], covers: "NO-472 NO-482", run: renewedCertificate },
  "both-plugins": { on: ["folder"], covers: "NO-482", run: bothPlugins },
};
