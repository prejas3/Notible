// The first exchange: both devices already have the notes, and used them apart.
const L = require("../lab.cjs");
const { add, all, check, copies, del, delForGood, device, edit, first, get, go, idOf, info, join, make, norm, row, same, seed, sleep, text, trash, ui } = L;
const HOUR = 3600_000;

/** NO-444, NO-447, NO-451: what A trashed and deleted, B may have edited. `one` joins the place first. */
async function matrix(aFirst) {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A"), device("B")]);
  const old = Date.now() - 9 * HOUR, mid = Date.now() - 5 * HOUR, rows = [];
  // Eight, because which of two equal notes wins depends on a hash.
  for (let i = 0; i < 8; i++) rows.push(row(`trashSame${i}`, `same ${i}`, old, mid));
  for (let i = 0; i < 3; i++) rows.push(row(`trashEditB${i}`, `orig ${i}`, old, mid), row(`trashEditA${i}`, `orig ${i}`, old, mid), row(`delPlain${i}`, `plain ${i}`, old, old));
  for (const type of ["note", "task", "issue", "project"]) rows.push(row(`delEditB ${type}`, `${type} orig`, old, mid, type));
  rows.push(row("bothDeleted", "both", old, mid), row("onlyLive", "live", old, mid), row("taskTrash", "task", old, mid, "task"));
  await seed([a, b], rows);
  for (let i = 0; i < 3; i++) { await edit(b, idOf(`trashEditB${i}`), `B edit ${i}`); await edit(a, idOf(`trashEditA${i}`), `A edit ${i}`); }
  for (const type of ["note", "task", "issue", "project"]) await edit(b, idOf(`delEditB ${type}`), `B never sent this ${type}`);
  await sleep(20);
  for (let i = 0; i < 8; i++) await trash(a, idOf(`trashSame${i}`));
  for (let i = 0; i < 3; i++) { await trash(a, idOf(`trashEditB${i}`)); await trash(a, idOf(`trashEditA${i}`)); await del(a, idOf(`delPlain${i}`)); }
  await trash(a, idOf("taskTrash"));
  for (const type of ["note", "task", "issue", "project"]) await del(a, idOf(`delEditB ${type}`));
  await del(a, idOf("bothDeleted"));
  await del(b, idOf("bothDeleted"));

  const [one, two] = aFirst ? [a, b] : [b, a];
  await first(one, at);
  await join(two, at, one);
  await go(one, two, one, two);
  await same("after joining", a, b);
  for (const s of [a, b]) {
    const list = await all(s), c = await copies(s), g = (k) => list.find((o) => o.id === idOf(k));
    const once = (value) => c.filter((x) => x.endsWith(`:${value}`)).length === 1;
    check([...Array(8).keys()].every((i) => g(`trashSame${i}`)?.trashed_at), `${s.label}: notes trashed on A and unchanged on B stay in the Trash`);
    check([0, 1, 2].every((i) => g(`trashEditB${i}`)?.trashed_at && once(`B edit ${i}`)), `${s.label}: trashed on A, edited on B: B's edit is one live copy`, c.join(", "));
    check([0, 1, 2].every((i) => list.some((o) => text(o) === `A edit ${i}`)), `${s.label}: edited and trashed on A: the edit is kept`, c.join(", "));
    check([0, 1, 2].every((i) => !g(`delPlain${i}`)) && !c.some((x) => x.startsWith("delPlain")), `${s.label}: notes deleted on A and never edited are gone, without a copy`, c.join(", "));
    for (const type of ["note", "task", "issue", "project"]) check(!g(`delEditB ${type}`) && once(`B never sent this ${type}`), `${s.label}: an unsent edit to a ${type} deleted on A is one live copy`, c.join(", "));
    check(!g("bothDeleted") && !c.some((x) => x.startsWith("bothDeleted")), `${s.label}: a note deleted on both stays gone`);
    check(Boolean(g("taskTrash")?.trashed_at), `${s.label}: a task trashed on A is in the Trash`);
  }
}

/** NO-444: leave, let the other work, join again. Twice. */
async function rejoin() {
  const { at, a, b } = await L.world(2);
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await add(a, `rejoin ${i}`, `shared text ${i}`));
  await go(a, b, a, b);
  await ui.disconnect(b);
  for (const id of ids.slice(0, 2)) await delForGood(a, id);
  await trash(a, ids[2]);
  await edit(a, ids[3], "edited while B was away");
  await go(a);
  await join(b, at, a);
  await go(b, a, b, a);
  await same("after joining again", a, b);
  check(Boolean((await get(b, ids[2]))?.trashed_at), "the note trashed meanwhile is in the Trash");
  check(text(await get(b, ids[3])) === "edited while B was away", "the edit made meanwhile arrives");
  const before = (await copies(a)).join();
  info("copies after the first return:", before || "none");
  await ui.disconnect(b);
  await join(b, at, a);
  await go(b, a, b, a);
  check((await copies(a)).join() === before, "a second return without changes makes no copies", (await copies(a)).join(", "));
}

/** NO-451: three devices, one of them away while the others edit and delete. */
async function three() {
  const { a, b, c } = await L.world(3);
  const round = () => go(a, b, c, a, b, c);
  for (const [p, q] of [[a, c], [c, a]]) {
    const x = await add(p, `x ${p.label}`, "before");
    await go(p, q, b, p, q, b);
    const y = await add(b, `y ${p.label}`, "by B");
    await go(b, p, q);
    await edit(p, x, `edited on ${p.label}`);
    await sleep(20);
    await del(p, y);
    await go(p, q);
    await del(q, x);
    await go(q, b);
    check(!await get(b, x) && !await get(b, y) && !(await copies(b)).length, `B comes back after ${p.label} and ${q.label} edited and deleted: no copy`, (await copies(b)).join(", "));
    await round();
    await same(`round of ${p.label}`, a, b, c);
  }
  for (const [p, q] of [[a, b], [b, a]]) for (const edited of [false, true]) {
    const name = `bin ${p.label} ${edited}`, id = await add(p, name, `shared ${name}`);
    await go(p, q, p, q);
    if (edited) await edit(q, id, `never sent ${name}`);
    await sleep(20);
    await trash(q, id);
    await delForGood(p, id);
    await go(p, q, p, q);
    const mine = (await copies(q)).filter((x) => x.startsWith(name));
    check(edited ? mine.length === 1 && mine[0].includes("never sent") : !mine.length, `binned on both, emptied on ${p.label}, ${edited ? "with an unsent edit: one copy" : "unedited: no copy"}`, mine.join(", "));
  }
  await round();
  await same("in the end", a, b, c);
}

/** NO-469: nobody has anything yet, and a second device that already has its own notes. */
async function bothOwn() {
  const at = await L.newPlace();
  const [a, b] = await Promise.all([device("A"), device("B")]);
  const mine = await add(b, "only on B", "B's own");
  await first(a, at);
  await join(b, at, a);
  await go(b, a);
  check(text(await get(a, mine)) === "B's own", "the first device was empty; it gets B's note");
  const p = await make(a, "project", "project"), t = await make(a, "task", "task in it", L.doc("todo"), JSON.stringify({ status: "todo" }), p.id);
  await go(a, b);
  check((await get(b, t.id))?.parent_id === p.id, "a task arrives inside its project");
  const before = await norm(a);
  await go(b, a);
  check(before === await norm(a), "an empty sync changes nothing");
}

const everywhere = ["server", "folder", "simple"];
module.exports = {
  "join-a-first": { on: everywhere, covers: "NO-444 NO-447 NO-451 NO-453", run: () => matrix(true) },
  "join-b-first": { on: everywhere, covers: "NO-444 NO-447 NO-451 NO-453", run: () => matrix(false) },
  "join-again": { on: everywhere, covers: "NO-444", run: rejoin },
  "join-with-own-notes": { on: everywhere, covers: "NO-469", run: bothOwn },
  "three-devices": { on: everywhere, covers: "NO-451", run: three },
};
