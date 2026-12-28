// Everyday sync, and what a bad day does to it.
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../lab.cjs");
const { add, all, check, copies, del, delForGood, device, doc, edit, get, go, info, invoke, join, make, missingPictures, norm, picture, run, same, sleep, text, textOf, trash, ui, until, withPicture, world } = L;
const everywhere = ["server", "folder", "simple"];

/** NO-443, NO-444: edits, clashes and deletions both ways, over several rounds. */
async function ordinary() {
  const { a, b } = await world(2);
  for (const [w, d] of [[a, b], [b, a]]) {
    const x = await add(w, `made on ${w.label}`, `by ${w.label}`);
    await go(w, d);
    await edit(d, x, `edited on ${d.label}`);
    await go(d, w);
    check(text(await get(w, x)) === `edited on ${d.label}`, `${d.label}'s edit reaches ${w.label}`);
    await trash(d, x);
    await go(d, w);
    check(Boolean((await get(w, x))?.trashed_at), `trashed on ${d.label}: in ${w.label}'s Trash`);
    await del(d, x);
    await go(d, w, d);
    check(!await get(w, x) && !(await copies(w)).length, `deleted on ${d.label}: gone on ${w.label}, no copy`, (await copies(w)).join(", "));
  }
  const clash = await add(a, "clash", "start");
  await go(a, b, a);
  await edit(a, clash, "A's version");
  await sleep(20);
  await edit(b, clash, "B's version");
  await go(a, b, a, b);
  for (const s of [a, b]) { const texts = (await all(s)).map(text); check(texts.includes("A's version") && texts.includes("B's version"), `${s.label}: a clash keeps both texts`, texts.join(" | ")); }
  check((await copies(a)).length === 1, "and makes one copy", (await copies(a)).join(", "));
  const back = await add(a, "deleted and unsent", "sent");
  await go(a, b, a);
  await edit(b, back, "B never sent this edit");
  await sleep(20);
  await delForGood(a, back);
  await go(a, b, a, b);
  check((await copies(a)).filter((c) => c.includes("never sent")).length === 1, "an unsent edit against a deletion is one copy", (await copies(a)).join(", "));
}

/** NO-466, NO-508: A deletes what B edited and sent, before or after it has pulled that edit. */
async function sentEdit() {
  const { a, b } = await world(2);
  const types = ["note", "task", "issue", "project"], ways = ["directly", "from the Trash"];
  const makeAll = async () => {
    const ids = {};
    for (const type of types) for (const way of ways) for (const seen of ["not seen", "seen"]) ids[`${type}, deleted ${way}, ${seen}`] = (await make(a, type, `${type} ${way} ${seen}`, doc("shared"))).id;
    return ids;
  };
  for (const aFirst of [true, false]) {
    const ids = Object.entries(await makeAll()), unseen = ids.filter(([name]) => /not seen/.test(name)), seen = ids.filter(([name]) => !/not seen/.test(name));
    const word = (name) => `sent edit: ${name}, A ${aFirst ? "first" : "last"}`;
    await go(a, b, a, b);
    for (const [name, id] of seen) await edit(b, id, word(name));
    await go(b, a);
    for (const [name, id] of ids) if (/from the Trash/.test(name)) await trash(a, id);
    if (aFirst) await go(a);
    for (const [name, id] of unseen) await edit(b, id, word(name));
    if (!aFirst) await go(b);
    await sleep(20);
    for (const [name, id] of ids) { if (!/from the Trash/.test(name)) await trash(a, id); await del(a, id); }
    await go(...(aFirst ? [b, a, b, a] : [a, b, a, b]));
    for (const s of [a, b]) {
      const texts = (await all(s)).map(text), count = (name) => texts.filter((t) => t === word(name)).length;
      for (const [name] of unseen) check(count(name) === 1, `${s.label}: one copy of the edit A never saw (${word(name)})`, String(count(name)));
      check(seen.every(([name]) => !count(name)), `${s.label}: no copies of what A had and deleted`, seen.filter(([name]) => count(name)).map(([name]) => name).join("; "));
    }
  }
}

/** Months away with unsent edits; an old laptop's file that stays for ever. */
async function away() {
  const { at, a, b, c: o } = await world(3, { before: async (s) => { s.ids = await L.many(s, 8); } });
  const { ids } = a;
  for (let i = 0; i < 3; i++) { await edit(a, ids[0], `A${i}`); await go(a, b); await edit(b, ids[1], `B${i}`); await go(b, a); }
  await delForGood(a, ids[2]);
  await delForGood(a, ids[3]);
  await go(a, b);
  const n = await device("N");
  await join(n, at, a);
  await go(n);
  check(await norm(n) === await norm(a), "a new device gets exactly what A has, though an old one's file is still there");
  await edit(o, ids[2], "edited what was deleted");
  await edit(o, ids[1], "edited what B edited");
  const own = await add(o, "written away", "o");
  await go(o, a, b, n, o, a, b, n);
  await same("after the long absence", a, b, o, n);
  const list = await all(a), texts = list.map(text);
  check(list.some((x) => x.id === own) && ["edited what was deleted", "edited what B edited", "B2", "A2"].every((t) => texts.includes(t)), "every edit survives", texts.join(" | "));
  check(!list.some((x) => x.id === ids[3]), "the note nobody else edited stays deleted");
}

/** NO-465: both write all the time while the network drops, cuts and refuses. */
async function storm() {
  await L.serverPlace();
  let bad = false;
  const net = await require("../proxy.cjs")(L, () => {
    if (!bad) return null;
    const r = Math.random(), delay = Math.random() * 700;
    return r < 0.12 ? { kind: "drop", delay } : r < 0.24 ? { kind: "refused", status: 503, delay } : r < 0.36 ? { kind: "lost", delay } : r < 0.44 ? { kind: "cut", delay } : { kind: "ok", delay };
  });
  const { a, b } = await world(2, { at: await L.serverPlace(net.origin) });
  const shared = await add(a, "shared", "start");
  await go(a, b);
  const wanted = [], end = Date.now() + 35000;
  const write = async (s) => {
    for (let i = 0; Date.now() < end; i++) {
      const name = `${s.label}-${i}`, id = await add(s, name, `first ${name}`);
      await sleep(400);
      await edit(s, id, `final ${name}`);
      wanted.push([name, id]);
      if (i % 4 === 0) await edit(s, shared, `shared by ${name}`);
      await sleep(900);
    }
  };
  const push = async (s) => { let failed = 0, runs = 0; while (Date.now() < end) { const r = await ui.sync(s).catch(() => ({ state: "timeout" })); runs++; if (r.state !== "ok") failed++; await sleep(400); } return `${s.label}: ${runs} syncs, ${failed} with an error`; };
  bad = true;
  info(...await Promise.all([push(a), push(b), write(a), write(b)]), JSON.stringify(net.stats));
  bad = false;
  for (let i = 0; i < 3; i++) for (const s of [a, b]) await run(s);
  check((net.stats.drop ?? 0) + (net.stats.lost ?? 0) + (net.stats.cut ?? 0) > 2, "the network really was bad", JSON.stringify(net.stats));
  for (const s of [a, b]) { const now = new Map((await all(s)).map((o) => [o.id, text(o)])); const wrong = wanted.filter(([name, id]) => now.get(id) !== `final ${name}`); check(!wrong.length, `${s.label}: all ${wanted.length} notes have their last text`, wrong.slice(0, 5).join(" ")); }
  const c = await copies(a);
  check(c.every((x) => x.startsWith("shared")), "no copies of notes only one device edited", c.join(", "));
}

/** Automatic sync, nobody presses the button. */
async function automatic() {
  const { a, b } = await world(2, { make: (l) => device(l, { auto: true }) });
  for (const s of [a, b]) await ui.auto(s, true);
  for (const [from, to] of [[a, b], [b, a]]) {
    const id = await add(from, `by itself from ${from.label}`, "auto"), t = Date.now();
    if (await until(`${from.label}'s note reaches ${to.label} by itself`, async () => await textOf(to, id) === "auto", 90000)) info(`${from.label} to ${to.label}: ${Math.round((Date.now() - t) / 1000)} s`);
  }
  for (const s of [a, b]) check(await ui.state(s) !== "error", `${s.label} is fine`, await ui.text(s));
}

/** NO-453: this device's own upload is damaged. */
async function damagedOwn() {
  const { at, a, b } = await world(2);
  const sent = await add(b, "sent", "by B, sent"), unsent = await add(b, "unsent", "will be edited");
  await go(b, a);
  const own = at.files().find((f) => path.basename(f).includes(b.device));
  check(Boolean(own), "B's file is found");
  await edit(b, unsent, "B never sent this");
  await sleep(20);
  await delForGood(a, sent);
  await delForGood(a, unsent);
  await go(a);
  fs.writeFileSync(own, "damaged");
  const r = await run(b);
  check(r.state === "ok" && at.files().every((f) => fs.readFileSync(f, "utf8") !== "damaged"), "the damaged file is replaced at the first sync", r.text);
  const later = await add(b, "later", "written afterwards");
  await go(b, a, b);
  check(Boolean(await get(a, later)), "a later note reaches A");
  for (const s of [a, b]) check((await copies(s)).filter((c) => c.includes("never sent")).length === 1, `${s.label}: the unsent edit is one copy`, (await copies(s)).join(", "));
}

/** NO-453: Core keeps refusing A's changes on B; B's own work still goes out. */
async function applyFails() {
  const { a, b } = await world(2);
  let on = false, hits = 0;
  await L.intercept(b, "sync_apply", (body) => {
    if (!on || !body.request.tombstones.length) return null;
    hits++;
    body.request.tombstones = [{}];
    return { body };
  });
  const held = await add(b, "held", "sent"), plain = await add(b, "plain", "plain sent");
  await go(b, a, b);
  await edit(b, held, "never sent");
  await sleep(20);
  await delForGood(a, held);
  await delForGood(a, plain);
  await go(a);
  on = true;
  for (let i = 0; i < 3; i++) {
    const id = await add(b, `new ${i}`, "new");
    const r = await ui.sync(b);
    await ui.sync(a);
    check(r.state === "error" && r.text.length > 20, `sync ${i + 1}: the failure is shown`, `${r.state}: ${r.text}`);
    check(Boolean(await get(a, id)), `sync ${i + 1}: B's new note still reaches A`);
    if (i === 1) await L.reload(b);
  }
  check(hits >= 3, "the failure really happened", String(hits));
  check(await textOf(b, held) === "never sent" && !await get(a, held), "meanwhile the edit is on B and the deleted note is not back on A");
  on = false;
  await go(b, a, b, a);
  check((await copies(a)).filter((c) => c.includes("never sent")).length === 1 && !await get(b, held) && !await get(b, plain), "over: one copy of the edit, the originals gone", (await copies(a)).join(", "));
}

/** NO-470: another reader holds the database while Notible saves. */
async function blockedCommit() {
  const { a, b } = await world(2);
  const id = await add(a, "note", "before");
  await go(a, b);
  const reader = new DatabaseSync(a.db), rows = reader.prepare("SELECT id FROM objects").iterate();
  rows.next(); // an unfinished read
  await edit(a, id, "typed during the read").then(() => info("saved during the read"), (e) => info("refused during the read:", e.message.split("\n")[0]));
  rows.return?.();
  reader.close();
  await sleep(500);
  await edit(a, id, "typed afterwards").catch((e) => check(false, "saving works again once the reader is gone", e.message.split("\n")[0]));
  const made = await make(a, "note", "made afterwards", doc("made afterwards"));
  await L.kill(a);
  await L.start(a);
  check(await textOf(a, id) === "typed afterwards" && Boolean(await get(a, made.id)), "what was saved afterwards is there after a crash", String(await textOf(a, id)));
  await go(a, b);
}

/** NO-471: pictures that are gone, of a refused kind, or good, side by side. */
async function pictures() {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A"), device("B")]);
  for (const s of [a, b]) await L.raw(s.page, "set_media_sharing", { allowed: true });
  const good = await picture(a), svg = await picture(a, "svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"));
  await withPicture(a, "good", good);
  await withPicture(a, "drawing", svg);
  await withPicture(a, "broken", "0f0f0f0f-1111-4111-8111-222222222222.png");
  const plain = await add(a, "plain", "text");
  await L.ui.first(a, at);
  a.key = await L.keyOf(a);
  await run(a);
  await join(b, at, a);
  const mine = await add(b, "from B", "b");
  await run(b);
  const r = await run(a);
  check(Boolean(await get(b, plain)) && Boolean(await get(a, mine)), "notes go both ways beside a missing picture and an SVG");
  check(!(await missingPictures(b, [good])).length, "the good picture arrives");
  check(/broken/.test(r.text), "the missing picture's note is named", r.text);
}

module.exports = {
  ordinary: { on: everywhere, covers: "NO-443 NO-444", run: ordinary },
  "sent-edit-against-deletion": { on: everywhere, covers: "NO-466 NO-508", run: sentEdit },
  "long-absence": { on: everywhere, covers: "NO-465", run: async () => away() },
  "bad-network": { on: ["server"], covers: "NO-465 NO-472", run: storm },
  "automatic-sync": { on: everywhere, covers: "NO-465 NO-503", run: automatic },
  "damaged-own-upload": { on: ["folder", "simple"], covers: "NO-453", run: damagedOwn },
  "changes-refused-here": { on: everywhere, covers: "NO-453", run: applyFails },
  "blocked-save": { on: ["server"], covers: "NO-470", run: blockedCommit },
  "pictures-missing": { on: everywhere, covers: "NO-471", run: pictures },
};
