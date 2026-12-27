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

const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);

async function panel({ page }) {
  if (await page.locator(".nsync").count()) return;
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
  await page.locator(".nsync").waitFor({ timeout: 15000 });
}

/** Turn automatic sync on or off through the panel's own switch. */
async function setAuto(s, on) {
  await panel(s);
  await s.page.evaluate((on) => {
    const input = document.querySelector("#nsync-auto-toggle");
    if (input.checked !== on) { input.checked = on; input.dispatchEvent(new Event("change", { bubbles: true })); }
  }, on);
}

const state = (page) => page.evaluate(() => document.querySelector(".nsync-status .status")?.dataset.state ?? "");

/** "Synchronise now"; waits for that run to finish and returns its status. */
async function syncNow(s) {
  const { page } = s;
  await panel(s);
  const now = page.getByRole("button", { name: "Synchronise now" });
  if (!await now.isVisible()) await page.getByText("Synchronise", { exact: true }).click({ timeout: 5000 });
  await now.waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelector(".nsync-status .status")?.dataset.state !== "busy", null, { timeout: 120000 });
  await page.evaluate(() => {
    window.__sawBusy = false;
    const el = document.querySelector(".nsync-status .status");
    window.__busyWatch?.disconnect();
    window.__busyWatch = new MutationObserver(() => { if (el.dataset.state === "busy") window.__sawBusy = true; });
    window.__busyWatch.observe(el, { attributes: true });
  });
  await now.click();
  await page.waitForFunction(() => window.__sawBusy && ["ok", "error"].includes(document.querySelector(".nsync-status .status")?.dataset.state), null, { timeout: 120000 });
  return { state: await state(page), text: await page.locator(".nsync-status .status").innerText() };
}

// In one step: the panel can repaint in between, and that empties the field.
async function useKey({ page }, key) {
  await page.locator("#nsync-pairing-key").waitFor();
  await page.evaluate((key) => {
    document.querySelector("#nsync-pairing-key").value = key;
    [...document.querySelectorAll(".nsync button")].find((button) => button.textContent === "Use this key").click();
  }, key);
}

const serverRow = (page, label) => page.evaluate((label) => {
  for (const row of document.querySelectorAll(".nsync-server-row")) {
    if (row.querySelector(".nsync-server-row__label")?.textContent === label) return row.querySelector(".nsync-server-row__value")?.textContent ?? "";
  }
  return null;
}, label);

async function shoot(page, file) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.querySelector(".nsync-server-step")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  await page.screenshot({ mask: [page.locator(".nsync-key, .nsync-invite, .nsync-server input")], path: path.join(SHOTS, `${SIZE}-${THEME}-${file}.png`) });
}

async function setName({ page }, name) {
  await page.evaluate((name) => {
    const input = document.querySelector(".nsync-device-name");
    input.value = name;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, name);
}

/** Fill "Own server" and check the server; returns the fingerprint shown. */
async function checkServer(s, address, code) {
  const { page } = s;
  await panel(s);
  if (!await page.locator("#nsync-server-address").count()) await page.getByRole("button", { name: "Use own server" }).click();
  await page.locator("#nsync-server-address").fill(address);
  await page.locator("#nsync-server-code").fill(code);
  await page.getByRole("button", { name: "Check server" }).click();
  await page.locator(".nsync-fingerprint code, .nsync-server > .nsync-error:not(:empty)").first().waitFor({ timeout: 20000 });
  return page.locator(".nsync-fingerprint code").textContent().catch(() => null);
}

async function disconnect({ page }) {
  const button = name => page.getByRole("button", { name, exact: true });
  const key = await page.locator(".nsync-key code").last().textContent();
  await button("Disconnect").click();
  await button("Disconnect and remove key").waitFor({ timeout: 10000 });
  check(!await button("Disconnect and remove key").evaluate(el => el === document.activeElement), "destructive action is not the default");
  await page.evaluate(k => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true, value: async value => { window.__copyMatches = k === value; },
    });
  }, key);
  try {
    await button("Copy key").click();
    check(await page.evaluate(() => window.__copyMatches), "copy sends the current key to a stub clipboard");
  } finally {
    await page.evaluate(() => { delete navigator.clipboard.writeText; delete window.__copyMatches; });
  }
  await button("Show key").click();
  check(await page.locator("code:visible").evaluateAll((nodes, k) => nodes.some(n => n.textContent === k), key), "dialog reveals the current key");
  await button("Cancel").click();
  check(await page.locator(".nsync-server-rows").count() === 1, "cancel keeps pairing");
  await button("Disconnect").click();
  await button("Disconnect and remove key").click();
}

async function pairNow(s) {
  await s.page.getByRole("button", { name: "Pair this device" }).click();
  await s.page.waitForFunction(() => document.querySelector(".nsync-server-rows") || document.querySelector(".nsync-server .nsync-error")?.textContent, null, { timeout: 30000 });
}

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
    if (process.env.SYNC_RELEASED_B === "1") {
      const released = path.join(temp, "notible-sync");
      mkdirSync(path.join(released, "locales"), { recursive: true });
      for (const file of ["main.js", "plugin.json", "locales/pl.json"]) {
        writeFileSync(path.join(released, file), execFileSync("git", ["show", "fde1ac0:plugins/notible-sync/" + file], { cwd: repo }));
      }
      await install(b, released);
    } else await install(b);
    const tables = path.join(repo, "plugins", "notible-tables");
    const missingPlugin = process.env.SYNC_MISSING_PLUGIN === "1";
    if (missingPlugin) await install(a, tables);
    for (const s of [a, b]) await setAuto(s, false);
    await setName(a, "Desk");
    await setName(b, "Laptop");

    // 1. A starts on a folder, with a key and some data.
    sandboxCli("pick", a.name, folderPath);
    await a.page.getByRole("button", { name: "Choose sync folder" }).click({ timeout: 10000 });
    await a.page.getByRole("button", { name: "Create a new key" }).click();
    if (process.env.SYNC_RECOVER === "1") {
      const { DatabaseSync } = require("node:sqlite");
      const file = path.join(ROOT, a.name, "data", "sync-pairing.db");
      const originalKey = await a.page.locator(".nsync-key code").last().textContent();
      const db = new DatabaseSync(file);
      const saved = db.prepare("SELECT value FROM pairing").get().value;
      const damage = () => db.exec("UPDATE pairing SET value=x'010203'");
      async function recovery() {
        await a.page.reload();
        await a.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
        await a.page.getByRole("button", { name: "Settings", exact: true }).last().click();
        await a.page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
        await a.page.getByRole("button", { name: "Retry", exact: true }).waitFor({ timeout: 10000 });
      }
      try {
        damage();
        await recovery();
        const reset = a.page.getByRole("button", { name: "Set up Sync again", exact: true });
        await reset.click();
        await a.page.getByRole("button", { name: "Cancel", exact: true }).last().click();
        check(db.prepare("SELECT length(value) AS size FROM pairing").get().size === 3, "cancel leaves damaged record alone");
        db.prepare("UPDATE pairing SET value=?").run(saved);
        await a.page.getByRole("button", { name: "Retry", exact: true }).click();
        check(await a.page.locator(".nsync-key code").last().textContent({ timeout: 10000 }) === originalKey, "retry retains the original key");
        damage();
        await recovery();
        db.prepare("UPDATE pairing SET value=?").run(saved);
        await reset.click();
        check(await a.page.locator(".nsync-key code").last().textContent({ timeout: 10000 }) === originalKey, "setup reopens a pairing that became readable");
        await a.page.locator(".core-settings-nav button", { hasText: /^Plugins$/ }).click();
        await a.page.locator(".core-plugin-index-row", { hasText: "Notible Sync" }).first().locator(".core-plugin-index-open").click({ timeout: 8000 });
        await a.page.locator(".core-plugins-detail-pane").getByRole("button", { name: "Remove", exact: true }).click({ timeout: 8000 });
        const dialog = a.page.locator(".core-remove-plugin-dialog");
        await dialog.getByRole("button", { name: "Show key" }).click({ timeout: 8000 });
        check(await dialog.locator("code").textContent() === originalKey, "removal dialog can reveal the saved workspace key");
        await dialog.getByRole("button", { name: "Cancel" }).click();
        damage();
        await recovery();
        await reset.click();
        await reset.nth(1).click({ timeout: 10000 });
        await a.page.getByRole("button", { name: "Use own server" }).waitFor({ timeout: 10000 });
        check(!await a.page.locator(".nsync-key code").count(), "confirmed reset returns to setup");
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
    check((await syncNow(a)).state === "ok", "A synchronises through its folder first");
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
      await b.page.getByRole("button", { name: "Settings", exact: true }).last().click();
      await b.page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
      await b.page.locator(".nsync-restore").waitFor({ timeout: 10000 });
      await connectCopy(kind);
    }
    async function connectCopy(kind, hasKey) {
      const connect = b.page.getByRole("button", { name: "Connect as a new device", exact: true });
      await connect.click();
      await connect.nth(1).click();
      await b.page.locator(".nsync").waitFor({ timeout: 10000 });
      const id = async s => (await invoke(s.page, "sync_export")).deviceId;
      check(await id(a) !== await id(b), "copied profile uses a distinct device id");
      const sharedKey = await a.page.locator(".nsync-key code").last().textContent();
      if (kind === "folder") {
        sandboxCli("pick", b.name, folderPath);
        await b.page.getByRole("button", { name: "Choose sync folder" }).click();
        // A copy found while running keeps its key; one found at the start has none.
        if (!hasKey) {
          await useKey(b, sharedKey);
        }
      } else {
        await checkServer(b, origin, cli("device", "pair", vault).code);
        await b.page.locator("#nsync-move-key").fill(sharedKey);
        await pairNow(b);
      }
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
      let paused = true;
      if (kind === "folder") check(shared().length === 1 && unmarked() === released, "A has a marked file, and the one 0.5.2 wrote stays as it was", shared().join(", "));
      const own = () => kind === "folder" && readFileSync(path.join(exchange, ownFile)).toString("base64");
      let before = own();
      await invoke(b.page, "create_object", { type: "note", title: "Only on the copy", content: doc("x"), props: "{}", parentId: null });
      await panel(b);
      const now = b.page.getByRole("button", { name: "Synchronise now" });
      if (!await now.isVisible()) await b.page.getByText("Synchronise", { exact: true }).click({ timeout: 5000 });
      await now.click();
      if (kind === "folder") {
        // Each copy has its own file; the marks decide which one pauses, and a run of the other changes nothing.
        paused = await b.page.locator(".nsync-restore").waitFor({ timeout: 8000 }).then(() => true, () => false);
        if (!paused) {
          check(shared().length === 2 && own() === before, "both copies' files are in the place");
          await a.page.getByRole("button", { name: "Synchronise now" }).click();
          await a.page.locator(".nsync-restore").waitFor({ timeout: 20000 });
          [a, b] = [b, a]; // from here on, "b" is the copy that paused
          before = own();
        }
      }
      await b.page.locator(".nsync-restore").waitFor({ timeout: 20000 });
      check(own() === before, "the copy pauses and overwrites nothing");
      await shoot(b.page, "copied-" + kind);
      const still = await syncNow(a);
      check(still.state === "ok" && /nothing new to send/.test(still.text), "A's upload is still in place", still.text);
      await b.page.reload();
      await b.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
      await b.page.getByRole("button", { name: "Settings", exact: true }).last().click();
      await b.page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
      await b.page.locator(".nsync-restore").waitFor({ timeout: 10000 });
      check(true, "the pause survives a restart of the app's page");
      await connectCopy(kind, true);
      const { objects } = await invoke(a.page, "sync_export");
      check(objects.some((o) => o.title === "Only on the copy"), "the copy's own note reaches A");
      // NO-500: files under earlier names stay, the paused copy's too if it had sent one.
      if (kind === "folder") check(shared().length === (paused ? 2 : 3) && unmarked() === released, "each device has its file and no other was removed", shared().join(", "));
      const last = await syncNow(a);
      check(last.state === "ok", "A never paused", last.text);
      process.exitCode = failures.length ? 1 : 0;
    }
    async function checkRecovered() {
      const { DatabaseSync, backup } = require("node:sqlite");
      const sharedKey = await a.page.locator(".nsync-key code").last().textContent();
      sandboxCli("pick", b.name, folderPath);
      await b.page.getByRole("button", { name: "Choose sync folder" }).click();
      await useKey(b, sharedKey);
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
      await b.page.getByRole("button", { name: "Settings", exact: true }).last().click();
      await b.page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
      await b.page.locator(".nsync-restore").waitFor({ timeout: 10000 });
      check(await b.page.getByRole("button", { name: "Show key" }).isVisible(), "Sync is paused and the key is kept");
      await shoot(b.page, "recovered");
      await connectCopy("folder", true);
      check(readFileSync(path.join(exchange, file)).toString("base64") === sent, "what B sent before is not overwritten");
      for (const s of [a, b]) check(await title(s.page, edited.id) === "Newer" && !await invoke(s.page, "get_object", { id: deleted.id }), "the newer note stays and the deleted one doesn't come back");
      process.exitCode = failures.length ? 1 : 0;
    }
    async function checkRollback(kind) {
      const sharedKey = await a.page.locator(".nsync-key code").last().textContent();
      if (kind === "folder") {
        sandboxCli("pick", b.name, folderPath);
        await b.page.getByRole("button", { name: "Choose sync folder" }).click();
        await useKey(b, sharedKey);
      } else {
        await checkServer(b, origin, cli("device", "pair", vault).code);
        await b.page.locator("#nsync-move-key").fill(sharedKey);
        await pairNow(b);
      }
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
      check(!/nothing new to send/.test(again?.text ?? ""), "A sends its state again without a restart", again?.text);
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
    if (process.env.SYNC_DISCOVER !== "0") {
      try {
        const { advertise } = await import(pathToFileURL(path.join(serverDir, "src/mdns.ts")).href);
        const errors = [];
        responder = advertise({ name: "Scenario server", port: ports.sync, addresses: ["127.0.0.1"] }, (e) => errors.push(e), { interfaces: ["127.0.0.1"] });
        await sleep(300);
        await panel(a);
        await a.page.getByRole("button", { name: "Use own server" }).click();
        await a.page.getByRole("button", { name: "Find on this network" }).click();
        const found = a.page.getByRole("button", { name: `Scenario server · 127.0.0.1:${ports.sync}` });
        const seen = await found.waitFor({ timeout: 8000 }).then(() => true, () => false);
        if (errors.length) console.log(`SKIP mDNS discovery: the loopback responder could not bind 5353 (${errors.join(", ")})`);
        else check(seen, "Find on this network lists the server announced over mDNS");
        if (seen) await found.click();
      } catch (error) {
        console.log(`SKIP mDNS discovery: ${error.message}`);
      }
    }
    const crash = migrate || process.env.SYNC_CRASH === "1";
    const key = () => a.page.locator(".nsync-key code").last().textContent();
    const before = crash ? await key() : null;
    const firstCode = cli("device", "pair", vault).code;
    const shown = await checkServer(a, origin, firstCode);
    check(shown === original, "the panel shows the server's certificate fingerprint before pairing", `${shown} vs ${original}`);
    await shoot(a.page, "1-check-server");
    await pairNow(a);
    if (crash) {
      async function restart() {
        sandboxCli("stop", a.name, "--keep", "--pid", String(owned.get(a.name)));
        a = await open(a.name, true);
        await panel(a);
      }
      if (migrate) {
        check(await a.page.evaluate(k => JSON.stringify({ ...localStorage }).includes(k), before), "legacy key present before upgrade");
        await install(a);
        await panel(a);
        check(await key() === before, "upgrade retains legacy key");
      }
      await restart();
      check(!!before && await key() === before, "same workspace key after a forced process-tree stop");
      check(await a.page.locator(".nsync-server-rows").count() === 1, "server retained");
      check(await until("device", async () => await serverRow(a.page, "This device on the server") === "Desk"), "device retained");
      check(!await a.page.evaluate(k => JSON.stringify({ ...localStorage }).includes(k), before), "key absent from WebView storage");
      await panel(b);
      check(!await b.page.locator(".nsync-server-rows, .nsync-key code").count(), "second profile has no pairing");
      check(await invoke(a.page, "sync_pairing_claim").then(() => false, () => true), "cannot reclaim capabilities");
      check(await invoke(a.page, "sync_pairing", { capability: "notible.sync", op: "read" }).then(() => false, () => true), "plugin ID cannot select a protected record");
      if (migrate) {
        await install(a, path.join(temp, "legacy-sync"));
        await panel(a);
        check(!await a.page.locator(".nsync-server-rows, .nsync-key code").count(), "0.5.2 cannot see the protected pairing");
        await install(a);
        await panel(a);
        check(await key() === before, "returning from 0.5.2 restores protected pairing");
      }
      await disconnect(a);
      await a.page.locator(".nsync-server-rows").waitFor({ state: "detached" });
      await restart();
      check(!await a.page.locator(".nsync-server-rows, .nsync-key code").count(), "disconnect survives a forced stop");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    check(sandboxCli("dialogs", a.name).includes("approve\tNotible Sync"), "Core asked once before pairing");
    check(await a.page.locator(".nsync-server-rows").count() === 1, "A is paired with the server");
    await until("A's first run on the server finishes", async () => (await state(a.page)) === "ok" || (await syncNow(a)).state === "ok", 60000);
    check(existsSync(path.join(exchange, folderSnapshot)) && statSync(path.join(exchange, folderSnapshot)).mtimeMs === folderTime, "leaving the folder leaves its files as they were");
    check(await title(a.page, n1.id) === "Made on A in a folder", "A keeps its notes through the move");
    check(await until("A's device name comes from the server", async () => (await serverRow(a.page, "This device on the server")) === "Desk"), "the panel shows this device's name on the server");
    const stored = await a.page.evaluate(() => JSON.stringify({ ...localStorage }));
    check(!stored.includes("nts_d_"), "no device token in the webview's storage");
    await shoot(a.page, "2-connected");
    if (process.env.SYNC_MOVE === "1") {
      const paused = await syncNow(b);
      check(paused.state === "error" && /moved/.test(paused.text), "B pauses when A moves to the server", paused.text);
      await b.page.getByRole("button", { name: "Keep using this location" }).click();
      check((await syncNow(b)).state === "ok", "B can explicitly stay on the original folder");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (process.env.SYNC_LAST) {
      const mode = process.env.SYNC_LAST;
      const saved = await key();
      const join = async s => {
        await checkServer(s, origin, cli("device", "pair", vault).code);
        await s.page.locator("#nsync-move-key").fill(saved);
        await pairNow(s);
        await syncNow(s);
      };
      if (mode === "peer") await join(b);
      const note = await invoke(a.page, "create_object", { type: "note", title: "Final edit", content: doc("only here"), props: "{}", parentId: null });
      if (mode === "offline") await stopServer();
      await disconnect(a);
      if (mode === "offline") {
        const proceed = a.page.getByRole("button", { name: "Continue anyway" });
        await proceed.waitFor({ timeout: 10000 });
        await a.page.getByRole("button", { name: "Cancel", exact: true }).last().click();
        check(await a.page.locator(".nsync-key code").last().textContent() === saved, "cancel after failed sync keeps the key");
        await disconnect(a);
        await proceed.click();
      }
      await a.page.locator(".nsync-server-rows").waitFor({ state: "detached", timeout: 10000 });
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
    if (oldCopy === "server") return await checkOldCopy("server");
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
        await checkServer(b, origin, cli("device", "pair", vault).code);
        await b.page.locator("#nsync-move-key").fill(originalKey);
        await pairNow(b);
        await until("B first run", async () => await state(b.page) === "ok", 30000);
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
      const paused = async () => {
        await a.page.getByRole("button", { name: "Settings", exact: true }).last().click();
        await a.page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
        await a.page.locator(".nsync-restore").waitFor({ timeout: 10000 });
      };
      await setAuto(a, true);
      if (restore === "sequence") {
        backup = await invoke(a.page, "backup_database");
        await restoreCopy(early);
        await install(a);
        await paused();
        check(intact() && !await a.page.locator(".nsync").count(), "early restore stays paused");
      }
      await restoreCopy(backup);
      if (restore === "1") await install(a);
      else {
        const restored = await invoke(a.page, "sync_export");
        check(restored.deviceId !== prior, "paired backup already has a fresh identity before connecting");
      }
      await paused();
      if (restore === "sequence") {
        check((await a.page.locator(".nsync-restore").innerText()).includes("latest backup") && intact(), "latest backup still explains the pause and leaves the server untouched");
      }
      await invoke(a.page, "remove_plugin_registry", { pluginId: "notible.sync", version: null });
      await install(a);
      await paused();
      sandboxCli("stop", a.name, "--keep", "--pid", String(owned.get(a.name)));
      a = await open(a.name, true);
      await paused();
      const button = name => a.page.getByRole("button", { name, exact: true });
      await button("Show key").click();
      check(await a.page.locator(".nsync-restore code").textContent() === originalKey, "old key recoverable after reinstall and restart");
      const connect = button("Connect as a new device");
      await connect.click();
      await button("Cancel").last().click();
      await sleep(11000); // beyond the normal automatic startup sync
      check(intact() && files().length === saved.length && !await a.page.locator(".nsync").count(), "no upload or normal panel while paused");
      await connect.click();
      await connect.nth(1).click();
      await a.page.locator(".nsync").waitFor({ timeout: 10000 });
      await setAuto(a, false);
      await setName(a, "Restored");
      await checkServer(a, origin, cli("device", "pair", vault).code);
      await pairNow(a);
      await until("restored device sync", async () => await state(a.page) === "ok", 30000);
      check((await invoke(a.page, "sync_export")).deviceId !== prior, "new local device identity");
      check(intact() && cli("device", "list").filter(d => !d.revoked).length === (existingPeer ? 3 : 2), "old server upload retained alongside new device");
      if (existingPeer) {
        check((await syncNow(b)).state === "ok", "existing peer syncs after restore");
        return await checkRestoreResult();
      }
    }

    // 3. "Add a device" on A: link with the key after #, and a QR code.
    await a.page.getByRole("button", { name: "Add a device" }).click();
    const link = await a.page.locator(".nsync-invite code").textContent({ timeout: 15000 });
    check(/^notible:\/\/pair\?u=.+&fp=sha256:[0-9A-F:]+&c=[A-Z0-9-]+#k=[0-9A-Z-]+$/.test(link), "Add a device makes a notible://pair link with the key in its fragment", link?.replace(/#k=.*/, "#k=…"));
    check(await a.page.locator("canvas.nsync-qr").count() === 1, "and draws its QR code");
    await shoot(a.page, "3-add-a-device");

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
    if (differentKey) {
      await b.page.getByRole("button", { name: "Create a new key" }).click();
    } else {
      await checkServer(b, origin, new URL(link).searchParams.get("c"));
      check(await b.page.getByRole("button", { name: "Join an existing vault", pressed: true }).count() === 1, "join is visibly selected by default");
      check(await b.page.locator("#nsync-pairing-key").count() === 0, "no second key entry during setup");
      await shoot(b.page, "join");
      await b.page.getByRole("button", { name: "Pair this device" }).click();
      await b.page.locator(".nsync-server .nsync-error:not(:empty)").waitFor();
      check((await b.page.locator(".nsync-server .nsync-error").innerText()).includes("workspace key"), "empty key stops before redemption");
      const field = b.page.locator("#nsync-move-key");
      await field.fill("A".repeat(52));
      await b.page.getByRole("button", { name: "Show key" }).click();
      check(await field.evaluate(el => el.scrollWidth <= el.clientWidth), "all 52 characters fit");
      await field.fill("");
    }
    await checkServer(b, "", link);
    check(await b.page.getByText("Its own certificate matches the pairing link:").isVisible(), "B checks the fingerprint against the link");
    await shoot(b.page, "4-pair-from-link");
    await b.page.getByRole("button", { name: "Pair this device" }).click();
    const approveKey = async () => {
      const approve = b.page.getByRole("button", { name: "Use the vault key and merge" });
      await approve.waitFor({ timeout: 4000 });
      check(await b.page.getByText(/old workspace key still protects/).isVisible(), "key change requires explicit consent");
      await approve.click();
    };
    if (differentKey) await approveKey();
    await b.page.locator(".nsync-server .nsync-error", { hasText: /Cancelled/ }).waitFor({ timeout: 15000 });
    check(await b.page.locator(".nsync-server-rows").count() === 0, "a cancelled confirmation pairs nothing");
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
    if (differentKey) {
      await b.page.getByRole("button", { name: "Pair this device" }).click();
      await approveKey();
      await b.page.locator(".nsync-server-rows").waitFor();
    } else await pairNow(b);
    check(await b.page.locator(".nsync-server-rows").count() === 1, "B pairs with the link (code used once)");
    check(await b.page.locator(".nsync-key code").first().textContent() !== "", "B took the workspace key from the link");
    if (pacing) {
      const status = b.page.locator(".nsync-summary");
      await until("image count and retry countdown", async () => /\d+ of 85.*continues in \d+ s/i.test(await status.innerText()), 15000);
      await shoot(b.page, "waiting");
      const start = Date.now();
      await disconnect(b);
      const proceed = b.page.getByRole("button", { name: "Continue anyway" });
      await proceed.waitFor({ timeout: 22000 });
      check(Date.now() - start >= 14000, "Disconnect waits for the final sync before asking");
      await proceed.click();
      await b.page.locator(".nsync-server-rows").waitFor({ state: "detached", timeout: 5000 });
      check(!!await title(b.page, n2.id), "disconnect during pacing keeps local notes after confirmation");
      if (cli("device", "list").some(d => d.name === "Laptop" && !d.revoked)) {
        check(await b.page.getByText(/server didn’t confirm removal/).first().isVisible(), "unconfirmed leave points to the admin panel");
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
      await until("first transfer deferred", async () => (await state(b.page)) === "error", 10000);
      const message = await b.page.locator(".nsync-status .status").textContent();
      check(/Shared draft/.test(message) && /open a different note/i.test(message), "first transfer names the open note and explains how to retry");
      await b.page.getByText("Made on B before the server", { exact: true }).first().click();
      await b.page.locator(".nsync").waitFor({ state: "detached" });
      await panel(b);
      check((await syncNow(b)).state === "ok", "opening another note unblocks the transfer");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }
    if (brokenImages) {
      const result = await syncNow(b);
      check(result.state === "error" && result.text.includes(n2.title) && /SVG/.test(result.text) && /missing/.test(result.text), "B names the note and both unavailable images", result.text);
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
    await until("B's first run", async () => (await state(b.page)) === "ok" || (await syncNow(b)).state === "ok", 60000);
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
      for (const s of [b, a, b, a]) check((await syncNow(s)).state === "ok", "repeat sync succeeds");
      for (const s of [a, b]) {
        const { objects } = await invoke(s.page, "sync_export");
        for (const { id, title } of trashCases) {
          const row = objects.find(o => o.id === id);
          check(title.startsWith("trash") ? row?.trashed_at != null && row.content === doc(title) : !row, title + " preserves the intended deletion state");
        }
        const copies = objects.filter(o => o.title.includes("(conflict copy"));
        const edited = trashCases.filter(o => o.title.endsWith("-edit"));
        check(copies.length === edited.length && edited.every(
          draft => copies.some(o => o.type === draft.type && o.content === doc(draft.title + " draft") && o.trashed_at == null)
        ), "each unseen edit survives once in its original type and unchanged items get no copies");
      }
      process.exitCode = failures.length ? 1 : 0;
      return;
    }

    if (differentKey) {
      check(await b.page.locator(".nsync-key code").first().textContent() === new URLSearchParams(new URL(link).hash.slice(1)).get("k"), "confirmed key is active");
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
    check(offline.state === "error" && /reach the server/.test(offline.text), "offline sync says the server is unreachable", offline.text);
    check(/^Changes since/.test(await serverRow(a.page, "Waiting to send") ?? ""), "the panel shows changes waiting to be sent");
    check((await serverRow(a.page, "Connection")) === "Not reachable, retrying", "and the server as not reachable");
    await shoot(a.page, "5-offline");
    await sleep(6000);
    await startServer();
    check(fingerprint === original, "a restart keeps the certificate");
    check(await until("A sends what waited after the restart", async () => (await serverRow(a.page, "Waiting to send")) === "Nothing", 90000), "after the restart A sends its offline edit by itself (backoff)");
    await setAuto(a, false);
    await syncNow(b);
    check(await title(b.page, n2.id) === "Edited offline", "the offline edit reaches B");

    // 8. A revoked device: a clear message, then pairing again starts a fresh feed.
    const bDevice = cli("device", "list").find((d) => d.name === "Laptop" && d.revoked == null);
    cli("device", "revoke", bDevice.id);
    const revoked = await syncNow(b);
    check(revoked.state === "error" && /removed from the server/.test(revoked.text), "B says it was removed from the server", revoked.text);
    await shoot(b.page, "6-revoked");
    await b.page.getByRole("button", { name: "Pair again" }).click();
    await checkServer(b, origin, cli("device", "pair", vault).code);
    await pairNow(b);
    await until("B's run after pairing again", async () => (await state(b.page)) === "ok" || (await syncNow(b)).state === "ok", 60000);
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
    check(changed.state === "error" && /certificate has changed/.test(changed.text), "A refuses the changed certificate and says why", changed.text);
    check((await serverRow(a.page, "Connection")) === "Certificate changed", "the panel marks the certificate as changed");
    await sleep(6500);
    check((await syncNow(a)).state === "error", "manual retry still refuses the wrong certificate");
    await shoot(a.page, "7-certificate-changed");
    await stopServer();
    rmSync(certFile);
    renameSync(`${certFile}.kept`, certFile);
    await startServer();
    check(await until("automatic certificate recovery", async () => await state(a.page) === "ok" && (await serverRow(a.page, "Connection")) === "Reachable", 70000), "A resumes automatically with the original certificate");
    await setAuto(a, false);
    await a.page.getByRole("button", { name: "Check connection" }).click();
    await a.page.getByRole("button", { name: "Add a device" }).waitFor({ timeout: 15000 });
    check((await serverRow(a.page, "Connection")) === "Reachable", "Check connection accepts the original certificate again");
    check((await syncNow(a)).state === "ok", "and sync resumes");

    // 10. Disconnect: the device leaves the server; back to a folder without loss.
    await panel(a);
    const recovery = await a.page.locator(".nsync-key code").last().textContent();
    await disconnect(a);
    await a.page.getByRole("button", { name: "Use own server" }).waitFor({ timeout: 15000 });
    const aDevice = cli("device", "list").find((d) => d.name === "Desk");
    check(aDevice?.revoked != null, "Disconnect removed A from the server");
    sandboxCli("pick", a.name, folderPath);
    await a.page.getByRole("button", { name: "Choose sync folder" }).click({ timeout: 10000 });
    await a.page.getByRole("button", { name: "Use Google Drive" }).waitFor();
    await a.page.locator("#nsync-pairing-key").fill(recovery);
    await a.page.getByRole("button", { name: "Use this key" }).click();
    // Only A's own snapshot is in this folder, so NO-481's question comes up.
    await a.page.getByText("Start here as the first device?").waitFor({ timeout: 10000 });
    await a.page.getByRole("button", { name: "Confirm", exact: true }).click();
    await a.page.locator(".nsync-key code").last().waitFor({ state: "attached" });
    check((await syncNow(a)).state === "ok", "A synchronises through the folder again");
    check(statSync(path.join(exchange, folderSnapshot)).mtimeMs > folderTime, "the folder has A's current snapshot");
    for (const id of [n1.id, n2.id]) check(Boolean(await title(a.page, id)), `A still has ${id.slice(0, 8)} after moving back`);
  } catch (error) {
    check(false, "scenario ran to the end", error.stack);
  } finally {
    responder?.stop();
    for (const s of [a, b]) {
      if (!s) continue;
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
