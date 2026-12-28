// Scenario (NO-383): two sandboxes sync through a real notible-server on
// loopback with its own self-signed certificate, pinned at pairing.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/sync-server.cjs
//
// Covers: moving A from a folder to the server and back, B moving from Drive
// (its default) by pasting A's "Add a device" link (key in the fragment),
// both directions, a conflict, plugin_data, the change feed waking B, offline
// with backoff and a server restart, a revoked device pairing again (its old
// snapshot never overrides the new one), a changed certificate, Disconnect,
// mDNS discovery over loopback, and that no token reaches the webview.
// SYNC_RESTORE=1 restores a pre-Sync backup. "same" restores a paired
// backup. "peer" also keeps another up-to-date device in the vault.
// "sequence" restores the early backup and then the newest paired one.
// SYNC_LAST=sole|peer|offline checks the last sync before Disconnect (NO-486)
// and that the snapshot left on the server is enough for the next device.
// SYNC_ROLLBACK=folder|server puts the place back to an older backup (NO-474).
// SYNC_RECOVERED=1 brings an older workspace back at startup: Sync pauses (NO-500).
// SYNC_COPY=old-folder|old-server copies A as 1.3.0 left it (Sync 0.5.2, no
// profile binding) and then updates both: B must pause, A must go on.
// SYNC_CRASH=1 forces a process-tree stop after pairing and Disconnect.
// SYNC_MIGRATE=1 starts with the 0.5.2 plugin, upgrades it, and exercises
// forced stops and downgrade. Only the disposable profiles created here run.
// SYNC_THEME=night|paper (default paper) and SYNC_SHOTS=<dir> for screenshots
// at SYNC_SIZE (default 1024x700). Needs a fresh `npm run sandbox:build` and
// the server's dependencies (services/notible-server `npm ci`).
const { execFileSync, spawn } = require("node:child_process");
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");

const ui = require("../sync-ui.cjs");
const { act, connected, left, panel, paused, problem, setAuto, setName, syncNow, tab, text } = ui;

const repo = path.resolve(__dirname, "../../..");
const serverDir = path.join(repo, "services/notible-server");
const pluginDir = path.join(repo, "plugins/notible-sync");
const ROOT = process.env.NOTIBLE_SANDBOX_ROOT || path.join(os.tmpdir(), "notible-sandboxes");
const RUN = `${process.pid.toString(36)}-${randomBytes(3).toString("hex")}`;
const folderPath = path.join(ROOT, ".shared", `codex-server-${RUN}`);
const exchange = path.join(folderPath, "Notible Sync");
const SIZE = process.env.SYNC_SIZE || "1024x700";
const SHOTS = process.env.SYNC_SHOTS;
const THEME = process.env.SYNC_THEME || "paper";
const pacing = process.env.SYNC_PACING === "1";
const owned = new Map();
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const sandboxCli = (...args) => execFileSync(process.execPath, [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const CREATE = { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ };
const doc = (text) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------ server

const temp = mkdtempSync(path.join(os.tmpdir(), "codex-notible-server-"));
const data = path.join(temp, "data");
const secret = path.join(temp, "admin-password");
writeFileSync(secret, randomBytes(18).toString("base64url"));
const ports = { sync: 0, admin: 0 };
const env = () => ({
  ...process.env,
  NOTIBLE_DATA: data,
  ...(pacing ? { NOTIBLE_REQUESTS_PER_MINUTE: "60" } : {}),
  NOTIBLE_HOST: "127.0.0.1",
  NOTIBLE_ADMIN_HOST: "127.0.0.1",
  NOTIBLE_PORT: String(ports.sync),
  NOTIBLE_ADMIN_PORT: String(ports.admin),
  NOTIBLE_DOMAIN: "127.0.0.1",
  NOTIBLE_BACKUP_DIR: path.join(temp, "backups"),
  NOTIBLE_BACKUP_TIME: "off",
  NOTIBLE_ADMIN_PASSWORD_FILE: secret,
  NOTIBLE_NAME: "Scenario server",
});
let child = null;
let fingerprint = null;

async function freePort() {
  const net = require("node:net");
  return new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
}

async function startServer() {
  child = spawn(process.execPath, ["src/main.ts"], { cwd: serverDir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 30000);
    const read = (chunk) => {
      out += chunk;
      for (const line of out.split("\n")) {
        try {
          const event = JSON.parse(line);
          if (event.event === "listening") {
            clearTimeout(timer);
            fingerprint = event.fingerprint;
            resolve(event);
          }
        } catch { /* partial line */ }
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", (chunk) => { out += chunk; });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}:\n${out}`)); });
  });
}

async function stopServer() {
  if (!child || child.exitCode !== null) return;
  const done = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await Promise.race([done, sleep(15000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
  child = null;
}

const cli = (...args) => JSON.parse(execFileSync(process.execPath, ["src/cli.ts", ...args], { cwd: serverDir, env: env(), encoding: "utf8" }));

// ------------------------------------------------------------------ sandboxes

async function open(name, reuse = false) {
  if (reuse && !owned.get(name)) throw new Error("Cannot restart an unowned sandbox");
  if (!reuse && existsSync(path.join(ROOT, name))) throw new Error(`sandbox ${name} already exists; not this run's, left alone`);
  console.log("Sandbox", name);
  owned.set(name, null);
  const info = JSON.parse(sandboxCli("start", name, "--size", SIZE, ...(reuse ? ["--reuse"] : [])));
  owned.set(name, info.pid);
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  tokens.watch(page);
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
  return { name, browser, page };
}

async function install({ name, page }, dir = pluginDir) {
  sandboxCli("pick", name, dir.split(path.sep).join("/"));
  const manifest = readFileSync(path.join(dir, "plugin.json"), "utf8");
  await page.evaluate(async ([manifest, theme]) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const picked = await invoke("pick_folder");
    const parsed = JSON.parse(manifest);
    await invoke("upsert_plugin_registry", { pluginId: parsed.id, version: parsed.version, source: "local-file", installPath: picked, manifest: JSON.stringify(parsed), verified: false });
    await invoke("grant_plugin_trust", { pluginId: parsed.id, version: parsed.version });
    await invoke("set_plugin_registry_state", { pluginId: parsed.id, version: parsed.version, pluginState: "active" });
    localStorage.setItem("notible-core-theme", theme);
  }, [manifest, THEME]);
  await page.reload();
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
}

const suite = require("../sync-suite/rules.cjs"); // NO-466: what must hold after every scenario
const tokens = require("../sync-tokens.cjs");
const invoke = suite.invoke;

async function shoot(page, file) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ mask: [page.locator("[data-secret], [data-field]")], path: path.join(SHOTS, `${SIZE}-${THEME}-${file}.png`) });
}

/** The dialog of Disconnect: Cancel first, the key within reach, and only then the real thing. */
async function disconnect(s) {
  const { page } = s;
  const key = await ui.key(s);
  await act(page, "openDisconnect");
  check(await page.evaluate(() => document.activeElement.id === "spage-cancel"), "destructive action is not the default");
  await page.evaluate(k => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true, value: async value => { window.__copyMatches = k === value; },
    });
  }, key);
  try {
    await act(page, "copy", "key");
    check(await page.evaluate(() => window.__copyMatches), "copy sends the current key to a stub clipboard");
  } finally {
    await page.evaluate(() => { delete navigator.clipboard.writeText; delete window.__copyMatches; });
  }
  // A key nobody confirmed saving is there without asking.
  if (!await page.locator("[data-dialog] [data-secret]").count()) await act(page, "toggleKey");
  check(await page.locator("[data-dialog] [data-secret]").textContent() === key, "dialog reveals the current key");
  await page.locator("#spage-cancel").click();
  check(await connected(s), "cancel keeps pairing");
  await ui.disconnect(s);
}
/** Connects, with the key of the devices already there. A device that syncs somewhere changes its place. */
async function connect(s, options) {
  await panel(s);
  if (await connected(s)) await ui.changePlace(s);
  const seen = await ui.setup(s, { role: "other", ...options });
  if (!options.stop) check(await connected(s), s.name.slice(0, 11) + " is connected", await text(s));
  return seen;
}
const pickShared = (s) => () => sandboxCli("pick", s.name, folderPath);

async function until(label, test, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { if ((last = await test())) return last; } catch (error) { last = error.message; }
    await sleep(500);
  }
  check(false, label, `last: ${JSON.stringify(last)}`);
  return null;
}

// ---- the page of Notible Sync 0.5.2, for the runs that update from it
async function legacyPanel({ page }) {
  if (await page.locator(".nsync").count()) return;
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
  await page.locator(".nsync").waitFor({ timeout: 15000 });
}
const legacyKey = ({ page }) => page.locator(".nsync-key code").last().textContent();
async function legacyStart(s) {
  await legacyPanel(s);
  await s.page.evaluate(() => {
    const auto = document.querySelector("#nsync-auto-toggle"), name = document.querySelector(".nsync-device-name");
    if (auto.checked) { auto.checked = false; auto.dispatchEvent(new Event("change", { bubbles: true })); }
    name.value = "Desk"; name.dispatchEvent(new Event("change", { bubbles: true }));
  });
  sandboxCli("pick", s.name, folderPath);
  await s.page.getByRole("button", { name: "Choose sync folder" }).click({ timeout: 10000 });
  await s.page.getByRole("button", { name: "Create a new key" }).click();
}
async function legacySync({ page }) {
  const now = page.getByRole("button", { name: "Synchronise now" });
  if (!await now.isVisible()) await page.getByText("Synchronise", { exact: true }).click({ timeout: 5000 });
  await now.click();
  await page.waitForFunction(() => ["ok", "error"].includes(document.querySelector(".nsync-status .status")?.dataset.state), null, { timeout: 60000 });
  return { state: await page.locator(".nsync-status .status").getAttribute("data-state") };
}
async function legacyConnect({ page }, address, code) {
  if (!await page.locator("#nsync-server-address").count()) await page.getByRole("button", { name: "Use own server" }).click();
  await page.locator("#nsync-server-address").fill(address);
  await page.locator("#nsync-server-code").fill(code);
  await page.getByRole("button", { name: "Check server" }).click();
  await page.locator(".nsync-fingerprint code").waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: "Pair this device" }).click();
  await page.locator(".nsync-server-rows").waitFor({ timeout: 30000 });
}

const title = async (page, id) => (await invoke(page, "get_object", { id }))?.title;
const content = async (page, id) => (await invoke(page, "get_object", { id }))?.content;

(async () => {
  let a;
  let b;
  let ownFolder = false;
  let responder = null;
  try {
    ports.sync = await freePort();
    ports.admin = await freePort();
    await startServer();
    const original = fingerprint;
    const origin = `https://127.0.0.1:${ports.sync}`;
    const vault = cli("user", "list")[0].vaults[0];
    check(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(original ?? ""), "server started with a self-signed certificate");

    if (existsSync(folderPath)) throw new Error(`${folderPath} already exists; not this run's`);
    mkdirSync(folderPath, { recursive: true });
    ownFolder = true;
    a = await open(`codex-srv-a-${RUN}`);
    b = await open(`codex-srv-b-${RUN}`);
    const restore = process.env.SYNC_RESTORE;
    const existingPeer = restore === "peer";
    const createOld = title => invoke(a.page, "create_object", { type: "note", title, content: doc("older"), props: "{}", parentId: null });
    let retained, backup;
    const gone = [];
    if (restore) {
      retained = await createOld("retained");
      for (let i = 0; i < 5; i++) gone.push(await createOld("gone " + i));
      backup = await invoke(a.page, "backup_database");
    }
    const migrate = process.env.SYNC_MIGRATE === "1";
    const oldCopy = /^old-(folder|server)$/.exec(process.env.SYNC_COPY ?? "")?.[1];
    if (migrate || oldCopy) {
      const legacy = path.join(temp, "legacy-sync");
      mkdirSync(path.join(legacy, "locales"), { recursive: true });
      for (const file of ["main.js", "plugin.json", "locales/pl.json"]) {
        writeFileSync(path.join(legacy, file), execFileSync("git", ["show", "dbd4833:plugins/notible-sync/" + file], { cwd: repo }));
      }
      await install(a, legacy);
    } else await install(a);
    const releasedB = process.env.SYNC_RELEASED_B === "1";
    const syncAny = (s) => (releasedB && s === b ? legacySync(s) : syncNow(s));
    if (releasedB) {
      const released = path.join(temp, "notible-sync");
      mkdirSync(path.join(released, "locales"), { recursive: true });
      for (const file of ["main.js", "plugin.json", "locales/pl.json"]) {
        writeFileSync(path.join(released, file), execFileSync("git", ["show", "dbd4833:plugins/notible-sync/" + file], { cwd: repo }));
      }
      await install(b, released);
    } else await install(b);
    const tables = path.join(repo, "plugins", "notible-tables");
    const missingPlugin = process.env.SYNC_MISSING_PLUGIN === "1";
    if (missingPlugin) await install(a, tables);

    // 1. A starts on a folder, with a key and some data.
    const vaultCode = () => cli("device", "pair", vault).code;
    if (migrate || oldCopy) await legacyStart(a);
    else {
      await ui.setup(a, { role: "first", place: "folder", folder: pickShared(a), name: "Desk" });
      await setAuto(a, false);
    }
    if (process.env.SYNC_RECOVER === "1") {
      const { DatabaseSync } = require("node:sqlite");
      const file = path.join(ROOT, a.name, "data", "sync-pairing.db");
      const originalKey = await ui.key(a);
      const db = new DatabaseSync(file);
      const saved = db.prepare("SELECT value FROM pairing").get().value;
      const damage = () => db.exec("UPDATE pairing SET value=x'010203'");
      async function recovery() {
        await a.page.reload();
        await a.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
        await panel(a);
        await a.page.locator("[data-problem=unreadable]").waitFor({ timeout: 10000 });
      }
      try {
        damage();
        await recovery();
        const reset = () => act(a.page, "openReset");
        await reset();
        await a.page.locator("#spage-cancel").click();
        check(db.prepare("SELECT length(value) AS size FROM pairing").get().size === 3, "cancel leaves damaged record alone");
        db.prepare("UPDATE pairing SET value=?").run(saved);
        await act(a.page, "retry");
        await a.page.locator(".spage-status").waitFor({ timeout: 10000 });
        await a.page.locator("[data-problem=unreadable]").waitFor({ state: "detached", timeout: 10000 });
        check(await ui.key(a) === originalKey, "retry retains the original key");
        damage();
        await recovery();
        db.prepare("UPDATE pairing SET value=?").run(saved);
        await reset();
        await act(a.page, "startOver");
        await a.page.locator("[data-problem=unreadable]").waitFor({ state: "detached", timeout: 10000 });
        check(await ui.key(a) === originalKey, "setup reopens a pairing that became readable");
        await a.page.locator(".core-settings-nav button", { hasText: /^Plugins$/ }).click();
        await a.page.locator(".core-plugin-index-row", { hasText: "Notible Sync" }).first().locator(".core-plugin-index-open").click({ timeout: 8000 });
        await a.page.locator(".core-plugins-detail-pane").getByRole("button", { name: "Remove", exact: true }).click({ timeout: 8000 });
        const dialog = a.page.locator(".core-remove-plugin-dialog");
        await dialog.getByRole("button", { name: "Show key" }).click({ timeout: 8000 });
        check(await dialog.locator("code").textContent() === originalKey, "removal dialog can reveal the saved workspace key");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        damage();
        await recovery();
        await reset();
        await act(a.page, "startOver");
        await left(a);
        check(!await connected(a), "confirmed reset returns to setup");
        damage();
        check(await invoke(a.page, "remove_plugin_registry", { pluginId: "notible.sync", version: null }) === 1, "uninstall succeeds with a damaged pairing");
      } finally { db.close(); }
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    const record = { pluginId: "example.probe", key: "shared:server" };
    await invoke(a.page, "plugin_data_request", { ...record, op: "set", expectedVersion: 0, value: "from A" });
    const n1 = await invoke(a.page, "create_object", { type: "note", title: "Made on A in a folder", content: doc("first"), props: "{}", parentId: null });
    const table = missingPlugin && await invoke(a.page, "create_object", {
      type: "table", title: "Travel costs", content: doc(""), props: "{}", parentId: null,
    });
    const trashCases = [];
    if (process.env.SYNC_FIRST_TRASH === "1") {
      for (const type of ["note", "task", "issue", "project"]) for (const action of ["trash", "trash-edit", "delete", "delete-edit"]) {
        const name = action.replace(/(-edit)?$/, suffix => "-" + type + suffix);
        trashCases.push(await invoke(a.page, "create_object", {
          type, title: name, content: doc(name), props: "{}", parentId: null,
        }));
      }
      const { cursor } = await invoke(b.page, "sync_export");
      await invoke(b.page, "sync_apply", { request: {
        cursor, objects: trashCases, relations: [], tombstones: [], relation_tombstones: [],
      } });
      for (const { id, title } of trashCases) {
        if (title.endsWith("-edit")) await invoke(b.page, "update_object", { id, content: doc(title + " draft") });
        await invoke(a.page, "trash_object", { id });
        if (title.startsWith("delete")) await invoke(a.page, "delete_object", { id });
      }
    }
    check((await (migrate || oldCopy ? legacySync : syncNow)(a)).state === "ok", "A synchronises through its folder first");
    const folderSnapshot = readdirSync(exchange).find((f) => /^device-.+\.json$/.test(f));
    async function checkCopy(kind) {
      // Only replace the databases of this run's disposable, stopped B.
      const { DatabaseSync, backup } = require("node:sqlite");
      const pid = owned.get(b.name);
      if (!pid) throw new Error("Missing sandbox owner");
      sandboxCli("stop", b.name, "--keep", "--pid", String(pid));
      await sleep(4000);
      for (const file of ["notible.db", "sync-pairing.db"]) {
        const source = new DatabaseSync(path.join(ROOT, a.name, "data", file), { readOnly: true });
        try { await backup(source, path.join(ROOT, b.name, "data", file)); }
        finally { source.close(); }
      }
      b = await open(b.name, true);
      await paused(b);
      await connectCopy(kind);
    }
    async function connectCopy(kind) {
      const sharedKey = await ui.key(a);
      await act(b.page, "connectAsNew");
      await left(b);
      const id = async s => (await invoke(s.page, "sync_export")).deviceId;
      check(await id(a) !== await id(b), "copied profile uses a distinct device id");
      await connect(b, kind === "folder" ? { place: "folder", folder: pickShared(b), workspaceKey: sharedKey }
        : { place: "server", address: origin, code: vaultCode(), workspaceKey: sharedKey });
      await setAuto(b, false);
      await syncNow(b);
      const create = (s, title) => invoke(s.page, "create_object", { type: "note", title, content: doc(title), props: "{}", parentId: null });
      const first = await create(a, "After copy A");
      const second = await create(b, "After copy B");
      for (const s of [a, b, a]) await syncNow(s);
      check(await title(a.page, second.id) === second.title && await title(b.page, first.id) === first.title, "copied profile syncs both ways over " + kind);
      process.exitCode = failures.length ? 1 : 0;
    }
    // NO-474: two computers with one device id, both updated from 1.3.0.
    async function checkOldCopy(kind) {
      const { DatabaseSync, backup } = require("node:sqlite");
      const settings = await a.page.evaluate(() => ({ ...localStorage }));
      for (const s of [a, b]) sandboxCli("stop", s.name, "--keep", "--pid", String(owned.get(s.name)));
      await sleep(4000); // WebView2 helpers outlive a forced stop, and a restart that meets them hangs
      const dir = (s, file) => path.join(ROOT, s.name, "data", file);
      const released = kind === "folder" && readFileSync(path.join(exchange, folderSnapshot)).toString("base64");
      const source = new DatabaseSync(dir(a, "notible.db"));
      source.exec("DELETE FROM sync_state WHERE key IN ('profile_binding','copied_device')");
      try { await backup(source, dir(b, "notible.db")); } finally { source.close(); }
      // 1.3.0 had no protected record; this run's B already opened the new plugin.
      const records = new DatabaseSync(dir(b, "sync-pairing.db"));
      records.exec("DROP TABLE IF EXISTS pairing");
      records.close();
      if (existsSync(dir(a, "sync-grants"))) cpSync(dir(a, "sync-grants"), dir(b, "sync-grants"), { recursive: true });
      a = await open(a.name, true);
      b = await open(b.name, true);
      // A forced stop can lose what the WebView hadn't written yet, so A gets its own back too.
      for (const s of [a, b]) await s.page.evaluate((all) => { for (const [k, v] of Object.entries(all)) localStorage.setItem(k, v); }, settings);
      const id = async (s) => (await invoke(s.page, "sync_export")).deviceId;
      check(await id(a) === await id(b), "the old copy shares A's device id");
      await install(a);
      await install(b);
      const ran = await syncNow(a);
      check(ran.state === "ok", "A syncs after the update, no false pause", ran.text);
      const unmarked = () => readFileSync(path.join(exchange, folderSnapshot)).toString("base64");
      const shared = () => readdirSync(exchange).filter((f) => /^device-/.test(f) && f !== folderSnapshot);
      const [ownFile] = kind === "folder" ? shared() : [];
      let first = true;
      if (kind === "folder") check(shared().length === 1 && unmarked() === released, "A has a marked file, and the one 0.5.2 wrote stays as it was", shared().join(", "));
      const own = () => kind === "folder" && readFileSync(path.join(exchange, ownFile)).toString("base64");
      let before = own();
      await invoke(b.page, "create_object", { type: "note", title: "Only on the copy", content: doc("x"), props: "{}", parentId: null });
      await panel(b);
      const isPaused = b.page.locator("[data-problem=copied]");
      // Its own automatic sync may have found it already.
      if (!await isPaused.count()) await act(b.page, "syncNow").catch(() => {});
      if (kind === "folder") {
        // Each copy has its own file; the marks decide which one pauses, and a run of the other changes nothing.
        first = await isPaused.waitFor({ timeout: 8000 }).then(() => true, () => false);
        if (!first) {
          check(shared().length === 2 && own() === before, "both copies' files are in the place");
          await act(a.page, "syncNow").catch(() => {});
          await paused(a);
          [a, b] = [b, a]; // from here on, "b" is the copy that paused
          before = own();
        }
      }
      await paused(b);
      check(own() === before, "the copy pauses and overwrites nothing");
      await shoot(b.page, "copied-" + kind);
      const still = await syncNow(a);
      check(still.state === "ok" && /nothing new to send/.test(still.text), "A's upload is still in place", still.text);
      await b.page.reload();
      await b.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
      await paused(b);
      check(true, "the pause survives a restart of the app's page");
      await connectCopy(kind);
      const { objects } = await invoke(a.page, "sync_export");
      check(objects.some((o) => o.title === "Only on the copy"), "the copy's own note reaches A");
      // NO-500: files under earlier names stay, the paused copy's too if it had sent one.
      if (kind === "folder") check(shared().length === (first ? 2 : 3) && unmarked() === released, "each device has its file and no other was removed", shared().join(", "));
      const last = await syncNow(a);
      check(last.state === "ok", "A never paused", last.text);
      process.exitCode = failures.length ? 1 : 0;
    }
    async function checkRecovered() {
      const { DatabaseSync, backup } = require("node:sqlite");
      await connect(b, { place: "folder", folder: pickShared(b), workspaceKey: await ui.key(a), name: "Laptop" });
      await setAuto(b, false);
      const make = (title) => invoke(b.page, "create_object", { type: "note", title, content: doc("x"), props: "{}", parentId: null });
      const [edited, deleted] = [await make("Before"), await make("Deleted since")];
      for (const s of [b, a, b]) await syncNow(s);
      const live = path.join(ROOT, b.name, "data", "notible.db");
      const old = path.join(temp, "older.db");
      const source = new DatabaseSync(live, { readOnly: true });
      try { await backup(source, old); } finally { source.close(); }
      await invoke(b.page, "update_object", { id: edited.id, title: "Newer", content: null, props: null });
      await invoke(b.page, "delete_object", { id: deleted.id });
      for (const s of [b, a, b]) await syncNow(s);
      check(await title(a.page, edited.id) === "Newer" && !await invoke(a.page, "get_object", { id: deleted.id }), "A has the newer state");
      const own = (await invoke(b.page, "sync_export")).deviceId;
      const [file] = readdirSync(exchange).filter((f) => f.startsWith("device-" + own));
      const sent = readFileSync(path.join(exchange, file)).toString("base64");
      sandboxCli("stop", b.name, "--keep", "--pid", String(owned.get(b.name)));
      await sleep(4000);
      cpSync(old, path.join(path.dirname(live), ".notible.db.restore-123.previous"));
      writeFileSync(live, "");
      b = await open(b.name, true);
      const notice = b.page.getByRole("alertdialog");
      await notice.getByRole("button").click();
      check(await title(b.page, edited.id) === "Before", "the older workspace came back");
      await paused(b);
      check(await b.page.locator("[data-act=toggleKey]").isVisible(), "Sync is paused and the key is kept");
      await shoot(b.page, "recovered");
      await connectCopy("folder");
      check(readFileSync(path.join(exchange, file)).toString("base64") === sent, "what B sent before is not overwritten");
      for (const s of [a, b]) check(await title(s.page, edited.id) === "Newer" && !await invoke(s.page, "get_object", { id: deleted.id }), "the newer note stays and the deleted one doesn't come back");
      process.exitCode = failures.length ? 1 : 0;
    }
    async function checkRollback(kind) {
      const workspaceKey = await ui.key(a);
      await connect(b, kind === "folder" ? { place: "folder", folder: pickShared(b), workspaceKey } : { place: "server", address: origin, code: vaultCode(), workspaceKey });
      await setAuto(b, false);
      const gone = await invoke(a.page, "create_object", { type: "note", title: "Deleted later", content: doc("x"), props: "{}", parentId: null });
      for (const s of [a, b, a, b]) await syncNow(s);
      check(await title(b.page, gone.id) === gone.title, "both devices have everything before the backup");
      const saved = path.join(temp, "older");
      const swap = async (from, to) => {
        if (kind === "server") await stopServer();
        if (kind === "server") { rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true, preserveTimestamps: true }); }
        else { mkdirSync(to, { recursive: true }); for (const f of readdirSync(from)) if (/^device-/.test(f)) cpSync(path.join(from, f), path.join(to, f), { preserveTimestamps: true }); }
        if (kind === "server") await startServer();
      };
      const live = kind === "server" ? data : exchange;
      await swap(live, saved);
      await invoke(a.page, "update_object", { id: n1.id, content: doc("newer text") });
      const added = await invoke(a.page, "create_object", { type: "note", title: "Added after the backup", content: doc("x"), props: "{}", parentId: null });
      await invoke(a.page, "trash_object", { id: gone.id });
      await invoke(a.page, "delete_object", { id: gone.id });
      check((await syncNow(a)).state === "ok", "A sends its newer work");
      const quiet = await syncNow(a);
      check(/nothing new to send/.test(quiet.text), "an unchanged workspace uploads nothing", quiet.text);
      await swap(saved, live);
      const again = await until("A reaches the place again", async () => { const r = await syncNow(a); return r.state === "ok" && r; }, 60000);
      // Back on the server, A may have sent it by itself before this click; B's copy below proves it either way.
      if (kind === "folder") check(!/nothing new to send/.test(again?.text ?? ""), "A sends its state again without a restart", again?.text);
      await syncNow(b);
      check(/newer text/.test(await content(b.page, n1.id)) && await title(b.page, added.id) === added.title, "B gets the newer text and note");
      await syncNow(a);
      const has = async (s) => (await invoke(s.page, "sync_export")).objects.some((o) => o.title.startsWith(gone.title) && !o.trashed_at);
      check(!await has(a) && !await has(b), "the old files bring no deleted note back");
      const settled = await syncNow(a);
      check(settled.state === "ok" && /nothing new to send/.test(settled.text), "and it settles", settled.text);
      process.exitCode = failures.length ? 1 : 0;
    }
    if (process.env.SYNC_COPY === "folder") return await checkCopy("folder");
    if (process.env.SYNC_RECOVERED) return await checkRecovered();
    if (oldCopy === "folder") return await checkOldCopy("folder");
    if (process.env.SYNC_ROLLBACK === "folder") return await checkRollback("folder");
    if (process.env.SYNC_MOVE === "1") await checkCopy("folder");
    const folderTime = statSync(path.join(exchange, folderSnapshot)).mtimeMs;

    // 2. Folder -> own server. The fingerprint shown is the server's; Core asks once.
    if (oldCopy === "server") {
      await legacyConnect(a, origin, vaultCode());
      await legacySync(a);
      return await checkOldCopy("server");
    }
    if (process.env.SYNC_DISCOVER !== "0" && !migrate) {
      try {
        const { advertise } = await import(pathToFileURL(path.join(serverDir, "src/mdns.ts")).href);
        const errors = [];
        responder = advertise({ name: "Scenario server", port: ports.sync, addresses: ["127.0.0.1"] }, (e) => errors.push(e), { interfaces: ["127.0.0.1"] });
        await sleep(300);
        await ui.changePlace(a);
        await act(a.page, "pickRole", "first");
        await a.page.locator("#spage-place-server").click({ force: true });
        await a.page.locator(".spage button[type=submit]").click();
        await act(a.page, "findServers");
        const found = a.page.locator(`[data-act=useServer][data-arg="${origin}"]`);
        const seen = await found.waitFor({ timeout: 8000 }).then(() => true, () => false);
        if (errors.length) console.log(`SKIP mDNS discovery: the loopback responder could not bind 5353 (${errors.join(", ")})`);
        else check(seen, "Find on this network lists the server announced over mDNS");
        if (seen) { await found.click(); check(await a.page.locator("[data-field=address]").inputValue() === origin, "and fills in its address"); }
        while (!await a.page.locator("[data-act=cancelSetup]").count()) await act(a.page, "back");
        await act(a.page, "cancelSetup");
        await a.page.locator(".spage-status").waitFor();
      } catch (error) {
        console.log(`SKIP mDNS discovery: ${error.message}`);
      }
    }
    const crash = migrate || process.env.SYNC_CRASH === "1";
    const key = () => ui.key(a);
    const before = crash && !migrate ? await key() : migrate ? await legacyKey(a) : null;
    if (!migrate) {
      const shown = await connect(a, { role: "first", place: "server", address: origin, code: vaultCode(), stop: "check" });
      check(shown === original, "the page shows the server's certificate fingerprint before pairing", `${shown} vs ${original}`);
      await shoot(a.page, "1-check-server");
      await a.page.locator("#spage-same").check({ force: true });
      for (const step of ["check", "notes"]) { await a.page.locator(`[data-k=step-${step}]`).waitFor(); await a.page.locator(".spage button[type=submit]").click(); }
      await ui.settled(a);
      await setAuto(a, false);
    }
    if (crash) {
      async function restart() {
        sandboxCli("stop", a.name, "--keep", "--pid", String(owned.get(a.name)));
        a = await open(a.name, true);
        await panel(a);
      }
      if (migrate) {
        check(await a.page.evaluate(k => JSON.stringify({ ...localStorage }).includes(k), before), "legacy key present before upgrade");
        await legacyConnect(a, origin, vaultCode());
        await install(a);
        await panel(a);
        check(await key() === before, "upgrade retains legacy key");
      }
      await restart();
      check(!!before && await key() === before, "same workspace key after a forced process-tree stop");
      check(await a.page.locator("#spage-tab-place", { hasText: "Scenario server" }).count() === 1, "server retained");
      check((await text(a)).includes("Desk"), "device retained");
      check(!await a.page.evaluate(k => JSON.stringify({ ...localStorage }).includes(k), before), "key absent from WebView storage");
      await panel(b);
      check(!await connected(b), "second profile has no pairing");
      check(await invoke(a.page, "sync_pairing_claim").then(() => false, () => true), "cannot reclaim capabilities");
      check(await invoke(a.page, "sync_pairing", { capability: "notible.sync", op: "read" }).then(() => false, () => true), "plugin ID cannot select a protected record");
      if (migrate) {
        await install(a, path.join(temp, "legacy-sync"));
        await legacyPanel(a);
        check(!await a.page.locator(".nsync-server-rows, .nsync-key code").count(), "0.5.2 cannot see the protected pairing");
        await install(a);
        await panel(a);
        check(await key() === before, "returning from 0.5.2 restores protected pairing");
      }
      await disconnect(a);
      await left(a);
      await restart();
      check(!await connected(a), "disconnect survives a forced stop");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    check(sandboxCli("dialogs", a.name).includes("approve\tNotible Sync"), "Core asked once before pairing");
    check(await a.page.locator("#spage-tab-place", { hasText: "Scenario server" }).count() === 1, "A is paired with the server");
    await until("A's first run on the server finishes", async () => (await ui.state(a)) === "ok" || (await syncNow(a)).state === "ok", 60000);
    check(existsSync(path.join(exchange, folderSnapshot)) && statSync(path.join(exchange, folderSnapshot)).mtimeMs === folderTime, "leaving the folder leaves its files as they were");
    check(await title(a.page, n1.id) === "Made on A in a folder", "A keeps its notes through the move");
    check(cli("device", "list").some((d) => d.name === "Desk" && !d.revoked), "the server has this device under its name");
    const stored = await a.page.evaluate(() => JSON.stringify({ ...localStorage }));
    check(!stored.includes("nts_d_"), "no device token in the webview's storage");
    await shoot(a.page, "2-connected");
    if (process.env.SYNC_MOVE === "1") {
      const stopped = await syncNow(b);
      check(stopped.problem === "moved" && /Desk/.test(stopped.text), "B pauses when A moves to the server", stopped.text);
      await act(b.page, "keepOldPlace");
      check((await syncNow(b)).state === "ok", "B can explicitly stay on the original folder");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (process.env.SYNC_LAST) {
      const mode = process.env.SYNC_LAST;
      const saved = await key();
      const join = async s => {
        await connect(s, { place: "server", address: origin, code: vaultCode(), workspaceKey: saved });
        await setAuto(s, false);
        await syncNow(s);
      };
      if (mode === "peer") await join(b);
      const note = await invoke(a.page, "create_object", { type: "note", title: "Final edit", content: doc("only here"), props: "{}", parentId: null });
      if (mode === "offline") await stopServer();
      await disconnect(a);
      if (mode === "offline") {
        const asked = a.page.locator("[data-problem=last-sync]");
        await asked.waitFor({ timeout: 25000 });
        check((await asked.innerText()).includes("Final edit"), "the question names what waits", await asked.innerText());
        await act(a.page, "dismissProblem");
        check(await ui.key(a) === saved, "cancel after failed sync keeps the key");
        await disconnect(a);
        await asked.waitFor({ timeout: 25000 });
        await act(a.page, "disconnect", "anyway");
      }
      await left(a);
      if (mode === "offline") check(await problem(a) === "still-listed", "and the page says the server may still list this device");
      check(await title(a.page, note.id) === note.title, "Disconnect keeps the last edit here");
      if (mode !== "offline") {
        if (mode === "peer") await syncNow(b);
        else await join(b);
        check(await title(b.page, note.id) === note.title && await title(b.page, n1.id) === n1.title, "B recovers the complete final snapshot");
        await invoke(a.page, "update_object", { id: note.id, content: doc("after leaving") });
        await invoke(a.page, "delete_object", { id: n1.id });
        await join(a);
        const { objects } = await invoke(a.page, "sync_export");
        check(objects.filter(o => o.title === note.title).length === 1 && /after leaving/.test(await content(a.page, note.id)), "rejoining keeps newer text exactly once");
        check(!objects.some(o => o.id === n1.id && !o.trashed_at), "rejoining does not resurrect a deletion");
      }
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (process.env.SYNC_COPY === "server") return await checkCopy("server");
    if (process.env.SYNC_ROLLBACK === "server") return await checkRollback("server");

    if (restore) {
      const early = backup;
      if (restore !== "1") backup = await invoke(a.page, "backup_database");
      await invoke(a.page, "update_object", { id: retained.id, content: doc("newer") });
      for (const { id } of gone) {
        await invoke(a.page, "trash_object", { id });
        await invoke(a.page, "delete_object", { id });
      }
      check((await syncNow(a)).state === "ok", "published newer data and deletions");
      const originalKey = await key();
      const prior = (await invoke(a.page, "sync_export")).deviceId;
      if (existingPeer) {
        await connect(b, { place: "server", address: origin, code: vaultCode(), workspaceKey: originalKey, name: "Laptop" });
        await setAuto(b, false);
        await until("B first run", async () => await ui.state(b) === "ok", 30000);
        const first = await invoke(b.page, "sync_export");
        check(first.objects.find(o => o.id === retained.id)?.content?.includes("newer")
          && !first.objects.some(o => gone.some(g => g.id === o.id)), "peer has current data before restore");
      }
      const blobs = path.join(data, "blobs");
      const files = () => readdirSync(blobs, { recursive: true }).filter(f => statSync(path.join(blobs, f)).isFile());
      const saved = files().map(f => [f, readFileSync(path.join(blobs, f))]);
      const intact = () => saved.length && saved.every(([f, bytes]) => existsSync(path.join(blobs, f)) && bytes.equals(readFileSync(path.join(blobs, f))));
      const restoreCopy = async copy => {
        await invoke(a.page, "restore_database", { backupPath: typeof copy === "string" ? copy : copy.path });
        await a.page.reload();
        await a.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
      };
      await setAuto(a, true);
      if (restore === "sequence") {
        backup = await invoke(a.page, "backup_database");
        await restoreCopy(early);
        await install(a);
        await paused(a);
        check(intact(), "early restore stays paused");
      }
      await restoreCopy(backup);
      if (restore === "1") await install(a);
      else {
        const restored = await invoke(a.page, "sync_export");
        check(restored.deviceId !== prior, "paired backup already has a fresh identity before connecting");
      }
      await paused(a);
      if (restore === "sequence") {
        check(/backup was restored/.test(await text(a)) && intact(), "latest backup still explains the pause and leaves the server untouched");
      }
      await invoke(a.page, "remove_plugin_registry", { pluginId: "notible.sync", version: null });
      await install(a);
      await paused(a);
      sandboxCli("stop", a.name, "--keep", "--pid", String(owned.get(a.name)));
      a = await open(a.name, true);
      await paused(a);
      await act(a.page, "toggleKey");
      check(await a.page.locator(".spage [data-secret]").textContent() === originalKey, "old key recoverable after reinstall and restart");
      await sleep(11000); // beyond the normal automatic startup sync
      check(intact() && files().length === saved.length && await problem(a) === "restored", "no upload while paused");
      await act(a.page, "connectAsNew");
      await left(a);
      await connect(a, { place: "server", address: origin, code: vaultCode(), name: "Restored" });
      await setAuto(a, false);
      await until("restored device sync", async () => await ui.state(a) === "ok", 30000);
      check((await invoke(a.page, "sync_export")).deviceId !== prior, "new local device identity");
      check(intact() && cli("device", "list").filter(d => !d.revoked).length === (existingPeer ? 3 : 2), "old server upload retained alongside new device");
      if (existingPeer) {
        check((await syncNow(b)).state === "ok", "existing peer syncs after restore");
        return await checkRestoreResult();
      }
    }

    // 3. "Add a device" on A: link with the key after #, and a QR code.
    await panel(a);
    const link = await ui.invite(a);
    check(/^notible:\/\/pair\?u=.+&fp=sha256:[0-9A-F:]+&c=[A-Z0-9-]+#k=[0-9A-Z-]+$/.test(link), "Add a device makes a notible://pair link with the key in its fragment", link?.replace(/#k=.*/, "#k=…"));
    check(await a.page.locator(".spage-qr").count() === 1, "and draws its QR code");
    await shoot(a.page, "3-add-a-device");
    await ui.closeDialog(a);

    // 4. B moves from Drive (its default) with local data; a cancelled confirm pairs nothing.
    const n2 = await invoke(b.page, "create_object", { type: "note", title: "Made on B before the server", content: doc("b local"), props: "{}", parentId: null });
    const sharedOpen = process.env.SYNC_OPEN_NOTE === "1";
    if (sharedOpen) {
      const { cursor } = await invoke(b.page, "sync_export");
      await invoke(b.page, "sync_apply", { request: {
        cursor, objects: [{ ...n1, content: doc("local variant"), title: "Shared draft" }],
        relations: [], tombstones: [], relation_tombstones: [],
      } });
      await b.page.reload();
      await b.page.getByText("Shared draft", { exact: true }).first().click();
      await panel(b);
    }
    sandboxCli("dialogs", b.name, "cancel");
    const differentKey = process.env.SYNC_DIFFERENT_KEY === "1";
    if (releasedB) { /* on its own, older page */ } else if (differentKey) {
      // B already syncs, alone and with a key of its own.
      const own = path.join(folderPath, "own-of-b");
      mkdirSync(own);
      sandboxCli("dialogs", b.name, "approve");
      await ui.setup(b, { role: "first", place: "folder", folder: () => sandboxCli("pick", b.name, own) });
      await setAuto(b, false);
      sandboxCli("dialogs", b.name, "cancel");
    } else {
      await panel(b);
      await act(b.page, "pickRole", "other");
      await act(b.page, "pickVia", "code");
      await b.page.locator("[data-field=address]").fill(origin);
      await b.page.locator("[data-field=code]").fill(new URL(link).searchParams.get("c"));
      check(await b.page.locator(".spage button[type=submit]").isDisabled(), "no going on, and no code used up, without the key");
      const field = b.page.locator("[data-field=key]");
      await field.fill("A".repeat(52));
      check((await text(b)).includes("52 / 52"), "the page counts the characters of the key");
      await field.fill("");
      await shoot(b.page, "join");
      while (!await b.page.locator("[data-k=start]").count()) await act(b.page, "back");
    }
    const go = () => b.page.locator(".spage button[type=submit]").click();
    const approveKey = async () => {
      await b.page.locator("[data-problem=other-key]").waitFor({ timeout: 9000 });
      check(/old key opens the data in your old place/.test(await text(b)), "key change requires explicit consent", await text(b));
      await act(b.page, "connectWithServerKey");
    };
    if (!releasedB) {
    await connect(b, { place: "server", link, stop: "notes" });
    check(await b.page.getByText("The server's certificate matches your link.").isVisible(), "B checks the fingerprint against the link");
    await shoot(b.page, "4-pair-from-link");
    await b.page.locator("#spage-name").fill("Laptop");
    await go();
    if (differentKey) await approveKey();
    await b.page.locator("[data-problem]:not([data-problem=other-key])").waitFor({ timeout: 25000 });
    check(!await connected(b), "a cancelled confirmation pairs nothing", await text(b));
    }
    sandboxCli("dialogs", b.name, "approve");
    const brokenImages = process.env.SYNC_IMAGES === "1";
    const goodImages = [];
    if (pacing || brokenImages) {
      await invoke(b.page, "set_media_sharing", { allowed: true });
      const refs = [];
      for (let i = 0; i < (brokenImages ? 3 : 85); i++) {
        const filename = require("node:crypto").randomUUID() + ".png";
        await invoke(b.page, "sync_media_write", { filename, dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" });
        goodImages.push(filename);
        refs.push("![](media/" + filename + ")");
      }
      if (brokenImages) for (const ext of ["png", "svg"]) refs.push("![](media/" + require("node:crypto").randomUUID() + "." + ext + ")");
      await invoke(b.page, "update_object", { id: n2.id, content: doc(refs.join(" ")) });
    }
    if (releasedB) {
      await legacyPanel(b);
      await legacyConnect(b, "", link);
      for (const s of [b, a, b]) check((await syncAny(s)).state === "ok", "an older Notible Sync and this one take each other's files");
      check(await title(b.page, n1.id) === n1.title && await title(a.page, n2.id) === n2.title, "notes go both ways between the versions");
      if (!trashCases.length) { process.exitCode = failures.length ? 1 : 0; return; }
    } else {
    await go();
    if (differentKey) await approveKey();
    await b.page.locator(".spage-status").waitFor({ timeout: 40000 });
    check(true, "B pairs with the link (code used once)");
    if (!pacing) { await b.page.waitForFunction(() => document.querySelector(".spage-status")?.dataset.tone !== "busy", null, { timeout: 120000 }); }
    await ui.keySaved(b);
    check(await ui.key(b) !== "", "B took the encryption key from the link");
    await setAuto(b, false);
    }
    if (pacing) {
      await until("image count and retry countdown", async () => /\d+ of 85.*go on in \d+ s/i.test(await text(b)), 15000);
      await shoot(b.page, "waiting");
      const start = Date.now();
      await disconnect(b);
      await b.page.locator("[data-problem=last-sync]").waitFor({ timeout: 25000 });
      check(Date.now() - start >= 14000, "Disconnect waits for the final sync before asking");
      await act(b.page, "disconnect", "anyway");
      await left(b);
      check(!!await title(b.page, n2.id), "disconnect during pacing keeps local notes after confirmation");
      if (cli("device", "list").some(d => d.name === "Laptop" && !d.revoked)) {
        check(await problem(b) === "still-listed", "unconfirmed leave points to the server panel");
      }
      for (let i = 0; i < 6; i++) {
        await setAuto(a, true);
        await sleep(100);
        await setAuto(a, false);
      }
      const resumed = Date.now();
      check((await syncNow(a)).state === "ok" && Date.now() - resumed < 5000, "repeated auto toggles do not stall manual sync");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (sharedOpen) {
      await until("first transfer deferred", async () => (await ui.state(b)) === "error", 10000);
      const message = await text(b);
      check(await problem(b) === "note-open" && /Shared draft/.test(message), "first transfer names the open note and explains how to retry");
      await b.page.getByText("Made on B before the server", { exact: true }).first().click();
      await b.page.locator(".spage").waitFor({ state: "detached" });
      await panel(b);
      check((await syncNow(b)).state === "ok", "opening another note unblocks the transfer");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (brokenImages) {
      const result = await syncNow(b);
      check(result.state === "error" && result.text.includes(n2.title) && /kind of image can't be synced/.test(result.text) && /missing/.test(result.text), "B names the note and both unavailable images", result.text);
      const received = await syncNow(a);
      check(received.state === "error" && received.text.includes(n2.title), "A receives the note with a warning", received.text);
      check((await invoke(a.page, "sync_media_missing", { filenames: goodImages })).length === 0, "A receives all available pictures");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (missingPlugin) {
      const waiting = await syncNow(b);
      check(waiting.state === "error" && /Travel costs/.test(waiting.text) && /Notible Tables/.test(waiting.text), "B names the pending table and plugin", waiting.text);
      await syncNow(a);
      check(/b local/.test(await content(a.page, n2.id)), "B sends its note despite missing Tables");
      await install(b, tables);
      check((await syncNow(b)).state === "ok", "installing Tables clears the warning");
      check((await invoke(b.page, "get_object", { id: table.id }))?.title === "Travel costs", "B receives the pending table");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (!releasedB) await until("B's first run", async () => (await ui.state(b)) === "ok" || (await syncNow(b)).state === "ok", 60000);
    if (restore) return await checkRestoreResult();
    async function checkRestoreResult() {
      const { objects } = await invoke(b.page, "sync_export");
      check(objects.find(o => o.id === retained.id)?.content?.includes("newer"), "peer receives newer text");
      const returned = objects.filter(o => gone.some(n => n.id === o.id) && !o.trashed_at);
      check(!returned.length, "deleted notes stay deleted", returned.length + " of 5 reappeared");
      const copies = objects.filter(o => !gone.some(n => n.id === o.id) && o.id !== retained.id && o.content?.includes("older"));
      console.log("Copies with older text on peer:", copies.length, "from deleted notes:", copies.filter(o => o.title.startsWith("gone ")).length);
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    check(await until("A's note reaches B", async () => (await title(b.page, n1.id)) === "Made on A in a folder"), "A → B through the server");
    check((await invoke(b.page, "plugin_data_request", { ...record, op: "get" }))?.value === "from A", "plugin_data arrived on B");
    await syncNow(a);
    check(await title(a.page, n2.id) === "Made on B before the server", "B's Drive-era note reaches A (B → A)");
    if (process.env.SYNC_ORDINARY === "1") {
      for (const [writer, other] of [[a, b], [b, a]]) {
        const note = await invoke(writer.page, "create_object", {
          type: "note", title: "Ordinary", content: doc("start"), props: "{}", parentId: null,
        });
        await invoke(writer.page, "update_object", { id: note.id, content: doc("already sent") });
        for (const s of [writer, other]) check((await syncNow(s)).state === "ok", "publish and receive the edit");
        check(await content(other.page, note.id) === doc("already sent"), "deleting device received the edit");
        await invoke(other.page, "trash_object", { id: note.id });
        await invoke(other.page, "delete_object", { id: note.id });
        for (const s of [other, writer, other, writer]) check((await syncNow(s)).state === "ok", "sync after deletion");
        for (const s of [writer, other]) {
          const { objects } = await invoke(s.page, "sync_export");
          check(!objects.some(o => o.id === note.id || o.content === doc("already sent")), "ordinary deletion leaves no copy on " + s.name);
        }
      }
      const trashed = await invoke(a.page, "create_object", {
        type: "note", title: "Trash on both", content: doc("start"), props: "{}", parentId: null,
      });
      await invoke(a.page, "update_object", { id: trashed.id, content: doc("shared before trash") });
      for (const s of [a, b, a]) check((await syncNow(s)).state === "ok", "share the note before trashing");
      for (const s of [a, b]) await invoke(s.page, "trash_object", { id: trashed.id });
      await invoke(b.page, "delete_object", { id: trashed.id });
      for (const s of [b, a, b]) check((await syncNow(s)).state === "ok", "sync after emptying Trash");
      for (const s of [a, b]) {
        const { objects } = await invoke(s.page, "sync_export");
        check(!objects.some(o => o.id === trashed.id || o.content === doc("shared before trash")), "trash alone creates no live copy");
      }
      const draft = await invoke(a.page, "create_object", {
        type: "note", title: "Local edit", content: doc("first version"), props: "{}", parentId: null,
      });
      for (const s of [a, b, a]) check((await syncNow(s)).state === "ok", "establish a shared base");
      await invoke(a.page, "update_object", { id: draft.id, content: doc("unsent draft") });
      await invoke(b.page, "trash_object", { id: draft.id });
      await invoke(b.page, "delete_object", { id: draft.id });
      for (const s of [b, a, b, a]) check((await syncNow(s)).state === "ok", "sync after an unsent edit");
      for (const s of [a, b]) {
        const { objects } = await invoke(s.page, "sync_export");
        check(!objects.some(o => o.id === draft.id) &&
          objects.filter(o => o.content === doc("unsent draft") && o.title.includes("(conflict copy")).length === 1,
          "an edit after the last upload survives exactly once on " + s.name);
      }
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (trashCases.length) {
      for (const s of [b, a, b, a]) check((await syncAny(s)).state === "ok", "repeat sync succeeds");
      for (const s of [a, b]) {
        const { objects } = await invoke(s.page, "sync_export");
        for (const { id, title } of trashCases) {
          const row = objects.find(o => o.id === id);
          check(title.startsWith("trash") ? row?.trashed_at != null && row.content === doc(title) : !row, title + " preserves the intended deletion state");
        }
        const copies = objects.filter(o => o.title.includes("(conflict copy"));
        const edited = trashCases.filter(o => o.title.endsWith("-edit"));
        // The released 0.5.2 keeps such an edit twice when the item was trashed, and only a
        // note's when it was deleted for good: it drops the others before it ever sends
        // them, so no newer device can bring them back (NO-466).
        const owed = releasedB ? edited.filter((o) => o.title.startsWith("trash") || o.type === "note") : edited;
        if (releasedB) console.log("NOTE the released B loses the unsent edits of:", edited.filter((o) => !owed.includes(o) && !copies.some((c) => c.content === doc(o.title + " draft"))).map((o) => o.title).join(", "));
        check((releasedB || copies.length === edited.length) && owed.every(
          draft => copies.some(o => o.type === draft.type && o.content === doc(draft.title + " draft") && o.trashed_at == null)
        ), "each unseen edit survives once in its original type and unchanged items get no copies");
      }
      process.exitCode = failures.length ? 1 : 0;
      return;
    }

    if (differentKey) {
      check(await ui.key(b) === new URLSearchParams(new URL(link).hash.slice(1)).get("k"), "confirmed key is active");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }

    // 5. Both edit one note: B keeps both versions and says so.
    await invoke(a.page, "update_object", { id: n1.id, content: doc("A's edit") });
    await invoke(b.page, "update_object", { id: n1.id, content: doc("B's edit") });
    await syncNow(a);
    await syncNow(b);
    const notice = b.page.locator(".core-plugin-notice", { hasText: /./ }).first();
    check(await notice.waitFor({ timeout: 10000 }).then(() => true, () => false), "B shows a merge notice for the conflict");
    const all = JSON.stringify(await invoke(b.page, "list_objects", {}).catch(() => []));
    check(/A's edit/.test(await content(b.page, n1.id)) || /A's edit/.test(all), "A's conflicting edit is kept on B");

    // 6. The change feed wakes B without a click.
    await setAuto(b, true);
    await sleep(2000);
    await invoke(a.page, "update_object", { id: n1.id, title: "Feed edit" });
    await syncNow(a);
    check(await until("B pulls by itself", async () => (await title(b.page, n1.id)) === "Feed edit", 30000), "the change feed brings A's edit to B within seconds");
    await setAuto(b, false);

    // 7. Offline: work goes on, waits, and goes out by itself after the server is back.
    await setAuto(a, true);
    await stopServer();
    await invoke(a.page, "update_object", { id: n2.id, title: "Edited offline" });
    // What the app's own save sends; a raw invoke does not.
    await a.page.evaluate(() => window.dispatchEvent(new Event("notible:workspace-changed")));
    const offline = await syncNow(a);
    check(offline.problem === "offline", "offline sync says the server is unreachable", offline.text);
    check(/Some changes are waiting/.test(await text(a)), "the page says that changes wait to be sent", await text(a));
    await shoot(a.page, "5-offline");
    await sleep(6000);
    await startServer();
    check(fingerprint === original, "a restart keeps the certificate");
    check(await until("A sends what waited after the restart", async () => (await ui.state(a)) === "ok" && !/changes are waiting/.test(await text(a)), 90000), "after the restart A sends its offline edit by itself (backoff)");
    await setAuto(a, false);
    await syncNow(b);
    check(await title(b.page, n2.id) === "Edited offline", "the offline edit reaches B");

    // 8. A revoked device: a clear message, then pairing again starts a fresh feed.
    const bDevice = cli("device", "list").find((d) => d.name === "Laptop" && d.revoked == null);
    cli("device", "revoke", bDevice.id);
    const revoked = await syncNow(b);
    check(revoked.problem === "removed", "B says it was removed from the server", revoked.text);
    await shoot(b.page, "6-revoked");
    await act(b.page, "connectAgain");
    await ui.setup(b, { role: "other", place: "server", address: origin, code: vaultCode(), again: true });
    await until("B's run after pairing again", async () => (await ui.state(b)) === "ok" || (await syncNow(b)).state === "ok", 60000);
    await invoke(b.page, "update_object", { id: n1.id, content: doc("B after re-pair") });
    check((await syncNow(b)).state === "ok", "B syncs after pairing again");
    await syncNow(a);
    check(/B after re-pair/.test(await content(a.page, n1.id)), "A takes B's newest file, not the one left by its old pairing");
    await syncNow(a);
    check(/B after re-pair/.test(await content(a.page, n1.id)), "and keeps it on the next run");

    // 9. A changed certificate stops sync with a clear message; the right one resumes it.
    await stopServer();
    const certFile = path.join(data, "tls", "self-signed.json");
    renameSync(certFile, `${certFile}.kept`);
    await startServer();
    check(fingerprint !== original, "the server now has a different certificate");
    await setAuto(a, true);
    const changed = await syncNow(a);
    check(changed.problem === "certificate", "A refuses the changed certificate and says why", changed.text);
    await sleep(6500);
    check((await syncNow(a)).state === "error", "manual retry still refuses the wrong certificate");
    await shoot(a.page, "7-certificate-changed");
    await stopServer();
    rmSync(certFile);
    renameSync(`${certFile}.kept`, certFile);
    await startServer();
    check(await until("automatic certificate recovery", async () => await ui.state(a) === "ok", 70000), "A resumes automatically with the original certificate");
    await setAuto(a, false);
    await tab(a, "place");
    await act(a.page, "retry");
    await sleep(1500);
    check(await until("ok again", async () => await ui.state(a) === "ok"), "Check connection accepts the original certificate again");
    check((await syncNow(a)).state === "ok", "and sync resumes");

    // 10. Disconnect: the device leaves the server; back to a folder without loss.
    await panel(a);
    const recovery = await ui.key(a);
    await disconnect(a);
    await left(a);
    const aDevice = cli("device", "list").find((d) => d.name === "Desk");
    check(aDevice?.revoked != null, "Disconnect removed A from the server");
    await ui.setup(a, { role: "other", place: "folder", folder: pickShared(a), workspaceKey: recovery });
    // Only A's own snapshot is in this folder, so NO-481's question comes up.
    check(await problem(a) === "empty", "a folder with nobody else's notes is named before anything is sent", await text(a));
    await act(a.page, "goFirst");
    await ui.settled(a);
    check((await syncNow(a)).state === "ok", "A synchronises through the folder again");
    check(statSync(path.join(exchange, folderSnapshot)).mtimeMs > folderTime, "the folder has A's current snapshot");
    for (const id of [n1.id, n2.id]) check(Boolean(await title(a.page, id)), `A still has ${id.slice(0, 8)} after moving back`);
  } catch (error) {
    check(false, "scenario ran to the end", error.stack);
  } finally {
    responder?.stop();
    if (process.env.SUITE_RULES && !failures.length) {
      const broken = await suite.atEnd({ a, b }, { ROOT, places: [data, ...(ownFolder ? [folderPath] : [])] }).catch((error) => [{ rule: error.message }]);
      if (broken.length) { failures.push(...broken); process.exitCode = 1; }
    }
    for (const s of [a, b]) {
      if (!s) continue;
      await tokens.forget(s.page).catch(() => {});
      await invoke(s.page, "quit_app").catch(() => {});
      await s.browser.close().catch(() => {});
    }
    // Let WebView2 flush its profile before sandbox cleanup (NO-445).
    for (const pid of owned.values()) {
      if (!pid) continue;
      for (let i = 0; i < 50; i++) {
        try { process.kill(pid, 0); } catch { break; }
        await sleep(100);
      }
    }
    for (const [name, started] of owned) {
      let pid = started;
      try { pid ??= JSON.parse(readFileSync(path.join(ROOT, name, "state.json"), "utf8")).pid; } catch { /* never launched */ }
      try { sandboxCli("stop", name, ...(pid ? ["--pid", String(pid)] : [])); } catch { /* not started */ }
    }
    await stopServer().catch(() => {});
    if (ownFolder) rmSync(folderPath, { recursive: true, force: true });
    rmSync(temp, { recursive: true, force: true });
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
