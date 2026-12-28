// The rules every sync scenario must keep (NO-466), checked after each one:
//   lost      no note, title or edit is gone without a copy
//   equal     devices that share a place hold the same database
//   repeat    further syncs change nothing and send nothing
//   key       the encryption key is in no log, export, backup or server file
//   says-why  Sync works, or the page says why not and what to do
// "Lost" is judged from what the scenario wrote: every invoke that writes goes
// through `invoke` below. A text may go only when someone who had it on their
// screen replaced it or deleted it for good.
const { createHash } = require("node:crypto");
const { existsSync, readdirSync, readFileSync, statSync } = require("node:fs");
const path = require("node:path");
const ui = require("./ui.cjs");

const RULES = {
  lost: "no note or edit is lost without a copy",
  equal: "devices that sync together hold the same data",
  repeat: "nothing repeats on further syncs",
  key: "the encryption key is in no log, export or server file",
  "says-why": "Sync works or says why and what to do",
};
const raw = (page, command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);

const labels = new WeakMap();
const written = [];
const keys = new Set();
/** Names the device in messages. */
const watch = (page, label) => labels.set(page, label);
/** A key some device uses. Simple keeps its key beside the notes on purpose: don't register it. */
const noteKey = (key) => { if (key) keys.add(key.trim()); return key; };

const COPY = /\(conflict copy/;
const canon = (json) => { try { return JSON.stringify(JSON.parse(json), (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)); } catch { return json; } };
const same = { content: (o, v) => o.content === v || canon(o.content) === canon(v), title: (o, v) => o.title === v || o.title.startsWith(`${v} (`), props: (o, v) => canon(o.props) === canon(v) };
const EMPTY = new Set(["", "{}", "null", JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "" }] }] })]);

function wrote(label, id, args) {
  for (const kind of ["content", "title", "props"]) {
    const value = args[kind];
    if (value != null && !EMPTY.has(value)) written.push({ id, kind, value, by: label });
  }
}
/** This device replaces or removes what it shows: that text was seen, it may go. */
function seen(object, kinds) {
  if (!object) return;
  for (const w of written) if ((w.id === object.id || COPY.test(object.title)) && kinds.includes(w.kind) && same[w.kind](object, w.value)) w.replaced = true;
}

async function invoke(page, command, args) {
  const label = labels.get(page) ?? "?";
  if (command === "update_object" || command === "delete_object") {
    const before = await raw(page, "get_object", { id: args.id }).catch(() => null);
    const result = await raw(page, command, args);
    // A field left out, or null, stays as it is.
    seen(before, command === "delete_object" ? ["content", "title", "props"] : ["content", "title", "props"].filter((k) => args[k] != null));
    if (command === "update_object") wrote(label, args.id, args);
    return result;
  }
  const result = await raw(page, command, args);
  if (command === "create_object") wrote(label, result.id, args);
  if (command === "sync_apply") for (const o of args.request.objects ?? []) if (!written.some((w) => w.id === o.id && w.value === o.content)) wrote(label, o.id, o);
  return result;
}

const objects = async (s) => (await raw(s.page, "sync_export")).objects;
const shape = (list) => list.map((o) => [o.id, o.type, o.title, canon(o.content), canon(o.props), Boolean(o.trashed_at), o.parent_id ?? null]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
const short = (value) => { let text = value; try { text = JSON.parse(value).content.map((p) => p.content?.map((c) => c.text ?? c.type).join("") ?? p.type).join(" | "); } catch { /* a title */ } return `"${String(text).slice(0, 60)}"`; };

function difference(x, y) {
  const other = new Map(y.map((row) => [row[0], JSON.stringify(row)]));
  const odd = x.filter((row) => other.get(row[0]) !== JSON.stringify(row));
  const extra = y.filter((row) => !x.some((r) => r[0] === row[0]));
  return [...odd.map((row) => `${row[2]}${other.has(row[0]) ? " differs" : " is missing"}`), ...extra.map((row) => `${row[2]} is extra`)].slice(0, 5).join(", ");
}

function filesIn(dir, each) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir, { recursive: true })) {
    const file = path.join(dir, name);
    try { if (statSync(file).isFile()) each(file); } catch { /* gone meanwhile, or locked */ }
  }
}
/** Hashes of what the devices sent, to see whether a quiet sync sends again. */
function stored(places) {
  const out = {};
  for (const dir of places) filesIn(dir, (file) => { if (/blobs|device-/.test(file)) try { out[file] = createHash("sha256").update(readFileSync(file)).digest("hex"); } catch { /* locked */ } });
  return JSON.stringify(out);
}

/**
 * `devices`: the open ones. `places`: folders that hold what was sent (sync
 * folder, server data). `logs`: texts. `dirs`: folders no key may be in.
 * `allow`: { rule: reason } for a scenario that can't be judged by it; it is
 * printed, never silent. `stopped`: { label: problem } that must stand there.
 */
async function finish({ devices, places = [], logs = [], dirs = [], allow = {}, stopped = {} }) {
  const broken = [];
  const breaks = (rule, detail) => { if (!allow[rule]) broken.push({ rule, detail }); };
  for (const [rule, reason] of Object.entries(allow)) console.log(`NOTE not checked here: ${RULES[rule]} (${reason})`);

  // Settle: whoever is connected syncs until everyone had everyone's file.
  const groups = new Map();
  for (const s of devices) { await ui.open(s); await ui.auto(s, false); }
  let result = new Map();
  for (let round = 0; round < 3; round++) for (const s of devices) if (await ui.connected(s)) result.set(s, await ui.sync(s).catch((e) => ({ state: "stuck", problem: null, text: e.message.slice(0, 160) })));
  for (const s of devices) {
    const problem = await ui.problem(s), r = result.get(s);
    if (stopped[s.label]) {
      if (problem !== stopped[s.label]) breaks("says-why", `${s.label} should say "${stopped[s.label]}", it says "${problem}": ${(r?.text ?? await ui.text(s)).slice(0, 200)}`);
    } else if (r && r.state !== "ok" && !(!problem && r.state === "error" && await ui.waitingNamed(s))) breaks("says-why", `${s.label} doesn't sync (${problem ?? r.state}): ${r.text.slice(0, 260)}`);
    if (!r) { if (!problem && !stopped[s.label]) console.log(`NOTE ${s.label} is not connected at the end`); continue; }
    // Something still waits (a picture, a plugin): the notes must be equal all the same.
    if (r.state !== "ok" && (problem || r.state === "stuck")) continue;
    const at = await ui.place(s);
    groups.set(at, [...(groups.get(at) ?? []), s]);
  }

  const data = new Map();
  for (const s of devices) data.set(s, await objects(s));
  for (const group of groups.values()) for (const s of group.slice(1)) {
    const [x, y] = [shape(data.get(group[0])), shape(data.get(s))];
    if (JSON.stringify(x) !== JSON.stringify(y)) breaks("equal", `${group[0].label} and ${s.label}: ${difference(x, y)}`);
  }

  // On every device that syncs; without one, on any.
  const holders = [...groups.values()].flat();
  const everyone = [...data.values()].flat();
  for (const w of written.filter((v) => !v.replaced)) {
    const has = (list) => list.some((o) => same[w.kind](o, w.value));
    if (!has(everyone)) breaks("lost", `${w.kind} ${short(w.value)}, written on ${w.by}, is on no device`);
    else if (groups.size === 1 && holders.length > 1 && !holders.every((s) => has(data.get(s)))) breaks("lost", `${w.kind} ${short(w.value)}, written on ${w.by}, is missing on ${holders.filter((s) => !has(data.get(s))).map((s) => s.label).join(", ")}`);
  }

  if (holders.length) {
    const before = holders.map((s) => JSON.stringify(shape(data.get(s)))), sent = stored(places);
    for (let round = 0; round < 2; round++) for (const s of holders) await ui.sync(s).catch(() => {});
    for (const [i, s] of holders.entries()) { const after = shape(await objects(s)); if (JSON.stringify(after) !== before[i]) breaks("repeat", `${s.label} changed in two quiet syncs: ${difference(shape(data.get(s)), after)}`); }
    if (stored(places) !== sent) breaks("repeat", "a quiet sync sent files again");
  }

  for (const key of keys) {
    const forms = [key, key.replace(/-/g, "")].flatMap((k) => [k, k.toLowerCase()]);
    const needles = forms.flatMap((f) => [Buffer.from(f), Buffer.from(f, "utf16le")]);
    const spill = (where, buffer) => { if (needles.some((n) => buffer.includes(n))) breaks("key", where); };
    for (const [i, log] of logs.entries()) spill(`log ${i + 1}`, Buffer.from(log));
    for (const dir of [...places, ...dirs]) filesIn(dir, (file) => { try { spill(file, readFileSync(file)); } catch { /* locked by the app */ } });
    for (const s of devices) {
      spill(`${s.label}'s sync export`, Buffer.from(JSON.stringify(data.get(s))));
      // 1.3.0 and its plugins kept it there; that is what the update moves away.
      if (!s.old && !s.oldPlugin) spill(`${s.label}'s browser storage`, Buffer.from(await s.page.evaluate(() => JSON.stringify({ ...localStorage }))));
    }
  }
  for (const { rule, detail } of broken) console.log(`BROKEN ${rule} | ${RULES[rule]} | ${detail}`);
  if (!broken.length) console.log(`RULES kept: ${Object.keys(RULES).filter((r) => !allow[r]).join(", ")} (${written.length} texts written, ${groups.size} place(s))`);
  return broken;
}

/** For a scenario with its own set-up: its windows, by name. */
async function atEnd(windows, { ROOT, simple = false, places }) {
  const devices = [];
  for (const [label, s] of Object.entries(windows)) if (s?.page && !s.page.isClosed()) devices.push(Object.assign(s, { label: label.toUpperCase(), simple }));
  for (const s of devices) s.oldPlugin = (process.env.SUITE_OLD_PLUGIN ?? "").includes(s.label);
  for (const s of devices) if (!simple && await ui.connected(s)) noteKey(await ui.key(s));
  const read = (name) => JSON.parse(process.env[name] || "{}");
  return finish({ devices, places, dirs: devices.map((s) => path.join(ROOT, s.name, "data")), allow: read("SUITE_ALLOW"), stopped: read("SUITE_STOPPED") });
}

module.exports = { RULES, finish, atEnd, invoke, raw, watch, noteKey, objects, shape };
