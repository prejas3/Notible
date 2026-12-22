// Scenario: two sandboxes sync through one shared folder (Hive #9).
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/sync-shared-folder.cjs
//
// Starts two sandboxes (sync-a-<run>, sync-b-<run>) with the same `--shared` folder,
// installs Sync Simple from plugins/ on both, and checks: a note made on A
// reaches B, a note made on B reaches A, and both editing one note gives B the
// merge notice with its Open/Details button (Hive #11). SYNC_SHOTS=<dir> also
// takes the #11 screenshots (notice, panel with the "Merge notices" switch) in
// both themes at SYNC_SIZE (default 1024x700). Needs a fresh
// `npm run sandbox:build`. Exit code 1 on any failure.
// For NO-180 set NOTIBLE_099_EXE to a debug build of 4d705b9. A starts on
// that binary and B starts on the current binary; the same fixture goes both ways.
const { execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { document099, legacyMarkdown } = require("./compat-099-fixture.cjs");
const { openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const paired = process.env.SYNC_PAIRED === "1";
const pluginDir = path.join(repo, paired ? "plugins/notible-sync" : "plugins/notible-sync-simple");
const ROOT = process.env.NOTIBLE_SANDBOX_ROOT || path.join(os.tmpdir(), "notible-sandboxes");
// Hive #17: names unique to this run, so a run never stops, deletes or shares
// with a sandbox someone else started; `owned` is what cleanup may touch.
const RUN = `${process.pid.toString(36)}-${randomBytes(3).toString("hex")}`;
const SHARED = `codex-sync-${RUN}`;
const sharedPath = path.join(ROOT, ".shared", SHARED);
// SYNC_PICK=1 exercises the shipping picker. NOTIBLE_12_EXE runs A on the
// previous Core over the original sandbox transport for wire compatibility.
const pick = paired || process.env.SYNC_PICK === "1";
const exchange = pick ? path.join(sharedPath, paired ? "Notible Sync" : "Notible Sync Simple") : sharedPath;
const owned = new Map(); // sandbox name -> pid, once start reported it
const SIZE = process.env.SYNC_SIZE || "1024x700";
const SHOTS = process.env.SYNC_SHOTS;
const sandboxCli = (...args) => sandboxCommand(process.env, ...args);
const sandboxCommand = (env, ...args) => execFileSync(process.execPath, [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8", env });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const CREATE = { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ };
const doc = (text) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

async function open(name, exe) {
  if (existsSync(path.join(ROOT, name))) throw new Error(`sandbox ${name} already exists; not this run's, left alone`);
  owned.set(name, null); // claimed before start, so a half-started instance is cleaned up too
  const env = exe ? { ...process.env, NOTIBLE_SANDBOX_EXE: exe } : process.env;
  const info = JSON.parse(sandboxCommand(env, "start", name, "--size", SIZE, ...(pick ? [] : ["--shared", SHARED])));
  owned.set(name, info.pid);
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
  return { name, browser, page };
}

async function install({ name, page }, source = pluginDir) {
  sandboxCli("pick", name, source.split(path.sep).join("/"));
  const manifest = readFileSync(path.join(source, "plugin.json"), "utf8");
  await page.evaluate(async (manifest) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const picked = await invoke("pick_folder");
    const parsed = JSON.parse(manifest);
    await invoke("upsert_plugin_registry", { pluginId: parsed.id, version: parsed.version, source: "local-file", installPath: picked, manifest: JSON.stringify(parsed), verified: false });
    await invoke("grant_plugin_trust", { pluginId: parsed.id, version: parsed.version });
    await invoke("set_plugin_registry_state", { pluginId: parsed.id, version: parsed.version, pluginState: "active" });
  }, manifest);
  await page.reload();
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
}

const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);

/** Settings → Sync, then "Synchronise now"; returns the status. */
async function syncNow({ page }) {
  const now = page.getByRole("button", { name: "Synchronise now" });
  if (paired && !await now.isVisible()) await page.getByText("Synchronise", { exact: true }).click({ timeout: 5000 });
  if (!await now.isVisible()) {
    await page.getByRole("button", { name: "Settings", exact: true }).last().click();
    await page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
  }
  await now.waitFor({ timeout: 15000 });
  await now.click();
  const status = page.locator(".nsync-now p.status, .nsync-status .status");
  await page.waitForFunction(() => {
    const el = document.querySelector(".nsync-now p.status, .nsync-status .status");
    return el && ["ok", "error"].includes(el.dataset.state);
  }, null, { timeout: 30000 });
  return { state: await status.getAttribute("data-state"), text: await status.innerText() };
}

const body = async (page, id) => JSON.stringify((await invoke(page, "get_object", { id }))?.content ?? "");

async function shoot(page, file) {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, `${SIZE}-${file}.png`) });
}

(async () => {
  let a;
  let b;
  let ownShared = false;
  try {
    if (existsSync(sharedPath)) throw new Error(`${sharedPath} already exists; not this run's`);
    mkdirSync(sharedPath, { recursive: true });
    ownShared = true;
    a = await open(`codex-sync-a-${RUN}`, process.env.NOTIBLE_12_EXE || process.env.NOTIBLE_099_EXE);
    b = await open(`codex-sync-b-${RUN}`);
    console.log("Sandboxes", a.name, b.name);
    check(await invoke(a.page, "sandbox_shared_available", {}) === !pick, "only --shared enables the test transport");
    await install(a, process.env.NOTIBLE_12_PLUGIN);
    await install(b);
    if (process.env.SYNC_TLS === "1") await require("./sync-pinned.cjs")(b.page, invoke);

    if (pick) {
      for (const { page, name } of [a, b]) {
        sandboxCli("pick", name, sharedPath);
        await page.getByRole("button", { name: "Settings", exact: true }).last().click();
        await page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).click();
        await page.getByRole("button", { name: "Choose sync folder" }).click({ timeout: 10000 });
        await page.getByRole("button", { name: "Use Google Drive" }).waitFor({ timeout: 5000 });
      }
    }
    if (paired) {
      await a.page.getByRole("button", { name: "Create a new key" }).click();
      const key = await a.page.locator(".nsync-key code").textContent();
      await b.page.locator("#nsync-pairing-key").fill(key);
      await b.page.getByRole("button", { name: "Use this key" }).click();
    }
    const record = { pluginId: "example.probe", key: "shared:test" };
    await invoke(a.page, "plugin_data_request", { ...record, op: "set", expectedVersion: 0, value: "from A" });

    // 1. A → B.
    const source = document099(legacyMarkdown);
    const note = await invoke(a.page, "create_object", { type: "note", title: "Made on A", content: source, props: "{}", parentId: null });
    const ranA = await syncNow(a);
    check(ranA.state === "ok", `A synchronises through the folder (${ranA.text})`);
    const files = readdirSync(exchange);
    const snapshot = files.find((f) => /^device-.+\.json$/.test(f));
    check(snapshot && files.includes("workspace-key.txt") === !paired, "folder contents match the selected key policy");
    check(snapshot && !readFileSync(path.join(exchange, snapshot)).includes("Made on A"), "snapshot hides the note title");
    const ranB = await syncNow(b);
    check(ranB.state === "ok", `B synchronises (${ranB.text})`);
    check((await invoke(b.page, "plugin_data_request", { ...record, op: "get" }))?.value === "from A", "plugin_data arrived on B");
    const onB = await invoke(b.page, "get_object", { id: note.id });
    check(onB?.title === "Made on A" && onB.content === source, "A's 0.99 fixture arrived on B byte for byte");

    const edited = document099(legacyMarkdown.replace("Koniec", "Koniec!"));
    await invoke(b.page, "update_object", { id: note.id, content: edited });
    await syncNow(b);
    await syncNow(a);
    check((await invoke(a.page, "get_object", { id: note.id }))?.content === edited, "B's updated fixture arrived on A byte for byte");

    if (pick) {
      const { renameSync } = require("node:fs");
      const offline = path.join(sharedPath, "unplugged");
      renameSync(exchange, offline);
      try {
        await invoke(a.page, "update_object", { id: note.id, title: "Offline edit" });
        check((await syncNow(a)).state === "error", "missing exchange reports offline");
        check(!existsSync(exchange), "offline sync did not create an empty exchange");
      } finally { renameSync(offline, exchange); }
      check((await syncNow(a)).state === "ok", "reconnected after remount");
      await syncNow(b);
      check((await invoke(b.page, "get_object", { id: note.id }))?.title === "Offline edit", "offline change arrived on B");
    }

    // 2. B → A.
    const back = await invoke(b.page, "create_object", { type: "note", title: "Made on B", content: doc("hello from B"), props: "{}", parentId: null });
    await syncNow(b);
    await syncNow(a);
    check((await invoke(a.page, "get_object", { id: back.id }))?.title === "Made on B", "B's note arrived on A");
    if (process.env.SYNC_DAMAGE === "1") {
      const { writeFileSync } = require("node:fs");
      const added = await invoke(b.page, "create_object", { type: "note", title: "Test deletion", content: doc("start"), props: "{}", parentId: null });
      await invoke(b.page, "update_object", { id: added.id, content: doc("edited") });
      await syncNow(b);
      await syncNow(a);
      await invoke(a.page, "trash_object", { id: added.id });
      await invoke(a.page, "delete_object", { id: added.id });
      await syncNow(a);
      const own = readdirSync(exchange).find(f => f !== snapshot && /^device-.+\.json$/.test(f));
      writeFileSync(path.join(exchange, own), "damaged");
      check((await syncNow(b)).state === "ok", "damaged own snapshot does not block sync");
      check(readFileSync(path.join(exchange, own), "utf8") !== "damaged", "snapshot repaired");
      const later = await invoke(b.page, "create_object", { type: "note", title: "After repair", content: doc("later"), props: "{}", parentId: null });
      await syncNow(b);
      await syncNow(a);
      check(!!await invoke(a.page, "get_object", { id: later.id }), "new note reaches the peer");
      process.exitCode = failures.length ? 1 : 0;
      return;
    }

    if (process.env.NOTIBLE_099_EXE) {
      const layout = JSON.stringify({ type: "doc", content: [
        { type: "paragraph", attrs: { notibleLayout: "literal" }, content: [{ type: "text", text: "**raw**" }] },
        { type: "paragraph", attrs: { notibleLayout: "empty" } },
        { type: "paragraph", content: [{ type: "text", text: "After" }] },
      ] });
      const literal = await invoke(b.page, "create_object", {
        type: "note", title: "Current editor layout", content: layout, props: "{}", parentId: null,
      });
      await syncNow(b);
      await syncNow(a);
      const onA = await invoke(a.page, "get_object", { id: literal.id });
      check(onA?.content === layout && !onA.content.includes("\u200b"), "0.99 receives current layout without invisible or escape markers");

      const historical = await invoke(b.page, "create_object", {
        type: "note", title: "Historical literal marker", props: "{}", parentId: null,
        content: document099("\u200b\u200b\\*\\*raw\\*\\*\n\u200b\nAfter"),
      });
      await syncNow(b);
      await syncNow(a);
      const historicalOnA = await invoke(a.page, "get_object", { id: historical.id });
      check(historicalOnA?.content === historical.content, "sync preserves existing marker-bearing notes in storage");
      await openObject({ page: a.page }, historical.title);
      const editor = a.page.locator(".core-editor-content");
      await editor.getByText("After", { exact: true }).waitFor();
      console.log("0.99 historical marker rendering:", JSON.stringify(await editor.textContent()).replaceAll("\u200b", "<U+200B>"));
    }

    // 3. Both edit A's note: B gets the merge notice (Hive #11).
    await invoke(a.page, "update_object", { id: note.id, content: doc("A's edit") });
    await invoke(b.page, "update_object", { id: note.id, content: doc("B's edit") });
    await syncNow(a);
    await syncNow(b);
    const notice = b.page.locator(".core-plugin-notice", { hasText: /./ }).first();
    await notice.waitFor({ timeout: 10000 }).catch(() => {});
    const noticeText = await notice.innerText().catch(() => "");
    check(noticeText.length > 0, `B shows a merge notice ("${noticeText.replace(/\s+/g, " ").trim()}")`);
    check(await b.page.locator(".core-plugin-notice-action").count() === 1, "the notice has its Open/Details button");
    check(/A's edit/.test(await body(b.page, note.id)) || /A's edit/.test(JSON.stringify(await invoke(b.page, "list_objects", {}).catch(() => []))), "A's edit is on B (in the note or a copy)");

    if (pick) {
      await a.page.getByRole("button", { name: "Use Google Drive" }).click();
      await a.page.getByRole("button", { name: "Sign in with Google" }).waitFor({ timeout: 5000 });
      check(existsSync(path.join(exchange, snapshot)), "switching back to Drive leaves the folder intact");
    }

    if (SHOTS) {
      for (const theme of ["day", "night"]) {
        for (const s of [a, b]) await s.page.evaluate((t) => localStorage.setItem("notible-core-theme", t), theme);
        await b.page.reload();
        await b.page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
        await invoke(b.page, "update_object", { id: note.id, content: doc(`B again, ${theme}`) });
        await invoke(a.page, "update_object", { id: note.id, content: doc(`A again, ${theme}`) });
        await syncNow(a);
        await syncNow(b);
        await b.page.locator(".core-plugin-notice-action").first().waitFor({ timeout: 10000 }).catch(() => {});
        await shoot(b.page, `${theme}-notice-and-panel`);
        await b.page.locator(".core-plugin-notice").first().waitFor({ state: "detached", timeout: 20000 }).catch(() => {});
        await b.page.getByText("Merge notices", { exact: true }).click();
        const toggle = b.page.locator(".nsync-switch").last();
        await toggle.waitFor({ timeout: 5000 }).catch(() => {});
        await toggle.scrollIntoViewIfNeeded().catch(() => {});
        await shoot(b.page, `${theme}-merge-switch`);
      }
    }
  } catch (error) {
    check(false, "scenario ran to the end", error.stack);
  } finally {
    for (const s of [a, b]) if (s) {
      await invoke(s.page, "quit_app").catch(() => {});
      await s.browser.close().catch(() => {});
    }
    await new Promise(resolve => setTimeout(resolve, 3000));
    for (const [name, started] of owned) {
      // A start that failed half-way recorded its pid in state.json only.
      let pid = started;
      try { pid ??= JSON.parse(readFileSync(path.join(ROOT, name, "state.json"), "utf8")).pid; } catch { /* never launched */ }
      try { sandboxCli("stop", name, ...(pid ? ["--pid", String(pid)] : [])); } catch { /* not started */ }
    }
    if (ownShared) rmSync(sharedPath, { recursive: true, force: true });
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
