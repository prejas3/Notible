// Old and new side by side, and the update from one to the other. "Old" is the
// last released app with the last released plugins.
const fs = require("node:fs"), path = require("node:path");
const L = require("../lab.cjs");
const { add, all, check, copies, del, device, deviceId, doc, edit, get, go, info, install, invoke, join, keyOf, kill, make, missingPictures, paused, picture, quit, released, restore, run, same, sleep, start, text, textOf, trash, ui, withPicture } = L;
const everywhere = ["server", "folder", "simple"];
const APP = L.APP, OLD = L.RELEASED_APP;
const mixed = (label, exe, dir) => device(label, { exe, dir, before: (s) => L.raw(s.page, "set_media_sharing", { allowed: true }) });

/** NO-447: B edited something and never sent it; A deletes or trashes it. */
async function unsentEdit(oldA, oldB) {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([["A", oldA], ["B", oldB]].map(([l, old]) => device(l, old ? { exe: OLD, dir: released() } : {})));
  await L.first(a, at);
  await join(b, at, a);
  await go(b, a, b);
  const ids = {};
  for (const type of ["note", "task", "issue", "project"]) for (const how of ["deleted", "trashed"]) ids[`${type} ${how}`] = (await make(a, type, `${type} ${how}`, doc("shared text"))).id;
  await go(a, b, a);
  for (const [name, id] of Object.entries(ids)) await edit(b, id, `unsent edit, ${name}`);
  await sleep(30);
  for (const [name, id] of Object.entries(ids)) { await trash(a, id); if (/deleted/.test(name)) await del(a, id); }
  await go(a, b, a, b);
  for (const s of [a, b]) {
    const list = await all(s);
    for (const name of Object.keys(ids)) {
      const kept = list.filter((o) => text(o) === `unsent edit, ${name}`);
      check(/deleted/.test(name) ? kept.length === 1 && !kept[0].trashed_at : kept.length >= 1, `${s.label}: the unsent edit of "${name}" is ${/deleted/.test(name) ? "one live copy" : "kept"}`, `${kept.length} found`);
    }
  }
}

/** NO-443, NO-457, NO-465: every combination in one place, with every kind of content. */
async function together() {
  const at = await L.newPlace();
  const list = await Promise.all([mixed("A", APP), mixed("B", OLD, released()), mixed("C", APP, released()), mixed("D", OLD)]);
  const [a, b, c, d] = list, round = async (n = 1) => { for (let i = 0; i < n; i++) await go(...list); };
  await L.first(b, at); // the released one was there first
  for (const s of [a, c, d]) await join(s, at, b);
  await round(2);
  const made = {}, pictures = [];
  for (const s of list) {
    const p = await make(s, "project", `project ${s.label}`), t = await make(s, "task", `task ${s.label}`, doc("todo"), JSON.stringify({ status: "todo", priority: "high" }), p.id);
    const name = await picture(s);
    pictures.push(name);
    await withPicture(s, `picture ${s.label}`, name);
    made[s.label] = { p: p.id, t: t.id, n: await add(s, `note ${s.label}`, `by ${s.label}`), gone: await add(s, `gone ${s.label}`, "to be deleted") };
  }
  await round(2);
  for (const s of list) {
    const now = new Map((await all(s)).map((o) => [o.id, o]));
    check(Object.values(made).every((m) => now.has(m.p) && now.get(m.t)?.parent_id === m.p && now.has(m.n)), `${s.label} has everyone's projects, tasks and notes`);
    check(!(await missingPictures(s, pictures)).length, `${s.label} has everyone's pictures`);
  }
  // Each changes what the next one made, and deletes what the one after made.
  for (const [i, s] of list.entries()) {
    await edit(s, made[list[(i + 1) % 4].label].n, `changed on ${s.label}`);
    const { gone } = made[list[(i + 2) % 4].label];
    await trash(s, gone);
    await del(s, gone);
    await sleep(5);
  }
  await round(2);
  for (const [i, s] of list.entries()) {
    check(await textOf(s, made[list[(i + 2) % 4].label].n) === `changed on ${list[(i + 1) % 4].label}`, `${s.label} has the others' changes`);
    check((await Promise.all(Object.values(made).map((m) => get(s, m.gone)))).every((o) => !o), `${s.label}: what was deleted is gone`);
  }
  check(!(await copies(a)).length, "no needless copies", (await copies(a)).join(", "));
}

/** NO-508, NO-510: C, on the released plugin, has B's edits and passes on A's deletion of them; B knows nothing of what A had. */
async function relayedDeletion(aUnread) {
  const at = await L.newPlace(), types = ["note", "task", "issue", "project"], now = Date.now() - 60000;
  const a = await device("A"), b = await device("B"), c = await device("C", { dir: released() });
  await L.first(a, at);
  await join(b, at, a);
  await join(c, at, a);
  await go(a, b, c, a, b);
  await L.seed([a, b, c], types.map((type) => L.row(`relayed ${type}`, "shared", now, now, type)));
  await go(b, c, b);
  const ids = Object.fromEntries(types.map((type) => [type, L.idOf(`relayed ${type}`)])), word = (type) => `sent edit of a ${type}`;
  for (const type of types) await edit(b, ids[type], word(type));
  await go(b, c, b);
  for (const type of types) check(await textOf(c, ids[type]) === word(type), `C has the edited ${type}`);
  for (const type of types) await L.delForGood(a, ids[type]);
  let sent = "", missed = 0;
  if (at.kind === "server") await L.intercept(a, "sync_request", ({ method, path: name }) => { if (method === "PUT" && /^blobs\/device-/.test(name)) sent = name; return null; });
  await go(a, c);
  for (const type of types) check(!await get(c, ids[type]), `C took the deletion of the ${type}`);
  let back = () => {};
  if (aUnread && at.kind === "server") { // the server can't give B this one file
    let off = true;
    await L.intercept(b, "sync_request", ({ method, path: name }) => (off && method === "GET" && name === sent ? (missed++, { error: "Notible server is unreachable" }) : null));
    back = () => { off = false; };
  } else if (aUnread) { // the folder on B hasn't got A's file yet
    const names = fs.readdirSync(at.box).filter((name) => /^device-/.test(name)), own = await deviceId(a), name = names.find((file) => file.includes(own));
    if (!check(Boolean(name), "A's file is in the folder", names.join(", "))) return;
    const here = path.join(at.box, name), aside = `${at.dir}-${name}`;
    fs.renameSync(here, aside);
    back = () => fs.renameSync(aside, here);
  }
  try { await (aUnread ? run : go)(b); } finally { back(); }
  if (aUnread && at.kind === "server") check(missed > 0, "B really missed A's file", sent);
  await go(a, c, b, a, c);
  for (const s of [a, b, c]) {
    const texts = (await all(s)).map(L.text);
    for (const type of types) { const n = texts.filter((t) => t === word(type)).length; check(n === 1, `${s.label}: one copy of the ${type} edit A never saw`, String(n)); }
  }
}

/** NO-454, NO-457, NO-458: update with an unsent edit, killed while the pairing moves to its new store. */
async function update(appFirst) {
  const at = await L.newPlace();
  const [a, b] = await Promise.all(["A", "B"].map((l) => device(l, { exe: OLD, dir: released() })));
  await L.first(a, at);
  await join(b, at, a);
  const one = await add(a, "one", "from the released version");
  await go(a, b, a);
  const key = await keyOf(a), unsent = await add(a, "unsent", "written before the update");
  const fine = async (when) => {
    check(!await paused(a) && await ui.connected(a), `${when}: still set up, not paused`, await ui.text(a));
    if (key) check(await keyOf(a) === key, `${when}: the same key`);
  };
  await quit(a);
  if (appFirst) { await start(a, APP); await fine("new app, released plugin"); await install(a); }
  else { await start(a, OLD); await install(a); await fine("new plugin, released app"); await quit(a); await start(a, APP); }
  for (const ms of [0, 80, 300]) { a.page.reload().catch(() => {}); await sleep(ms); await kill(a); await start(a); }
  await fine("new app and plugin, after three crashes in the move");
  await L.restart(a);
  await fine("an ordinary start");
  await go(a, b);
  check(await textOf(b, unsent) === "written before the update" && Boolean(await get(b, one)), "the released B gets what A had not sent");
  const back = await add(b, "back", "from B");
  await go(b, a, b);
  check(Boolean(await get(a, back)), "A gets the released B's note");
  // then B, the other way round
  await quit(b);
  if (appFirst) { await start(b, OLD); await install(b); await quit(b); await start(b, APP); } else { await start(b, APP); await install(b); }
  await edit(b, one, "edited after both updated");
  await go(b, a, b);
  check(await textOf(a, one) === "edited after both updated", "both updated: they go on");
}

/** NO-483, NO-495: the new app, the plugin not updated yet, an older backup restored. */
async function oldPluginRestore() {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A", { dir: released() }), device("B")]);
  const keep = await add(a, "keep", "older text"), early = await L.backup(a);
  await L.first(a, at);
  await join(b, at, a);
  await edit(a, keep, "newer text");
  await go(a);
  const was = JSON.stringify(L.hashes(at));
  await restore(a, early);
  await ui.open(a).catch(() => info("the released plugin does not start"));
  if (await ui.connected(a).catch(() => false)) await run(a).catch(() => {});
  check(JSON.stringify(L.hashes(at)) === was, "the released plugin sends nothing after a restore");
  await go(b);
  check(await textOf(b, keep) === "newer text", "B gets the newer text", String(await textOf(b, keep)));
  await install(a);
  check(await paused(a), "after the plugin's update Sync says that it paused", `${await ui.problem(a)}: ${await ui.text(a)}`);
  L.options.stopped.A = "restored";
}

const oldWhy = "the released 0.5.2 / 0.5.16 keeps unsent edits of deleted notes only; a task's, issue's or project's is dropped on that device before it is ever sent. Updating the plugin there is the only cure (NO-466)";
const dropped = ["task deleted", "issue deleted", "project deleted"];
const oldLimit = {
  known: { why: oldWhy, fails: ["A", "B"].flatMap((label) => dropped.map((name) => `${label}: the unsent edit of "${name}" is one live copy`)) },
  allow: { why: oldWhy, lost: dropped.map((name) => ({ title: name, kind: "content", text: `unsent edit, ${name}` })) },
};
module.exports = {
  "unsent-edit-new-new": { on: everywhere, covers: "NO-447", run: () => unsentEdit(false, false) },
  "unsent-edit-old-new": { on: everywhere, covers: "NO-447", run: () => unsentEdit(true, false) },
  "unsent-edit-new-old": { on: everywhere, covers: "NO-447", ...oldLimit, run: () => unsentEdit(false, true) },
  "relayed-deletion": { on: everywhere, covers: "NO-508 NO-510", run: () => relayedDeletion(false) },
  "relayed-deletion-file-late": { on: everywhere, covers: "NO-508 NO-510", run: () => relayedDeletion(true) },
  "all-versions-together": { on: everywhere, covers: "NO-443 NO-457 NO-465 NO-503", run: together },
  "update-app-first": { on: everywhere, covers: "NO-454 NO-457 NO-458", run: () => update(true) },
  "update-plugin-first": { on: everywhere, covers: "NO-454 NO-457 NO-458", run: () => update(false) },
  "released-plugin-after-restore": { on: everywhere, covers: "NO-483 NO-495", run: oldPluginRestore },
};
