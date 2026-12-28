// Scenario (NO-498): notible.db is damaged and a restore left a whole copy
// beside it. The app must open that copy, say so, and keep the damaged file.
// Then (NO-500) the only copy is a locked `.staging`: the app must refuse to
// start rather than open empty, and open the copy once it is free.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/restore-damaged.cjs
//
// RESTORE_LANG=pl for Polish, RESTORE_THEME=night|paper, RESTORE_SIZE=WxH and
// RESTORE_SHOTS=<dir> for a screenshot. Needs a fresh `npm run sandbox:build`.
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const ROOT = process.env.NOTIBLE_SANDBOX_ROOT || path.join(os.tmpdir(), "notible-sandboxes");
const name = `claude-damaged-${process.pid.toString(36)}-${randomBytes(3).toString("hex")}`;
const data = path.join(ROOT, name, "data");
const SIZE = process.env.RESTORE_SIZE || "1024x700";
const THEME = process.env.RESTORE_THEME || "paper";
const LANG = process.env.RESTORE_LANG || "en";
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const cli = (...args) => execFileSync(process.execPath, [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pid = null;

async function open(...args) {
  console.log("Sandbox", name);
  const info = JSON.parse(cli("start", name, "--size", SIZE, ...args));
  pid = info.pid;
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  await page.locator(".core-shell").waitFor({ timeout: 30000 });
  return { browser, page };
}
const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
const notes = async (page) => (await invoke(page, "sync_export")).objects.map((o) => o.title);

/** Quit as the user does, then let the sandbox tool forget the pid. */
async function close({ browser, page }) {
  await invoke(page, "quit_app").catch(() => {});
  await browser.close().catch(() => {});
  for (let i = 0; i < 50; i++) { try { process.kill(pid, 0); } catch { break; } await sleep(100); }
  cli("stop", name, "--keep", "--pid", String(pid));
  pid = null;
}

(async () => {
  if (existsSync(path.join(ROOT, name))) throw new Error("not this run's sandbox");
  try {
    let app = await open();
    await invoke(app.page, "create_object", { type: "note", title: "Must not get lost", content: '{"type":"doc","content":[]}', props: "{}", parentId: null });
    await app.page.evaluate(([theme, lang]) => { localStorage.setItem("notible-core-theme", theme); localStorage.setItem("notible-language", lang); }, [THEME, LANG]);
    await sleep(1500); // the WebView writes its storage a moment later
    await close(app);

    renameSync(path.join(data, "notible.db"), path.join(data, ".notible.db.restore-123.previous"));
    writeFileSync(path.join(data, "notible.db"), "");
    app = await open("--reuse");
    const dialog = app.page.getByRole("alertdialog");
    await dialog.waitFor({ timeout: 10000 });
    const text = await dialog.innerText();
    check(text.includes(LANG === "pl" ? "Plik przestrzeni był uszkodzony" : "The workspace file was damaged"), "the app says what it did", text);
    check((await notes(app.page)).includes("Must not get lost"), "the note is back");
    const kept = readdirSync(data).filter((f) => f.startsWith("notible.db.damaged-"));
    check(kept.length === 1 && readFileSync(path.join(data, kept[0])).length === 0, "the damaged file is kept", kept.join(", "));
    const box = await dialog.boundingBox();
    const view = await app.page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(box.x >= 0 && box.y >= 0 && box.x + box.width <= view.w && box.y + box.height <= view.h, "the message fits the window");
    if (process.env.RESTORE_SHOTS) {
      mkdirSync(process.env.RESTORE_SHOTS, { recursive: true });
      await app.page.waitForTimeout(400);
      await app.page.screenshot({ path: path.join(process.env.RESTORE_SHOTS, `damaged-${SIZE}-${THEME}-${LANG}.png`) });
    }
    await dialog.getByRole("button").click();
    await close(app);

    app = await open("--reuse");
    await app.page.waitForTimeout(1000);
    check(!await app.page.getByRole("alertdialog").count(), "the next start says nothing");
    check((await notes(app.page)).includes("Must not get lost"), "and still has the note");
    await close(app);

    const live = path.join(data, "notible.db");
    const staging = path.join(data, ".notible.db.restore-456.staging");
    renameSync(live, staging);
    const { DatabaseSync } = require("node:sqlite");
    const lock = new DatabaseSync(staging);
    lock.exec("BEGIN EXCLUSIVE");
    // The window can show up before the app gives up on the file and exits.
    const started = await open("--reuse").then((opened) => opened, () => null);
    const running = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 50 && pid && running(); i++) await sleep(200);
    const refused = !pid || !running();
    lock.exec("ROLLBACK");
    lock.close();
    check(refused && !started, "the app refuses to start while its only copy is locked");
    check(!existsSync(live) && existsSync(staging), "nothing was created or removed");
    if (pid) cli("stop", name, "--keep", "--pid", String(pid));
    pid = null;
    app = await open("--reuse");
    check((await notes(app.page)).includes("Must not get lost"), "once it is free, the note is back");
    await close(app);
  } catch (error) {
    check(false, "scenario ran to the end", error.stack);
  } finally {
    if (existsSync(path.join(ROOT, name))) cli("stop", name, ...(pid ? ["--pid", String(pid)] : []));
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
