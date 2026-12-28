// The rules every sync scenario must keep (NO-466), checked after each one:
//   lost      no note, title or edit is gone without a copy
//   equal     devices that share a place hold the same database
//   repeat    further syncs change nothing and send nothing
//   key       the encryption key is in no log, export, backup or server file
//   says-why  Sync works, or the page says why not and what to do
// "Lost" is judged from what the scenario wrote: every invoke that writes goes
// through `invoke` below. A text may go only when someone who had it on their
// screen replaced it or deleted it for good. It has to be in its own item, or
// whole in a conflict copy of that item; one copy never stands for two items.
// rules.check.cjs proves that each rule can fail (npm run test:sync-suite-rules).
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
const same = { content: (o, v) => o.content === v || canon(o.content) === canon(v), title: (o, v) => o.title === v, props: (o, v) => canon(o.props) === canon(v) };
/** The title a conflict copy was made from. */
const root = (copy) => copy.title.slice(0, copy.title.search(COPY)).trimEnd();
const EMPTY = new Set(["", "{}", "null", JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "" }] }] })]);

function wrote(label, id, args) {
  for (const kind of ["content", "title", "props"]) {
    const value = args[kind];
    if (value != null && !EMPTY.has(value) && !written.some((w) => !w.replaced && w.id === id && w.kind === kind && w.value === value)) written.push({ id, kind, value, by: label });
  }
}
const links = [], records = [];
const linkKey = (l) => [l.from_id ?? l.fromId, l.to_id ?? l.toId, l.kind].join(" -> ");
function linked(label, link) {
  if (!links.some((l) => !l.removed && l.key === linkKey(link))) links.push({ key: linkKey(link), ends: [link.from_id ?? link.fromId, link.to_id ?? link.toId], by: label });
}
/** The items a conflict copy may belong to: the one Core names, else those that had its title. */
const originals = (copy, described) => {
  const id = described.get(copy.id);
  return id ? [id] : [...new Set(written.filter((w) => w.kind === "title" && w.value === root(copy)).map((w) => w.id))];
};
const describedIn = (snapshots) => new Map(snapshots.flatMap((data) => (data.conflicts ?? []).map((c) => [c.copyId ?? c.copy_id, c.originalId ?? c.original_id])));
/** This device replaces or removes what it shows: that text was seen, it may go. */
async function seen(page, object, kinds) {
  if (!object) return;
  const ids = new Set([object.id]);
  if (COPY.test(object.title)) for (const id of originals(object, describedIn([await raw(page, "sync_export")]))) ids.add(id);
  for (const w of written) if (ids.has(w.id) && kinds.includes(w.kind) && same[w.kind](w.kind === "title" && w.id !== object.id ? { title: root(object) } : object, w.value)) w.replaced = true;
}

async function invoke(page, command, args) {
  const label = labels.get(page) ?? "?";
  if (command === "update_object" || command === "delete_object") {
    const before = await raw(page, "get_object", { id: args.id }).catch(() => null);
    // A field left out, or null, stays as it is.
    const kinds = ["content", "title", "props"].filter((k) => command === "delete_object" || args[k] != null);
    const described = before && COPY.test(before.title) ? await raw(page, "sync_export").catch(() => null) : null;
    const result = await raw(page, command, args);
    await seen(described ? { evaluate: async () => described } : page, before, kinds);
    if (command === "update_object") wrote(label, args.id, args);
    return result;
  }
  const result = await raw(page, command, args);
  if (command === "create_object") wrote(label, result.id, args);
  if (command === "sync_apply") {
    for (const o of args.request.objects ?? []) wrote(label, o.id, o);
    for (const link of args.request.relations ?? []) linked(label, link);
  }
  if (command === "create_relation") linked(label, args);
  if (command === "delete_relation") for (const l of links) if (l.key === linkKey(args)) l.removed = true;
  if (command === "plugin_data_request" && ["set", "delete"].includes(args.op)) {
    const key = `${args.pluginId}/${args.key}`;
    for (const x of records) if (x.key === key) x.removed = true;
    if (args.op === "set") records.push({ key, value: canon(JSON.stringify(args.value)), by: label });
  }
  return result;
}

/** What was written and is neither in its item nor whole in a copy of it. `snapshots`: whose copies Core describes. */
function missing(data, described) {
  const byId = new Map(data.objects.map((o) => [o.id, o]));
  const copies = data.objects.filter((o) => COPY.test(o.title)).map((o) => ({ o, ids: originals(o, described), id: null }));
  const lost = [], wanted = written.filter((w) => !w.replaced && !(byId.has(w.id) && same[w.kind](byId.get(w.id), w.value)));
  const fits = (copy, w) => copy.ids.includes(w.id) && (w.kind === "title" ? root(copy.o) === w.value : same[w.kind](copy.o, w.value));
  // Each copy goes to one item: texts first, moving earlier choices when that serves both.
  const holds = new Map();
  const give = (w, tried) => copies.some((copy) => {
    if (!fits(copy, w) || tried.has(copy)) return false;
    tried.add(copy);
    const other = holds.get(copy);
    if (other && other.id !== w.id && !give(other, tried)) return false;
    holds.set(copy, w);
    copy.id = w.id;
    return true;
  });
  for (const w of wanted.filter((w) => w.kind === "content")) if (!give(w, new Set())) lost.push(w);
  for (const w of wanted.filter((w) => w.kind !== "content")) {
    const copy = copies.find((c) => c.id === w.id && fits(c, w)) ?? copies.find((c) => c.id === null && fits(c, w));
    if (copy) copy.id = w.id; else lost.push(w);
  }
  return lost;
}

const snapshot = (s) => raw(s.page, "sync_export");
const objects = async (s) => (await snapshot(s)).objects;
const shape = (list) => list.map((o) => [o.id, o.type, o.title, canon(o.content), canon(o.props), Boolean(o.archived_at), Boolean(o.trashed_at), o.parent_id ?? null]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
const CLOCK_SKEW = 24 * 60 * 60 * 1000; // as in the plugins
/** Everything a device syncs, each row with a name of its own first. Times are left out: they
 * order, they aren't data. */
const whole = (data) => [
  ...shape(data.objects).map((row) => [`object ${row[0]}`, ...row.slice(1)]),
  ...data.relations.map((l) => [`link ${linkKey(l)}`]),
  ...data.tombstones.map((d) => [`deletion ${d.object_id}`]),
  ...data.relationTombstones.map((d) => [`removed link ${linkKey(d)}`]),
  ...data.pluginData.map((d) => [`plugin data ${d.plugin_id}/${d.key}`, canon(d.value_json)]),
].sort((x, y) => (x[0] < y[0] ? -1 : 1));
/** The same to compare two devices. A deletion dated over a day ahead is left out: others take it only then (NO-475), and one who has the item differs by the item. */
const shared = (data) => whole({ ...data, tombstones: data.tombstones.filter((d) => d.deleted_at <= Date.now() + CLOCK_SKEW) });
const plain = (value) => { try { return JSON.parse(value).content.map((p) => p.content?.map((c) => c.text ?? c.type).join("") ?? p.type).join(" | "); } catch { return String(value); /* a title */ } };
const short = (value) => `"${plain(value).slice(0, 60)}"`;

function difference(x, y) {
  const other = new Map(y.map((row) => [row[0], JSON.stringify(row)]));
  const odd = x.filter((row) => other.get(row[0]) !== JSON.stringify(row));
  const name = (row) => (row[0].startsWith("object ") ? `${row[1]} "${row[2]}"` : row[0]);
  const extra = y.filter((row) => !x.some((r) => r[0] === row[0]));
  return [...odd.map((row) => `${name(row)}${other.has(row[0]) ? " differs" : " is missing"}`), ...extra.map((row) => `${name(row)} is extra`)].slice(0, 5).join(", ");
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
 * `allow`: { why, lost: [{ title, kind, text }] }, the exact texts a scenario may
 * lose: `kind` of the item called `title`. One that isn't lost breaks the rule
 * too, so the list stays true. `stopped`: { label: problem } that must stand
 * there; null: that device isn't connected at the end.
 */
async function finish({ devices, places = [], logs = [], dirs = [], allow = {}, stopped = {} }) {
  const broken = [];
  const breaks = (rule, detail) => broken.push({ rule, detail });
  if (Object.keys(allow).some((k) => !["why", "lost"].includes(k)) || (allow.lost && !(Array.isArray(allow.lost) && allow.why && allow.lost.every((i) => i.title && i.kind && i.text)))) throw new Error("allow names exact texts and says why; it can't switch a rule off");
  const allowed = (allow.lost ?? []).map((item) => ({ ...item, met: false }));
  if (!devices.length) breaks("says-why", "no window is open, so nothing could be checked");
  /** null when this sync did what it could, or the page names what waits. */
  const judge = async (s, r) => {
    const problem = await ui.problem(s);
    if (r.state === "ok" && !problem) return null;
    if (r.state === "ok" && problem && !["still-listed"].includes(problem)) return `${s.label} says "${problem}" after a sync`;
    if (r.state === "ok" || (!problem && r.state === "error" && await ui.waitingNamed(s))) return null;
    return `${s.label} doesn't sync (${problem ?? r.state}): ${r.text.slice(0, 260)}`;
  };
  const sync = (s) => ui.sync(s).catch((e) => ({ state: "stuck", problem: null, text: e.message.slice(0, 160) }));

  // Settle: whoever is connected syncs until everyone had everyone's file.
  const groups = new Map();
  for (const s of devices) { await ui.open(s); await ui.auto(s, false); }
  let result = new Map();
  for (let round = 0; round < 3; round++) for (const s of devices) if (await ui.connected(s)) result.set(s, await sync(s));
  for (const s of devices) {
    const problem = await ui.problem(s), r = result.get(s);
    if (stopped[s.label] === null) {
      if (r || problem) breaks("says-why", `${s.label} should not be connected, it is${problem ? ` at "${problem}"` : ""}`);
      continue;
    }
    if (stopped[s.label]) {
      if (problem !== stopped[s.label]) breaks("says-why", `${s.label} should say "${stopped[s.label]}", it says "${problem}": ${(r?.text ?? await ui.text(s)).slice(0, 200)}`);
      continue;
    }
    const wrong = r ? await judge(s, r) : `${s.label} is not connected at the end${problem ? ` and says "${problem}"` : " and nothing says why"}`;
    if (wrong) { breaks("says-why", wrong); continue; }
    const at = await ui.place(s);
    groups.set(at, [...(groups.get(at) ?? []), s]);
  }

  const data = new Map();
  for (const s of devices) data.set(s, await snapshot(s));
  for (const group of groups.values()) for (const s of group.slice(1)) {
    const [x, y] = [shared(data.get(group[0])), shared(data.get(s))];
    if (JSON.stringify(x) !== JSON.stringify(y)) breaks("equal", `${group[0].label} and ${s.label}: ${difference(x, y)}`);
  }

  // On every device that syncs; without one, on any.
  const holders = [...groups.values()].flat();
  const described = describedIn([...data.values()]);
  const without = new Map(devices.map((s) => [s, new Set(missing(data.get(s), described))]));
  const need = groups.size === 1 && holders.length > 1 ? holders : null;
  const alive = new Set([...data.values()].flatMap((d) => d.objects.map((o) => o.id)));
  const absent = (what, by, on) => {
    if (!devices.some(on)) breaks("lost", `${what}, written on ${by}, is on no device`);
    else if (need && !need.every(on)) breaks("lost", `${what}, written on ${by}, is missing on ${need.filter((s) => !on(s)).map((s) => s.label).join(", ")}`);
  };
  if (devices.length) for (const w of written.filter((v) => !v.replaced)) {
    const on = (s) => !without.get(s).has(w);
    const titles = written.filter((v) => v.id === w.id && v.kind === "title").map((v) => v.value);
    const item = !devices.some(on) && allowed.find((i) => !i.met && i.kind === w.kind && titles.includes(i.title) && i.text === plain(w.value));
    if (item) item.met = true; else absent(`${w.kind} ${short(w.value)} of "${titles.at(-1) ?? w.id}"`, w.by, on);
  }
  for (const i of allowed) if (i.met) console.log(`NOTE allowed loss: the ${i.kind} "${i.text}" of "${i.title}" (${allow.why})`); else breaks("lost", `the allowed loss of the ${i.kind} "${i.text}" of "${i.title}" did not happen; take it off the list`);
  if (devices.length) {
    for (const l of links) if (!l.removed && l.ends.every((id) => alive.has(id))) absent(`link ${l.key}`, l.by, (s) => data.get(s).relations.some((x) => linkKey(x) === l.key));
    for (const x of records) if (!x.removed) absent(`plugin data ${x.key}`, x.by, (s) => data.get(s).pluginData.some((d) => `${d.plugin_id}/${d.key}` === x.key && canon(d.value_json) === x.value));
  }

  if (holders.length) {
    const before = holders.map((s) => JSON.stringify(whole(data.get(s)))), sent = stored(places);
    for (let round = 1; round <= 2; round++) for (const s of holders) {
      const wrong = await judge(s, await sync(s));
      if (wrong) breaks("says-why", `quiet sync ${round}: ${wrong}`);
    }
    for (const [i, s] of holders.entries()) { const after = whole(await snapshot(s)); if (JSON.stringify(after) !== before[i]) breaks("repeat", `${s.label} changed in two quiet syncs: ${difference(whole(data.get(s)), after)}`); }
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
  if (!broken.length) console.log(`RULES kept: ${Object.keys(RULES).join(", ")} (${written.length} texts written, ${groups.size} place(s))`);
  return broken;
}

/** For a scenario with its own set-up: its windows, by name. */
async function atEnd(windows, { ROOT, simple = false, places }) {
  try {
    return await atEndOf(windows, { ROOT, simple, places });
  } catch (error) {
    console.log(`BROKEN the rules could not be checked | ${error.stack}`);
    return [{ rule: "unchecked", detail: error.message }];
  }
}
async function atEndOf(windows, { ROOT, simple, places }) {
  const devices = [];
  for (const [label, s] of Object.entries(windows)) if (s?.page && !s.page.isClosed()) devices.push(Object.assign(s, { label: label.toUpperCase(), simple }));
  for (const s of devices) s.oldPlugin = (process.env.SUITE_OLD_PLUGIN ?? "").includes(s.label);
  for (const s of devices) if (!simple && await ui.connected(s)) noteKey(await ui.key(s));
  const read = (name) => JSON.parse(process.env[name] || "{}");
  return finish({ devices, places, dirs: devices.map((s) => path.join(ROOT, s.name, "data")), allow: read("SUITE_ALLOW"), stopped: read("SUITE_STOPPED") });
}

module.exports = { RULES, finish, atEnd, invoke, raw, watch, noteKey, objects, snapshot, whole, shared };
