// What a sync scenario needs: a real notible-server on loopback, shared
// folders, disposable app windows and short words for what a person does.
// One process runs one scenario (run.cjs starts them).
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");
const rules = require("./rules.cjs");
const { MISSING } = require("./verdict.cjs");
const tokens = require("../sync-tokens.cjs");
const ui = require("./ui.cjs");

const repo = path.resolve(__dirname, "../../..");
const serverDir = path.join(repo, "services/notible-server");
const ROOT = process.env.NOTIBLE_SANDBOX_ROOT || path.join(os.tmpdir(), "notible-sandboxes");
const RUN = `${process.pid.toString(36)}-${randomBytes(3).toString("hex")}`;
const SIMPLE = process.env.SUITE_PLUGIN === "simple";
const AT = process.env.SUITE_PLACE || (SIMPLE ? "folder" : "server");
const FOLDER = SIMPLE ? "Notible Sync Simple" : "Notible Sync";
const ID = SIMPLE ? "notible.sync.simple" : "notible.sync";
const CREATE = { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ };
const { sleep } = ui;
const { raw } = rules;

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "notible-suite-"));
const devices = [];
const owned = new Map();
const folders = [];
const closers = [];
const failures = [];
const options = { allow: {}, stopped: {}, known: null, rules: true };

const check = (ok, message, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`);
  if (!ok) failures.push(message);
  return Boolean(ok);
};
const info = (...x) => console.log("INFO", ...x);

// ------------------------------------------------------------- plugin copies

/** The plugin under test: the working tree, or the version `run.cjs --against` unpacked. */
const underTest = process.env.SUITE_PLUGINS || path.join(repo, "plugins");
const plugin = (simple = SIMPLE) => path.join(underTest, simple ? "notible-sync-simple" : "notible-sync");
/** The last released one (run.cjs unpacks it), and the last released app. */
const released = (simple = SIMPLE) => path.join(process.env.SUITE_RELEASED_PLUGINS, simple ? "notible-sync-simple" : "notible-sync");
const other = (name) => path.join(repo, "plugins", name);
const APP = process.env.NOTIBLE_SANDBOX_EXE;
const RELEASED_APP = process.env.NOTIBLE_RELEASED_EXE;

// -------------------------------------------------------------------- server

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const server = {
  data: path.join(temp, "data"), child: null, log: "", settings: {},
  env() {
    return {
      ...process.env, NOTIBLE_DATA: this.data, NOTIBLE_HOST: "127.0.0.1", NOTIBLE_ADMIN_HOST: "127.0.0.1",
      NOTIBLE_PORT: String(this.port), NOTIBLE_ADMIN_PORT: String(this.admin), NOTIBLE_DOMAIN: "127.0.0.1",
      NOTIBLE_BACKUP_DIR: path.join(temp, "backups"), NOTIBLE_BACKUP_TIME: "off",
      NOTIBLE_ADMIN_PASSWORD_FILE: path.join(temp, "admin-password"), NOTIBLE_NAME: "Suite server", NOTIBLE_REQUESTS_PER_MINUTE: "6000", ...this.settings,
    };
  },
  async start() {
    this.port ??= await freePort();
    this.admin ??= await freePort();
    fs.writeFileSync(path.join(temp, "admin-password"), randomBytes(18).toString("base64url"));
    this.child = spawn(process.execPath, ["src/main.ts"], { cwd: serverDir, env: this.env(), stdio: ["ignore", "pipe", "pipe"] });
    const from = this.log.length;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not start:\n${this.log.slice(from)}`)), 30000);
      const read = (chunk) => { this.log += chunk; if (/"event":"listening"/.test(this.log.slice(from))) { clearTimeout(timer); resolve(); } };
      this.child.stdout.on("data", read);
      this.child.stderr.on("data", read);
      this.child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${this.log.slice(from)}`)); });
    });
  },
  async stop() {
    const { child } = this;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    const done = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await Promise.race([done, sleep(15000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  },
  cli(...args) { return JSON.parse(execFileSync(process.execPath, ["src/cli.ts", ...args], { cwd: serverDir, env: this.env(), encoding: "utf8" })); },
  vault() { return this.cli("user", "list")[0].vaults[0]; },
  /** Runs `change` on the stopped server's data. */
  async offline(change) { await this.stop(); await change(this.data); await this.start(); },
};

// -------------------------------------------------------------------- places

const pickAs = (dir) => (s) => sandboxCli("pick", s.name, dir);
/** A new shared folder. */
function folderPlace(label = "one") {
  const dir = path.join(ROOT, ".shared", `suite-${label}-${RUN}`);
  if (fs.existsSync(dir)) throw new Error(`${dir} already exists; not this run's`);
  fs.mkdirSync(dir, { recursive: true });
  folders.push(dir);
  const at = {
    kind: "folder", dir, box: path.join(dir, FOLDER), pick: pickAs(dir), fields: (s) => ({ folder: () => pickAs(dir)(s) }),
    store: dir, backup() { const copy = path.join(temp, `folder-${randomUUID()}`); fs.cpSync(dir, copy, { recursive: true, preserveTimestamps: true }); return copy; },
    async rollback(copy) { fs.rmSync(dir, { recursive: true }); fs.cpSync(copy, dir, { recursive: true, preserveTimestamps: true }); },
    files: () => fs.readdirSync(at.box).filter((f) => /^device-.+\.json$/.test(f)).map((f) => path.join(at.box, f)),
  };
  return at;
}
/** The server, started when first asked for. `origin` differs behind a proxy. */
async function serverPlace(origin) {
  if (!server.child) await server.start();
  const vault = server.vault();
  const at = {
    kind: "server", vault, origin: origin ?? `https://127.0.0.1:${server.port}`, code: () => server.cli("device", "pair", vault).code, fields: () => ({ address: at.origin, code: at.code() }),
    store: server.data, backup() { throw new Error("use saved()"); },
    async saved() { const copy = path.join(temp, `server-${randomUUID()}`); await server.offline((data) => fs.cpSync(data, copy, { recursive: true })); return copy; },
    async rollback(copy) { await server.offline((data) => { fs.rmSync(data, { recursive: true }); fs.cpSync(copy, data, { recursive: true }); }); },
    files: () => fs.readdirSync(path.join(server.data, "blobs"), { recursive: true }).map((f) => path.join(server.data, "blobs", f)).filter((f) => fs.statSync(f).isFile()),
  };
  return at;
}
const newPlace = (label) => (AT === "server" ? serverPlace() : folderPlace(label));
const saved = async (at) => (at.kind === "server" ? at.saved() : at.backup());
const hashes = (at) => Object.fromEntries(at.files().map((f) => [f, createHash("sha256").update(fs.readFileSync(f)).digest("hex")]));

// ------------------------------------------------------------------- devices

const sandboxCli = (...args) => sandboxWith(APP, ...args);
const sandboxWith = (exe, ...args) => execFileSync(process.execPath, [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8", env: { ...process.env, ...(exe ? { NOTIBLE_SANDBOX_EXE: exe } : {}) } });

async function attach(s, details) {
  owned.set(s.name, details.pid);
  s.pid = details.pid;
  s.browser = await chromium.connectOverCDP(details.cdp);
  s.page = s.browser.contexts()[0].pages()[0];
  rules.watch(s.page, s.label);
  tokens.watch(s.page);
  await s.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
}
/** Opens an app window. `exe`: another version of the app. */
async function open(label, { exe = APP } = {}) {
  const s = { label, name: `suite-${label.toLowerCase()}-${RUN}`, simple: SIMPLE, exe, old: exe === RELEASED_APP && exe !== APP };
  if (fs.existsSync(path.join(ROOT, s.name))) throw new Error(`sandbox ${s.name} already exists; not this run's`);
  s.root = path.join(ROOT, s.name);
  s.data = path.join(s.root, "data");
  s.db = path.join(s.data, "notible.db");
  owned.set(s.name, null);
  console.log("Sandbox", s.name);
  await attach(s, JSON.parse(sandboxWith(exe, "start", s.name, "--size", "1024x700")));
  devices.push(s);
  return s;
}
async function install(s, dir = plugin()) {
  // The released plugin keeps its key in the web view; that is what an update moves away.
  s.oldPlugin = dir === released();
  sandboxCli("pick", s.name, dir.split(path.sep).join("/"));
  const manifest = fs.readFileSync(path.join(dir, "plugin.json"), "utf8");
  await s.page.evaluate(async (manifest) => {
    const invoke = window.__TAURI_INTERNALS__.invoke, parsed = JSON.parse(manifest), picked = await invoke("pick_folder");
    await invoke("upsert_plugin_registry", { pluginId: parsed.id, version: parsed.version, source: "local-file", installPath: picked, manifest: JSON.stringify(parsed), verified: false });
    await invoke("grant_plugin_trust", { pluginId: parsed.id, version: parsed.version });
    await invoke("set_plugin_registry_state", { pluginId: parsed.id, version: parsed.version, pluginState: "active" });
  }, manifest);
  await reload(s);
}
async function reload(s) { await s.page.reload(); await s.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 }); }
/** A window with Sync installed and automatic sync off. */
async function device(label, { exe, dir, auto = false, before } = {}) {
  const s = await open(label, { exe });
  s.auto = auto;
  await before?.(s);
  await install(s, dir);
  await ui.open(s);
  await ui.auto(s, auto);
  return s;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(s) { for (let i = 0; i < 100 && alive(s.pid); i++) await sleep(100); }
/** Closes the app as a user does. */
async function quit(s) {
  await raw(s.page, "quit_app").catch(() => {});
  await s.browser.close().catch(() => {});
  await gone(s);
  if (alive(s.pid)) sandboxCli("stop", s.name, "--keep", "--pid", String(s.pid));
  else { // It ended: forget its pid, or the next start takes a new process with that number for it.
    const file = path.join(s.root, "state.json"), { port } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ port }));
    owned.set(s.name, null);
  }
  await sleep(1500); // WebView2's helpers still write
}
/** Ends the process tree without a word, as a crash or a power cut does. */
async function kill(s) { sandboxCli("stop", s.name, "--keep", "--pid", String(s.pid)); await s.browser.close().catch(() => {}); await gone(s); await sleep(800); }
async function start(s, exe = s.exe) {
  s.exe = exe;
  s.old = exe === RELEASED_APP && exe !== APP;
  await attach(s, JSON.parse(sandboxWith(exe, "start", s.name, "--reuse", "--size", "1024x700")));
}
const restart = async (s, exe) => { await quit(s); await start(s, exe); };

// --------------------------------------------------------- what a person does

const doc = (text) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const invoke = (s, command, args = {}) => rules.invoke(s.page, command, args);
const make = (s, type, title, content = doc(""), props = "{}", parentId = null) => invoke(s, "create_object", { type, title, content, props, parentId });
async function add(s, title, text) { const o = await make(s, "note", title); await sleep(5); await invoke(s, "update_object", { id: o.id, content: doc(text) }); return o.id; }
const edit = (s, id, text) => invoke(s, "update_object", { id, content: doc(text) });
const trash = (s, id) => invoke(s, "trash_object", { id });
const del = (s, id) => invoke(s, "delete_object", { id });
async function delForGood(s, id) { await trash(s, id); await del(s, id); }
async function many(s, n) { const ids = []; for (let i = 0; i < n; i++) ids.push(await add(s, `note ${i}`, `v1 of ${i}`)); return ids; }
/** The same rows on several devices, as if they had been in step long ago. */
async function seed(list, rows) { for (const s of list) await invoke(s, "sync_apply", { request: { cursor: (await raw(s.page, "sync_export")).cursor, objects: rows, relations: [], tombstones: [], relation_tombstones: [], plugin_data: [] } }); }
const rowIds = {};
const idOf = (name) => (rowIds[name] ??= randomUUID());
const row = (name, text, created, updated, type = "note") => ({ id: idOf(name), type, title: name, content: doc(text), props: "{}", created_at: created, updated_at: updated, archived_at: null, trashed_at: null, parent_id: null });

const all = (s) => rules.objects(s);
const get = async (s, id) => (await all(s)).find((o) => o.id === id);
const text = (o) => { try { return JSON.parse(o.content).content.map((p) => p.content?.[0]?.text ?? "").join("|"); } catch { return o?.content; } };
const textOf = async (s, id) => text(await get(s, id));
const copies = async (s) => (await all(s)).filter((o) => /\(conflict copy/.test(o.title)).map((o) => `${o.title.split(" (")[0]}:${text(o)}${o.trashed_at ? "[trash]" : ""}`).sort();
const norm = async (s) => JSON.stringify(rules.whole(await rules.snapshot(s)));
const same = async (label, ...list) => check(new Set(await Promise.all(list.map(async (s) => JSON.stringify(rules.shared(await rules.snapshot(s)))))).size === 1, `the same on ${list.map((s) => s.label).join(", ")}: ${label}`);
const deviceId = async (s) => (await raw(s.page, "sync_export")).deviceId;
async function until(label, test, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) { try { if ((last = await test())) return last; } catch (error) { last = error.message; } await sleep(400); }
  check(false, label, `last: ${JSON.stringify(last)?.slice(0, 300)}`);
  return null;
}

// Pictures
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const picture = async (s, ext = "png", bytes = PNG) => path.basename(await raw(s.page, "save_media", { dataBase64: bytes.toString("base64"), ext }));
const withPicture = (s, title, name) => make(s, "note", title, JSON.stringify({ type: "doc", content: [{ type: "image", attrs: { src: `media/${name}` } }] }));
const missingPictures = (s, names) => raw(s.page, "sync_media_missing", { filenames: names });

// ---------------------------------------------------------------- sync words

/** One sync; anything but "ok" is a failure. */
async function go(...list) { for (const s of list) { const r = await ui.sync(s); if (MISSING.test(r.text)) throw new Error(r.text.slice(0, 300)); if (r.state !== "ok") check(false, `${s.label} syncs`, `${r.problem}: ${r.text.slice(0, 300)}`); } }
/** One sync, whatever it says. */
async function run(s) { const r = await ui.sync(s); if (r.state !== "ok") info(`${s.label}: ${r.problem} ${r.text.slice(0, 160)}`); return r; }
/** The first device of a place. */
async function first(s, at, extra) {
  const problem = await ui.first(s, at, extra);
  if (problem) info(`${s.label} starts with: ${problem}`);
  s.key = await keyOf(s);
  await go(s);
}
/** Joins a place where `host` is. With a link on a server, else with the key. */
async function join(s, at, host, extra = {}) {
  const how = at.kind === "server" && !extra.workspaceKey ? { link: await ui.invite(host) } : { workspaceKey: extra.workspaceKey ?? host.key ?? await keyOf(host) };
  const problem = await ui.join(s, at, { ...how, ...extra });
  s.key = await keyOf(s);
  return problem;
}
/** Back to a place, or on to another one, with the key at hand. */
const move = async (s, at, workspaceKey = s.key, extra = {}) => ui.join(s, at, { workspaceKey, goFirst: true, ...extra });
async function keyOf(s) { const key = await ui.key(s); if (!SIMPLE) rules.noteKey(key); return key; }
/** N devices in step in one place. */
async function world(n = 2, { at, make: build = device, before } = {}) {
  const place = at ?? await newPlace();
  const list = await Promise.all("ABCDE".slice(0, n).split("").map((l) => build(l)));
  await before?.(...list);
  await first(list[0], place);
  for (const s of list.slice(1)) await join(s, place, list[0]);
  await go(...list.slice(1), list[0], ...list.slice(1));
  for (const s of list) s.device = await deviceId(s);
  return { at: place, list, a: list[0], b: list[1], c: list[2] };
}
const backup = async (s) => { const r = await raw(s.page, "backup_database"); await sleep(1100); return typeof r === "string" ? r : r.path; };
const restore = async (s, file) => { await raw(s.page, "restore_database", { backupPath: file }); await reload(s); };
const paused = async (s) => ["restored", "copied"].includes(await ui.problem(s));

/** Fails chosen commands of the app, as a broken disk or a locked record would. */
const intercept = (s, command, handler) => s.page.route(new RegExp(`ipc\\.localhost/${command}(\\?|$)`), async (route) => {
  const request = route.request();
  if (request.method() !== "POST") return route.continue();
  const change = await handler(JSON.parse(request.postData() || "{}"));
  if (!change) return route.continue();
  if (change.body) return route.continue({ postData: JSON.stringify(change.body) });
  return route.fulfill({ status: 200, headers: { "Tauri-Response": "error", "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Tauri-Response", "Content-Type": "application/json" }, body: JSON.stringify(change.error) });
});

// ----------------------------------------------------------------------- end

async function finish() {
  for (const close of closers) await close();
  for (const s of devices) {
    if (!s.page || s.page.isClosed()) continue;
    await tokens.forget(s.page).catch(() => {});
    await raw(s.page, "quit_app").catch(() => {});
    await s.browser.close().catch(() => {});
  }
  // WebView2 has to flush its profile, or the folder can't be deleted.
  for (const pid of owned.values()) if (pid) await gone({ pid });
  await sleep(1500);
  for (const [name, started] of owned) {
    let pid = started;
    try { pid ??= JSON.parse(fs.readFileSync(path.join(ROOT, name, "state.json"), "utf8")).pid; } catch { /* never launched */ }
    try { sandboxCli("stop", name, ...(pid ? ["--pid", String(pid)] : [])); } catch { /* not started */ }
  }
  if (tokens.pending()) console.log(`NOTE ${tokens.pending()} test pairing(s) stay in the system credential store: no window was open to remove them`);
  await server.stop().catch(() => {});
  for (const dir of [...folders, temp]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

/** Runs one scenario, then the common rules, then cleans up. */
async function scenario(body) {
  let broken = [];
  try {
    await body();
    if (options.rules) {
      broken = await rules.finish({
        devices: devices.filter((s) => s.page && !s.page.isClosed() && !s.left),
        places: [...(server.port ? [server.data] : []), ...folders],
        logs: [server.log],
        dirs: devices.map((s) => s.data),
        allow: options.allow, stopped: options.stopped,
      });
    }
  } catch (error) {
    check(false, "the scenario ran to the end", error.stack.slice(0, 1500));
    if (process.env.SUITE_SHOTS) for (const s of devices) await s.page?.screenshot({ path: path.join(process.env.SUITE_SHOTS, `${process.env.SUITE_CASE}-${s.label}.png`) }).catch(() => {});
  } finally { await finish().catch((error) => console.log(`NOTE cleaning up: ${error.message}`)); }
  const failed = failures.length + broken.length > 0;
  const { known } = options;
  if (!known) process.exit(failed ? 1 : 0);
  // Exactly the checks the known defect explains; its losses are in `allow`. Anything else is a new failure.
  const other = [...failures.filter((m) => !known.fails.includes(m)), ...broken.map((b) => `${b.rule}: ${b.detail}`), ...known.fails.filter((m) => !failures.includes(m)).map((m) => `this passes now: ${m}`)];
  if (!failed) console.log(`FAIL this scenario passes now; remove its "known" mark (${known.why})`);
  else if (other.length) console.log(`FAIL beside the known defect (${known.why}): ${other.join("; ").slice(0, 400)}`);
  else console.log(`KNOWN ${known.why}`);
  process.exit(failed && !other.length ? 3 : 1);
}

module.exports = {
  APP, AT, FOLDER, ID, RELEASED_APP, ROOT, RUN, SIMPLE, closers, devices, options, owned, repo, server, serverDir, temp, ui,
  add, all, attach, backup, check, copies, del, delForGood, device, deviceId, doc, edit, first, folderPlace, get, go, hashes, idOf, info, install, intercept, invoke, join, keyOf, kill, make, many, missingPictures, move, newPlace, norm, open, other, paused, picture, plugin, quit, raw, released, reload, restart, restore, row, run, same, sandboxCli, saved, scenario, seed, serverPlace, sleep, start, text, textOf, trash, until, withPicture, world,
};
