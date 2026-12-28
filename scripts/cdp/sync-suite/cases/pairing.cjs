// The pairing: its key, its record, crashes, restores and copies of a profile.
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../lab.cjs");
const { add, all, backup, check, copies, delForGood, device, deviceId, edit, first, folderPlace, get, go, info, invoke, join, keyOf, kill, move, paused, quit, raw, restore, run, sleep, start, textOf, ui, until, world } = L;
const everywhere = ["server", "folder", "simple"];
const record = (s) => path.join(s.data, "sync-pairing.db");
const sent = (at) => JSON.stringify(L.hashes(at));
const inBrowser = (s, key) => s.page.evaluate((key) => JSON.stringify({ ...localStorage }).includes(key), key);

/** NO-454: the computer stops right after pairing, and right after Disconnect. */
async function crashes() {
  const at = await L.newPlace();
  const a = await device("A");
  await add(a, "n", "text");
  await first(a, at);
  const { key } = a;
  for (const ms of [0, 150, 800, 3000]) {
    if (!await ui.connected(a)) check(!await move(a, at, key), `connected again before the crash after ${ms} ms`);
    await sleep(ms);
    await kill(a);
    await start(a);
    check(await ui.connected(a) && await keyOf(a) === key, `a crash ${ms} ms after connecting: still set up, same key`, await ui.text(a));
    await ui.auto(a, false);
    await go(a);
    await ui.disconnect(a);
    await kill(a);
    await start(a);
    check(!await ui.connected(a), `a crash right after Disconnect: not connected (${ms})`);
    if (key) check(!await inBrowser(a, key), `and no key left (${ms})`);
  }
  await move(a, at, key);
  await go(a);
}

/** NO-454, NO-456: the store refuses the new pairing. The key must not vanish with it. */
async function storeFails() {
  const at = await L.newPlace();
  const a = await device("A");
  let on = true, hits = 0;
  await L.intercept(a, "sync_pairing", (body) => (on && body.op === "replace" ? (hits++, { error: "Protected pairing storage unavailable" }) : null));
  const problem = await ui.first(a, at).catch((e) => `stuck: ${e.message.slice(0, 200)}`);
  check(hits > 0, "the store really refused");
  check(!await ui.connected(a) && Boolean(problem), "the page doesn't claim to be connected, and says why", `${problem}: ${await ui.text(a)}`);
  await kill(a);
  await start(a);
  check(!await ui.connected(a), "after a restart: not connected");
  on = false;
  await first(a, at);
  await add(a, "n", "x");
  await go(a);
}

/** NO-456, NO-461: the record can't be read (a reset Windows password, a copied AppData), or is locked. */
async function unreadable() {
  const { at, a, b } = await world(2);
  const { key } = a, note = await add(a, "n", "text");
  await go(a, b);
  // Locked by another program: nothing may be thrown away.
  await quit(a);
  const db = new DatabaseSync(record(a));
  db.exec("BEGIN EXCLUSIVE");
  await start(a);
  await ui.open(a);
  await sleep(1500);
  const locked = await ui.problem(a);
  info("locked record:", locked, (await ui.text(a)).slice(0, 220));
  check(!await ui.connected(a) || Boolean(locked), "a locked record is not taken for a fresh start");
  db.exec("COMMIT");
  db.close();
  await L.restart(a);
  check(await ui.connected(a) && await keyOf(a) === key, "once it is free, everything is as before", await ui.text(a));
  await ui.auto(a, false);
  // Damaged for good.
  await quit(a);
  const broken = new DatabaseSync(record(a));
  for (const r of broken.prepare("SELECT scope, value FROM pairing").all()) { const v = Buffer.from(r.value); for (let i = v.length - 40; i < v.length; i++) v[i] ^= 0x5a; broken.prepare("UPDATE pairing SET value=? WHERE scope=?").run(v, r.scope); }
  broken.close();
  await start(a);
  const said = await ui.problem(a);
  info("damaged record:", said, (await ui.text(a)).slice(0, 260));
  check(Boolean(said), "a damaged record is named", await ui.text(a));
  const buttons = await a.page.locator(".spage:not([data-dialog]) [data-act]").evaluateAll((l) => l.map((x) => x.dataset.act));
  check(buttons.length > 0, "and there is something to do", buttons.join(", "));
  check(await ui.startOver(a), "after Start over the page is at its first step", await ui.text(a));
  check(!await move(a, at, key), "it can be set up again", await ui.text(a));
  await go(a, b, a);
  check(Boolean(await get(a, note)), "the note is still there");
}

/** NO-513: Windows' credential store answers late, is locked, and then has lost this window's own entry. */
async function signInLost() {
  const { at, a, b } = await world(2);
  const { key } = a;
  await add(a, "shared", "both have it");
  await go(a, b);
  let id = "", error = null;
  await L.intercept(a, "sync_request", (body) => { id = body.id; return error ? { error } : null; });
  await go(a);
  const unsent = await add(a, "unsent", "written while the sign-in was missing");
  for (const [answer, code, connect] of [["Couldn't access platform secure storage: Windows ERROR_NO_SUCH_LOGON_SESSION", "sign-in-locked", 0], ["Platform secure storage failure: Windows error code 8", "sign-in-full", 0], ["No matching entry found in secure storage", "sign-in-missing", 1]]) {
    error = answer;
    const r = await run(a);
    check(r.problem === code && !/Something went wrong/.test(r.text), `${code}: named`, `${r.problem}: ${r.text}`);
    check(/Your notes are on this device/.test(r.text), `${code}: says the notes are safe`);
    check(await a.page.locator(".spage [data-problem] [data-act=connectAgain]").count() === connect, `${code}: ${connect ? "offers" : "doesn't offer"} to connect again`);
  }
  if (process.env.SUITE_SHOTS) await a.page.screenshot({ mask: [a.page.locator("[data-secret], [data-field]")], path: path.join(process.env.SUITE_SHOTS, "sign-in-missing.png") });
  const paired = id;
  error = null; // it only answered late
  await ui.act(a.page, "retry");
  await until("Try again goes on", async () => !await ui.problem(a) && await ui.connected(a));
  await go(a, b);
  check(id === paired && Boolean(await get(b, unsent)), "with the same pairing, and the note arrives");
  // Now it is really gone: this window removes its own entry.
  await raw(a.page, "sync_unpair", { id: paired });
  const later = await add(a, "later", "written after the entry went");
  check((await run(a)).problem === "sign-in-missing", "the lost entry is named", await ui.text(a));
  await ui.act(a.page, "retry");
  await sleep(1500);
  check(await ui.problem(a) === "sign-in-missing" && await keyOf(a) === key, "Try again clears nothing", await ui.text(a));
  const before = (await all(a)).length, link = await ui.invite(b);
  await ui.tab(a, "place");
  await ui.act(a.page, "connectAgain");
  await ui.setup(a, { role: "other", place: "server", link, again: true });
  await ui.auto(a, false);
  check(!await ui.problem(a) && await ui.connected(a), "Connect again works", await ui.text(a));
  await go(a, b, a);
  check(id !== paired && await keyOf(a) === key, "a new pairing with the same encryption key");
  check(Boolean(await get(b, later)), "what was written meanwhile arrives");
  for (const s of [a, b]) check((await all(s)).length === before && !(await copies(s)).length, `${s.label}: no note lost or doubled`, String((await all(s)).length));
}

/** NO-456, NO-486: Disconnect removes the key, keeps the notes, and the saved key opens the place again. */
async function disconnects() {
  const { at, a, b } = await world(2);
  const { key } = a, last = await add(a, "last", "typed just before Disconnect");
  await ui.tab(a, "me");
  await ui.act(a.page, "openDisconnect");
  await a.page.keyboard.press("Escape");
  await sleep(400);
  check(await ui.connected(a), "Escape keeps the connection");
  await ui.disconnect(a);
  if (key) check(!await inBrowser(a, key), "the key is gone from this device");
  await go(b);
  check(await textOf(b, last) === "typed just before Disconnect", "what was typed just before was sent");
  await edit(b, last, "B went on");
  await go(b);
  check(!await move(a, at, key), "the saved key opens the place again", await ui.text(a));
  await go(a, b, a);
  check(await textOf(a, last) === "B went on", "and brings what changed");
}

/** NO-458, NO-459, NO-483: backups from before Sync, older, newest, and another device's. */
async function restores() {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A"), device("B")]);
  const keep = await add(a, "keep", "older text"), gone = await add(a, "gone", "x"), before = await backup(a);
  await first(a, at);
  await join(b, at, a);
  const early = await backup(a);
  await edit(a, keep, "newer text");
  await delForGood(a, gone);
  await go(a);
  const late = await backup(a);
  await go(b);
  const fromB = await add(b, "from B", "B text");
  await go(b);
  const theirs = path.join(path.dirname(late), "notible-backup-from-b.db");
  fs.copyFileSync(await backup(b), theirs);
  const was = sent(at), ids = new Set([await deviceId(a), await deviceId(b)]);
  for (const [name, file] of [["the newest", late], ["an older one", early], ["one from before Sync", before], ["another device's", theirs], ["the older one again", early]]) {
    await restore(a, file);
    if (file === before || file === theirs) await L.install(a);
    check(await paused(a), `${name} restored: Sync pauses`, `${await ui.problem(a)}: ${await ui.text(a)}`);
    ids.add(await deviceId(a));
  }
  check(ids.size === 7, "every restore gives a new device id", String(ids.size));
  check(sent(at) === was, "and nothing is sent");
  await ui.connectAsNew(a);
  check(!await move(a, at, a.key), "connected again as a new device", await ui.text(a));
  await go(a, b, a, b);
  for (const s of [a, b]) check(await textOf(s, keep) === "newer text" && !await get(s, gone) && Boolean(await get(s, fromB)), `${s.label}: the newer text, no deleted note, B's note`, String(await textOf(s, keep)));
}

/** NO-459, NO-464: a restore, then the wrong place first, then the right one. */
async function wrongPlaceFirst() {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A"), device("B")]);
  const keep = await add(a, "keep", "older text"), other = await add(a, "edited", "start"), early = await backup(a);
  await first(a, at);
  await join(b, at, a);
  await go(a, b);
  await edit(a, keep, "newer text");
  await edit(b, other, "B's newer text");
  await go(a, b, a, b);
  await restore(a, early);
  await L.install(a);
  await ui.connectAsNew(a);
  await move(a, folderPlace("wrong"), a.key);
  await run(a);
  await edit(a, other, "A's edit after the restore");
  await move(a, at, a.key);
  await go(a, b, a, b);
  for (const s of [a, b]) { const texts = (await all(s)).map(L.text); check(["newer text", "B's newer text", "A's edit after the restore"].every((t) => texts.includes(t)), `${s.label}: every newer text survives`, texts.join(" | ")); }
}

const ballast = async (s) => { // so that a restore takes a while
  await quit(s);
  const db = new DatabaseSync(s.db), row = (db.exec("CREATE TABLE ballast(x)"), db.prepare("INSERT INTO ballast VALUES(zeroblob(1000000))"));
  db.exec("BEGIN");
  for (let i = 0; i < 120; i++) row.run();
  db.exec("COMMIT");
  db.close();
  await start(s);
};

/** NO-459, NO-483: a sync runs while a backup is being restored. */
async function restoreDuringSync() {
  const { at, a, b } = await world(2);
  const keep = await add(a, "keep", "older text");
  await go(a, b);
  await ballast(a);
  const early = await backup(a);
  for (const ms of [-5, 10, 60]) {
    await edit(a, keep, `newer text ${ms}`);
    await go(a, b);
    await ui.open(a);
    const was = sent(at);
    await a.page.evaluate(async ([file, ms]) => {
      const press = () => document.querySelector(".spage [data-act=syncNow]").click(), wait = (n) => new Promise((r) => setTimeout(r, n));
      if (ms < 0) { press(); await wait(-ms); } else setTimeout(press, ms);
      await window.__TAURI_INTERNALS__.invoke("restore_database", { backupPath: file });
    }, [early, ms]).catch((e) => info("the page went away:", e.message.slice(0, 80)));
    await L.reload(a);
    await sleep(1500);
    check(sent(at) === was, `a sync ${ms < 0 ? "before" : "during"} the restore (${ms} ms) never sends the older notes`);
    check(await paused(a), "and Sync is paused");
    await ui.connectAsNew(a);
    await move(a, at, a.key);
    await go(a, b, a);
    check(await textOf(a, keep) === `newer text ${ms}`, "the newer text comes back");
  }
}

/** NO-483, NO-494, NO-498: the computer stops during a restore, or exactly between its two renames. */
async function crashDuringRestore() {
  const { at, a, b } = await world(2);
  const keep = await add(a, "keep", "older text");
  await go(a, b);
  await ballast(a);
  const early = await backup(a);
  await edit(a, keep, "newer text");
  await go(a, b);
  const was = sent(at);
  for (const ms of [5, 90, 220, 400, 900]) {
    raw(a.page, "restore_database", { backupPath: early }).catch(() => {});
    await sleep(ms);
    await kill(a);
    await start(a);
    const older = await textOf(a, keep) === "older text", stopped = await paused(a);
    check(await get(a, keep) && (!older || stopped), `a crash ${ms} ms into the restore: a whole workspace, and never older notes without the pause`, `older ${older}, paused ${stopped}`);
    if (!stopped) await ui.auto(a, false);
  }
  check(sent(at) === was, "nothing older was sent");
  await quit(a);
  const id = "7e1c2f0a-0000-4000-8000-000000000001";
  fs.copyFileSync(a.db, path.join(a.data, `.notible.db.restore-${id}.staging`));
  fs.renameSync(a.db, path.join(a.data, `.notible.db.restore-${id}.previous`));
  await start(a);
  await a.page.locator("#core-restore-notice-title").waitFor({ timeout: 10000 }).catch(() => {});
  check(await a.page.locator("#core-restore-notice-title").count() === 1, "a stop between the two renames: the app says so");
  check(Boolean(await get(a, keep)), "a stop between the two renames: the notes are there");
  check(!fs.readdirSync(a.data).some((f) => /restore-.*\.staging$/.test(f)), "and nothing is left behind", fs.readdirSync(a.data).join(", "));
  if (await paused(a)) { await ui.connectAsNew(a); await move(a, at, a.key); }
  await go(a, b, a);
  check(await textOf(a, keep) === "newer text" && await textOf(b, keep) === "newer text", "both have the newer text");
}

/** NO-473, NO-502: a copy of A's disk is given its own id by a restore; the real A has moved away. */
async function clonedDisk() {
  const { at, a, b } = await world(2);
  const note = await add(a, "n", "one"), copy = path.join(L.temp, "clone"), file = await backup(a), second = folderPlace("two");
  await go(a, b);
  await quit(a);
  fs.cpSync(a.root, copy, { recursive: true });
  await start(a);
  await move(a, second);
  await edit(a, note, "A in the new place");
  await run(a);
  check((await run(b)).problem === "moved", "B is told that A moved");
  // The clone starts where A was: same path, same mark.
  await quit(a);
  const real = path.join(L.temp, "real");
  fs.cpSync(a.root, real, { recursive: true });
  const swap = (from) => { for (const d of ["data", "webview"]) { fs.rmSync(path.join(a.root, d), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); fs.cpSync(path.join(from, d), path.join(a.root, d), { recursive: true }); } };
  swap(copy);
  await start(a);
  await restore(a, file);
  await ui.connectAsNew(a);
  await move(a, at, a.key);
  check((await run(a)).problem === "moved", "the clone is told that A moved", await ui.text(a));
  check((await run(b)).problem === "moved", "and it did not take back A's notice: B is still told", await ui.text(b));
  await quit(a);
  swap(real);
  await start(a);
  await move(b, second);
  await go(b, a, b);
  check(await textOf(b, note) === "A in the new place", "B follows the real A");
}

/** NO-460, NO-466: the switches on the page, clicked in the middle, both ways. */
async function mouse() {
  const { a } = await world(1);
  await ui.tab(a, "me");
  for (const id of ["spage-auto", "spage-notices", "spage-auto", "spage-notices"]) {
    const box = a.page.locator(`#${id}`), was = await box.isChecked();
    await box.scrollIntoViewIfNeeded();
    const at = await box.boundingBox();
    await a.page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await sleep(400);
    check(await box.isChecked() !== was, `a click on ${id} (${was ? "on" : "off"}) changes it`);
  }
}

module.exports = {
  "crash-after-pairing": { on: everywhere, covers: "NO-454", run: crashes },
  "pairing-store-refuses": { on: everywhere, covers: "NO-454 NO-456", run: storeFails },
  "pairing-unreadable": { on: everywhere, covers: "NO-456 NO-461", run: unreadable },
  "sign-in-lost": { on: ["server"], covers: "NO-513", run: signInLost },
  disconnect: { on: everywhere, covers: "NO-456 NO-486", run: disconnects },
  restores: { on: everywhere, covers: "NO-458 NO-459 NO-483", run: restores },
  "restore-wrong-place-first": { on: everywhere, covers: "NO-459 NO-464", run: wrongPlaceFirst },
  "restore-during-sync": { on: everywhere, covers: "NO-459 NO-483", run: restoreDuringSync },
  "crash-during-restore": { on: everywhere, covers: "NO-483 NO-494 NO-498", run: crashDuringRestore },
  "cloned-disk": { on: ["folder", "simple"], covers: "NO-473 NO-502", run: clonedDisk },
  "switches-by-mouse": { on: ["server", "simple"], covers: "NO-460", run: mouse },
};
