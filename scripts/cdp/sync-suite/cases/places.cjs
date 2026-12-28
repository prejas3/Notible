// Moving between places, places that change behind Sync's back, and places
// that refuse.
const { execFileSync } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const L = require("../lab.cjs");
const { add, all, check, copies, delForGood, device, edit, first, folderPlace, get, go, info, join, many, missingPictures, move, norm, paused, run, same, saved, serverPlace, sleep, text, textOf, ui, until, withPicture, world } = L;
const everywhere = ["server", "folder", "simple"];
const moved = async (s) => await ui.problem(s) === "moved";

/** NO-474, NO-482: the place is put back to an older backup. */
async function rollback() {
  const { at, a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 5); } });
  const { ids } = a, old = await saved(at);
  await edit(a, ids[0], "A's newer text");
  await delForGood(a, ids[2]);
  await go(a, b);
  await edit(b, ids[1], "B's newer text");
  const later = await add(b, "later", "written later");
  await go(b, a);
  const want = await norm(a);
  await at.rollback(old);
  await run(a);
  await run(b);
  const c = await device("C");
  await join(c, at, a);
  await go(c, a, b);
  check(await norm(a) === want && await norm(b) === want, "both keep everything after the place went back");
  check(await textOf(c, ids[0]) === "A's newer text" && await textOf(c, ids[1]) === "B's newer text" && Boolean(await get(c, later)) && !await get(c, ids[2]), "a device that joins then gets the newest, and nothing deleted");
}

/** NO-481, NO-482, NO-502: both go elsewhere and come back; one goes alone and returns. */
async function thereAndBack() {
  const { at, a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 4); } });
  const { ids } = a, second = folderPlace("two");
  for (const s of [a, b]) await move(s, second);
  await go(a, b, a, b);
  await edit(a, ids[0], "in the second place");
  await delForGood(a, ids[3]);
  await go(a, b);
  for (const s of [a, b]) await move(s, at);
  await edit(a, ids[1], "after going back");
  for (const s of [a, b, a, b]) await run(s);
  for (const s of [a, b]) check(!await moved(s), `${s.label} isn't told that anyone moved`, await ui.text(s));
  check(await textOf(b, ids[1]) === "after going back" && await textOf(b, ids[0]) === "in the second place" && !await get(b, ids[3]), "both are back with every edit, nothing returned");
  // A alone, to a place nobody left a note in
  const third = folderPlace("three");
  await move(a, third);
  await go(a);
  await run(b);
  check(await moved(b), "B is told that A moved, and pauses", await ui.text(b));
  await edit(b, ids[2], "B while paused");
  await move(b, third);
  await go(b, a, b);
  check(await textOf(a, ids[2]) === "B while paused", "B follows; what it wrote meanwhile arrives");
}

/** NO-482: B stays where it was, A comes back alone. */
async function returnsAlone() {
  const { at, a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 3); } });
  const { ids } = a, second = folderPlace("two");
  await move(a, second);
  await edit(a, ids[0], "written elsewhere");
  await run(a);
  await run(b);
  check(await moved(b), "B pauses", await ui.text(b));
  await edit(b, ids[1], "B while paused");
  // Automatic sync is off, so B looks only when asked (NO-509).
  const again = async () => { await ui.panel(b); await b.page.locator('[data-problem=moved] [data-act="retry"]').click({ timeout: 5000 }); await sleep(2500); return moved(b); };
  check(await again(), "Check again, with A still away: B stays paused", await ui.text(b));
  await move(a, at);
  check(!await again(), "Check again, with A back: B goes on", await ui.text(b));
  for (const s of [a, b, a, b]) await run(s);
  check(await textOf(b, ids[0]) === "written elsewhere" && await textOf(a, ids[1]) === "B while paused", "both go on by themselves, with every edit", await ui.text(b));
}

/** NO-482: from a folder to the own server and back with the saved key. */
async function tryServer() {
  const { at, a, b } = await world(2, { at: folderPlace(), before: async (s) => { s.ids = await many(s, 3); } });
  const { ids, key } = a;
  const own = await serverPlace();
  await edit(a, ids[2], "just before moving");
  await ui.first(a, own);
  await go(a);
  await run(b);
  check(await moved(b), "B is told that A moved to the server", await ui.text(b));
  await join(b, own, a);
  await go(b, a);
  await edit(a, ids[0], "written on the server");
  await go(a, b);
  for (const s of [a, b]) { await ui.disconnect(s); await ui.join(s, at, { workspaceKey: key }); }
  await edit(b, ids[1], "written after going back");
  for (const s of [a, b, a, b]) await run(s);
  for (const s of [a, b]) check(!await moved(s), `${s.label} syncs in the folder again`, await ui.text(s));
  check(await textOf(a, ids[1]) === "written after going back" && await textOf(b, ids[0]) === "written on the server" && await textOf(b, ids[2]) === "just before moving", "every edit is there");
}

/** NO-465: the server is replaced by an empty one with the same certificate. */
async function newServer() {
  const { at, a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 3); } });
  const { ids, key } = a;
  await L.server.offline((data) => { for (const f of fs.readdirSync(data)) if (f !== "tls") fs.rmSync(path.join(data, f), { recursive: true }); });
  at.vault = L.server.vault();
  at.code = () => L.server.cli("device", "pair", at.vault).code;
  await edit(a, ids[0], "A during");
  await edit(b, ids[1], "B during");
  for (const s of [a, b]) {
    const r = await run(s);
    check(r.state === "error" && Boolean(r.problem), `${s.label} says that it can't sync`, r.text);
    await ui.disconnect(s, { anyway: true });
    const problem = await ui.join(s, at, { workspaceKey: key, goFirst: true });
    info(`${s.label} on the new server:`, problem ?? "connected");
  }
  await go(a, b, a);
  check(await textOf(b, ids[0]) === "A during" && await textOf(a, ids[1]) === "B during", "both go on with the new server, nothing lost");
}

/** NO-474: the server's files are away for a while (a NAS that is not mounted). */
async function filesAway() {
  const { a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 3); } });
  const { ids } = a, dir = path.join(L.server.data, "blobs"), aside = path.join(L.temp, "blobs-away");
  fs.renameSync(dir, aside);
  fs.mkdirSync(dir);
  await edit(a, ids[0], "while the files are away");
  await run(a);
  await run(b);
  check((await all(a)).length === 3 && (await all(b)).length === 3, "nothing is deleted on the devices");
  fs.cpSync(dir, aside, { recursive: true });
  fs.rmSync(dir, { recursive: true });
  fs.renameSync(aside, dir);
  for (const s of [a, b, a, b]) await run(s);
  await edit(b, ids[1], "afterwards");
  await go(b, a, b);
  check(await textOf(b, ids[0]) === "while the files are away" && await textOf(a, ids[1]) === "afterwards", "everything goes on when they are back");
}

/** NO-465: no room on the server. */
async function quota() {
  L.server.settings.NOTIBLE_QUOTA_BYTES = "60000";
  const { a, b } = await world(2);
  const big = await add(a, "big", randomBytes(60000).toString("hex"));
  const r = await run(a);
  check(r.state === "error" && r.problem === "full", "a full server is named", `${r.problem}: ${r.text}`);
  delete L.server.settings.NOTIBLE_QUOTA_BYTES;
  await L.server.offline(() => {});
  await go(a, b);
  check(Boolean(await get(b, big)), "with room again the note arrives");
}

/** NO-497, NO-500: the folder can't be written, is held by another program, or is away. */
async function refused() {
  const { at, a, b } = await world(2, { before: async (s) => { s.ids = await many(s, 2); } });
  const { ids } = a, user = process.env.USERNAME, acl = (...x) => execFileSync("icacls", [at.box, ...x], { stdio: "ignore" });
  const own = at.files().find((f) => path.basename(f).includes(a.device));
  let holder;
  const hold = (file) => new Promise((resolve, reject) => {
    holder = require("node:child_process").spawn("pwsh", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${file}','Open','ReadWrite','None'); 'held'; [Console]::In.ReadLine() | Out-Null; $f.Close()`]);
    holder.stdout.once("data", resolve);
    holder.once("error", reject);
  });
  const free = () => new Promise((resolve) => { holder.once("exit", resolve); holder.stdin.write("\n"); });
  const steps = {
    "no right to write": [() => acl("/deny", `${user}:(WD,AD)`), () => acl("/remove:d", user)],
    "its own file held by another program": [() => hold(own), free],
    "the folder away": [() => fs.renameSync(at.dir, `${at.dir}-away`), () => fs.renameSync(`${at.dir}-away`, at.dir)],
  };
  for (const [name, [on, off]] of Object.entries(steps)) {
    await edit(a, ids[0], `written during: ${name}`);
    await on();
    try {
      const r = await run(a);
      check(r.state === "error" && Boolean(r.problem), `${name}: shown as a problem`, `${r.problem}: ${r.text}`);
    } finally { await off(); }
    await go(a, b);
    check(await textOf(b, ids[0]) === `written during: ${name}`, `${name}: goes on afterwards, nothing lost`);
  }
}

/** NO-471, NO-503: pictures cut short, missing or damaged in the folder. */
async function damagedPictures() {
  const at = await L.newPlace("pics");
  const [a, b] = await Promise.all([device("A"), device("B")]);
  for (const s of [a, b]) await L.raw(s.page, "set_media_sharing", { allowed: true });
  const media = path.join(a.data, "media"), raw = {};
  fs.mkdirSync(media, { recursive: true });
  for (let i = 0; i < 4; i++) {
    const name = `${randomUUID()}.png`;
    raw[name] = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(20000 + i)]);
    fs.writeFileSync(path.join(media, name), raw[name]);
    await withPicture(a, `pic ${i}`, name);
  }
  const names = Object.keys(raw), stored = (n) => path.join(at.box, `media.${n}.bin`);
  await first(a, at);
  await go(a);
  const size = Object.fromEntries(names.map((n) => [n, fs.statSync(stored(n)).size]));
  const [cut, tiny, gone] = names;
  fs.truncateSync(stored(cut), 9000);
  fs.truncateSync(stored(tiny), 3);
  fs.rmSync(stored(gone));
  await run(a);
  for (const n of [cut, tiny, gone]) check(fs.existsSync(stored(n)) && fs.statSync(stored(n)).size === size[n], "a cut or missing picture is sent again", fs.existsSync(stored(n)) ? String(fs.statSync(stored(n)).size) : "missing");
  await join(b, at, a);
  await go(b, a, b);
  check(!(await missingPictures(b, names)).length && names.every((n) => fs.readFileSync(path.join(b.data, "media", n)).equals(raw[n])), "B has every picture byte for byte");
}

/** NO-471: one picture the server keeps refusing. */
async function refusedPicture() {
  await serverPlace();
  let block = null;
  const front = await require("../proxy.cjs")(L, (req) => (block && req.method === "PUT" && decodeURIComponent(req.url).includes(block) ? { kind: "refused", status: 500 } : null));
  const { a, b } = await world(2, { at: await serverPlace(front.origin) });
  for (const s of [a, b]) await L.raw(s.page, "set_media_sharing", { allowed: true });
  const names = [];
  for (let i = 0; i < 4; i++) { names.push(await L.picture(a)); await withPicture(a, `pic ${i}`, names[i]); }
  const listed = (await all(a)).map((o) => o.content).join(" ");
  block = [...names].sort((x, y) => listed.indexOf(x) - listed.indexOf(y))[0];
  const r = await run(a);
  await run(b);
  check((front.stats.refused ?? 0) > 0, "the server did refuse it");
  check((await missingPictures(b, names)).join() === block, "the other three arrive");
  check(/pic \d/.test(r.text), "the note with the refused one is named", r.text);
  block = null;
  await run(a);
  await go(a, b);
  check(!(await missingPictures(b, names)).length, "it arrives once the server takes it");
}

/** NO-472: a Wi-Fi login page answers for a while with its own certificate. */
async function loginPage() {
  const at = await serverPlace();
  const { generate } = require(require.resolve("selfsigned", { paths: [L.serverDir] }));
  const pem = await generate([{ name: "commonName", value: "login" }], { keySize: 2048, algorithm: "sha256" });
  const fake = https.createServer({ cert: pem.cert, key: pem.private }, (_, res) => res.end("login"));
  await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
  let bad = false;
  const sockets = new Set();
  const switchboard = net.createServer((c) => {
    const up = net.connect(bad ? fake.address().port : L.server.port, "127.0.0.1");
    for (const x of [c, up]) { x.on("error", () => {}); sockets.add(x); x.on("close", () => { sockets.delete(x); c.destroy(); up.destroy(); }); }
    c.pipe(up).pipe(c);
  });
  await new Promise((resolve) => switchboard.listen(0, "127.0.0.1", resolve));
  L.closers.push(() => { switchboard.close(); fake.close(); fake.closeAllConnections(); for (const c of sockets) c.destroy(); });
  at.origin = `https://127.0.0.1:${switchboard.address().port}`;
  const { a, b } = await world(2, { at });
  const flip = (to) => { bad = to; for (const c of sockets) c.destroy(); };
  flip(true);
  const id = await add(a, "during", "written at the login page");
  const r = await run(a);
  check(r.state === "error" && r.problem === "certificate", "the wrong certificate is named", `${r.problem}: ${r.text}`);
  flip(false);
  await sleep(500);
  check((await run(a)).state === "ok", "one press goes on once the real server answers", await ui.text(a));
  await go(b);
  check(Boolean(await get(b, id)), "the note arrives");
}

/** Notes that take about `mb` megabytes in a sync file: random text, which hardly gets smaller. */
const heavy = (mb, now = Date.now()) => Array.from({ length: Math.ceil(mb) }, (_, i) => L.row(`heavy ${i}`, randomBytes(1 << 20).toString("base64"), now, now));

/** NO-476: a line so slow that the workspace needs more than 90 seconds, though it never stops. */
async function slowUpload() {
  await serverPlace();
  let speed = 0, started = 0, longest = 0;
  const front = await require("../proxy.cjs")(L, () => { if (started) longest = Math.max(longest, Date.now() - started); return null; }, (req) => {
    if (!speed || req.method !== "PUT") return 0;
    started = Date.now();
    return speed;
  });
  const { a, b } = await world(2, { at: await serverPlace(front.origin) });
  await L.seed([a], heavy(8));
  speed = 80000;
  const r = await ui.sync(a, 200000).catch((e) => ({ state: "stuck", text: e.message }));
  speed = 0;
  info(`the upload took ${Math.round(longest / 1000)} s for ${front.stats.paced} bytes`);
  check(longest > 95000, "the upload needed more than 95 seconds");
  check(r.state === "ok", "a slow upload that keeps moving succeeds", r.text);
  await run(b);
  check((await all(b)).filter((o) => o.title.startsWith("heavy")).length === 8, "the other device has all of it");
}

/** NO-476: other devices read at most 64 MB, so the device that sends has to say it. */
async function tooLarge() {
  const { at, a } = await world(1);
  const before = JSON.stringify(L.hashes(at));
  const rows = heavy(66);
  for (let i = 0; i < rows.length; i += 11) await L.seed([a], rows.slice(i, i + 11));
  const r = await ui.sync(a, 90000);
  check(r.problem === "too-large", "the device says its notes are too large to send", `${r.problem}: ${r.text}`);
  check(JSON.stringify(L.hashes(at)) === before, "nothing was sent");
  check((await all(a)).length === 66, "every note is still here");
  for (const o of rows.slice(0, 4)) await edit(a, o.id, "short");
  const again = await ui.sync(a, 90000);
  check(again.state === "ok", "with less in them they go", again.text);
}

/** NO-475: a clock ten minutes ahead must not bring back what was deleted meanwhile, directly or from the Trash. */
async function wrongClock() {
  const { a, b } = await world(2);
  const now = Date.now(), ways = ["direct", "from the Trash"].flatMap((how) => ["note", "task", "project"].map((type) => ({ how, name: `${type}, ${how}`, type })));
  await L.seed([b], ways.map(({ name, type }) => L.row(name, "edited with a clock 10 minutes ahead", now, now + 600000, type)));
  await go(b, a);
  for (const { how, name } of ways) await (how === "direct" ? L.del : delForGood)(a, L.idOf(name));
  await go(a, b, a, b);
  await add(b, "something else", "x");
  await go(b, a, b);
  for (const { name } of ways) check(!await get(a, L.idOf(name)) && !await get(b, L.idOf(name)), `${name}: deleted for good stays deleted`);
  check(!(await copies(a)).length, "no needless copies", (await copies(a)).join(", "));
}

/** NO-475: more than a day ahead is refused, and the page has to say so, in the first transfer too. */
async function clockDaysOff() {
  const { at, a, b } = await world(2);
  const now = Date.now(), far = L.row("far ahead", "written with a clock 3 days ahead", now, now + 3 * 86400000);
  await L.seed([b], [far]);
  await ui.open(b);
  await ui.tab(b, "me");
  await b.page.locator("#spage-device-name").fill("Desk");
  await b.page.keyboard.press("Tab");
  await go(b);
  const named = async (s, label) => {
    const said = await ui.text(s);
    check(/Written with a wrong clock/.test(said) && /Compare the date and time here and on “Desk”/.test(said) && /arrive by themselves after/.test(said), `${label}: the clock and what to do are named`, said);
    check(!/Everything is synced/.test(said), `${label}: it doesn't look fine`, said);
  };
  for (const time of ["first", "second"]) { // the file hasn't changed the second time
    const r = await run(a);
    check(r.state !== "ok", `the ${time} sync isn't green`, r.text);
    await named(a, `the ${time} sync`);
  }
  check(!await get(a, far.id), "the note is still refused");
  const c = await device("C");
  const stopped = await join(c, at, a);
  if (at.kind === "server") check(stopped === "clock" || await ui.problem(c) === "clock", "joining stops at the clock", `${stopped}: ${await ui.text(c)}`);
  else await run(c);
  await named(c, "joining");
  // What the page advises: a new note on that device, the old one deleted for good.
  await add(b, "copied into a new note", "written with a clock 3 days ahead");
  await delForGood(b, far.id);
  await go(b, a, c, b, a, c);
  await same("after following the advice", a, b, c);
}

/** NO-468: one sync without internet must not sign out of Google. Nothing leaves this computer: the proxy is a closed port. */
async function googleOffline() {
  for (const name of ["HTTPS_PROXY", "https_proxy"]) process.env[name] = "http://127.0.0.1:9";
  const { encodeKey } = await import(require("node:url").pathToFileURL(path.join(L.plugin(), "main.js")).href);
  const s = await L.open("G");
  await s.page.evaluate(([id, key]) => {
    for (const [name, value] of Object.entries({ refreshToken: "not-a-real-token", key, folderId: "x" })) localStorage.setItem(`notible.plugin-storage.${id}\0${name}`, JSON.stringify(value));
  }, [L.ID, encodeKey(new Uint8Array(32).fill(7))]);
  await L.install(s);
  await ui.open(s);
  const tried = await until("a sync was tried", async () => { const p = await ui.problem(s); return p || null; }, 30000);
  info("Sync says:", tried, (await ui.text(s)).slice(0, 200));
  check(tried === "offline" || tried === "error", "it is offline, not signed out", String(tried));
  await L.reload(s);
  const kept = await s.page.evaluate((id) => JSON.stringify({ ...localStorage }).includes("not-a-real-token") || id, L.ID);
  await ui.open(s);
  await sleep(1500);
  const after = await ui.problem(s);
  check(kept === true || !["google-signed-out", "signed-out"].includes(after), "the sign-in is still there after a restart of the page", `${after}: ${(await ui.text(s)).slice(0, 200)}`);
}

module.exports = {
  "place-put-back": { on: everywhere, covers: "NO-474 NO-482", run: rollback },
  "there-and-back": { on: ["folder", "simple"], covers: "NO-481 NO-482 NO-502", run: thereAndBack },
  "returns-alone": { on: ["folder", "simple"], covers: "NO-482 NO-502 NO-509", run: returnsAlone },
  "try-a-server": { on: ["server"], covers: "NO-481 NO-482 NO-502", run: tryServer },
  "new-empty-server": { on: ["server"], covers: "NO-465 NO-472", run: newServer },
  "server-files-away": { on: ["server"], covers: "NO-474", run: filesAway },
  "server-full": { on: ["server"], covers: "NO-465", run: quota },
  "folder-refuses": { on: ["folder", "simple"], covers: "NO-497 NO-500", run: refused },
  "pictures-damaged": { on: ["folder", "simple"], covers: "NO-503", run: damagedPictures },
  "picture-refused": { on: ["server"], covers: "NO-471", run: refusedPicture },
  "wifi-login-page": { on: ["server"], covers: "NO-472", run: loginPage },
  "slow-upload": { on: ["server"], covers: "NO-476", run: slowUpload },
  "over-64-mb": { on: ["server"], covers: "NO-476", run: tooLarge },
  "clock-ahead": { on: everywhere, covers: "NO-475", run: wrongClock },
  "clock-days-off": { on: everywhere, covers: "NO-475", run: clockDaysOff },
  "google-without-internet": { on: ["folder", "simple"], covers: "NO-468", stopped: { G: "offline" }, run: googleOffline },
};
