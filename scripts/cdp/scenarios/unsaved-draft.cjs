// Scenario (NO-478): text whose save failed ("Not saved yet") survives the app.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/unsaved-draft.cjs
//   UD_SHOTS=<dir>   screenshots of the message and of a crash
//
// Another process holds the database, so saves fail. The app is then killed, or
// quit as from the tray: the typed text is back in the note after the start and
// gets saved, and nothing stays put aside. When the note got newer text in the
// meantime, that text stays and the unsaved one becomes a note of its own. A
// failed save that lands later leaves nothing behind. In "fallback" the first
// draft is refused by IndexedDB and goes to localStorage, the next one isn't: the
// newer text comes back. A copy of a note marked "Protect from AI" is marked too.
// Exit code 1 on any failure.
const { execFileSync, spawn } = require("node:child_process");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { chromium } = require("playwright-core");
const { create, doc, paragraph } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
const words = (object) => [...JSON.stringify(object?.content ?? "").matchAll(/text\\":\\"(.*?)\\"/g)].map((m) => m[1]).join("|");

/** Holds the database's write lock until `free()`; saves give up after 5 s. */
async function hold(dbPath) {
  const child = spawn(process.execPath, ["-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE");
    console.log("locked");
    process.stdin.on("end", () => { db.exec("ROLLBACK"); db.close(); }).resume();
  `, dbPath], { stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise((resolve) => child.on("exit", resolve));
  await new Promise((resolve, reject) => { child.stdout.once("data", resolve); ended.then(() => reject(new Error("the lock process ended before locking"))); });
  return () => { child.stdin.end(); return ended; };
}

async function run(how) {
  const name = `claude-no478-${how}`;
  let app, browser, page, free = async () => {};
  const invoke = (command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
  const attach = async (...options) => {
    app = JSON.parse(sandboxCli("start", name, "--size", "1024x700", ...options));
    browser = await chromium.connectOverCDP(app.cdp);
    page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(15000);
    await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
  };
  const open = async (title) => {
    await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first().click();
    await page.waitForFunction((want) => document.querySelector(".core-title-input")?.value === want, title);
    await sleep(500);
  };
  const type = async (text) => { await page.locator(".core-editor-content").click({ position: { x: 5, y: 5 } }); await page.keyboard.press("Control+End"); await page.keyboard.type(text); };
  const failed = () => page.locator(".core-save-alert.is-failed").waitFor({ timeout: 15000 });
  const kept = () => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("notible-unsaved-drafts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const count = request.result.transaction("drafts").objectStore("drafts").count();
      count.onsuccess = () => { request.result.close(); resolve(count.result + Object.keys(localStorage).filter((key) => key.startsWith("notible.unsavedDraft.")).length); };
    };
  }));
  const get = async (id) => words(await invoke("get_object", { id }));
  const until = async (test) => { for (let i = 0; i < 40; i += 1) { if (await test()) return true; await sleep(250); } return false; };
  const end = async () => {
    if (how === "quit") {
      await page.evaluate(() => window.dispatchEvent(new Event("notible:quit-requested")));
      // Commands wait for the database one after another, so closing can take a while.
      const from = Date.now();
      while (alive(app.pid) && Date.now() - from < 120000) await sleep(200);
      check(!alive(app.pid), "quit: the app closes although the save fails");
      console.log(`INFO quit: closed after ${Math.round((Date.now() - from) / 1000)} s`);
    }
    await browser.close().catch(() => {});
    // After a quit too: it forgets the pid and waits for WebView2 to let go of its files.
    sandboxCli("stop", name, "--keep");
  };
  try {
    await attach();
    const db = path.join(app.dir, "data", "notible.db");
    const id = (await create({ page, invoke }, { title: "Plan", type: "note", content: doc(paragraph("before")) })).id;
    const editor = () => page.locator(".core-editor-content").innerText();
    await page.reload();
    await open("Plan");

    if (how === "fallback") {
      await page.evaluate(() => {
        const { put } = IDBObjectStore.prototype;
        window.recover = () => { IDBObjectStore.prototype.put = put; };
        IDBObjectStore.prototype.put = function (...args) { if (this.name === "drafts") throw new Error("refused write"); return put.apply(this, args); };
      });
      const inLocal = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("notible.unsavedDraft.")).map((key) => localStorage[key]).join());
      free = await hold(db);
      await type(" first");
      await failed();
      check(await until(async () => (await inLocal()).includes("first")), "fallback: a refused draft goes to localStorage");
      await page.evaluate(() => window.recover());
      await type(" second");
      const inDatabase = () => page.evaluate(() => new Promise((resolve) => {
        const request = indexedDB.open("notible-unsaved-drafts");
        request.onsuccess = () => { const all = request.result.transaction("drafts").objectStore("drafts").getAll(); all.onsuccess = () => { request.result.close(); resolve(all.result.join()); }; };
      }));
      check(await until(async () => (await inDatabase()).includes("second")), "fallback: the next one is in IndexedDB");
      await end();
      await free();
      await attach("--reuse");
      await open("Plan");
      check(await until(async () => await get(id) === "before first second" && await kept() === 0), "fallback: the newer text is back and saved, nothing left put aside", `${await get(id)}, ${await kept()} kept`);
      const titles = (await invoke("list_objects", { limit: 100 })).map((object) => object.title);
      check(titles.length === 1, "fallback: no extra note", titles.join());
      return;
    }

    // A save that fails and then lands: nothing stays put aside.
    free = await hold(db);
    await type(" first");
    await failed();
    check(await kept() === 1, `${how}: the refused text is put aside`);
    await free();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    check(await until(async () => await get(id) === "before first" && await kept() === 0), `${how}: after a save nothing stays put aside`, `${await get(id)}, ${await kept()} kept`);

    // The app ends in that state.
    free = await hold(db);
    await type(" second");
    await failed();
    await end();
    await free();
    await attach("--reuse");
    await open("Plan");
    check(await until(async () => (await editor()).includes("before first second")), `${how}: the typed text is back`, await editor());
    check(await until(async () => await get(id) === "before first second" && await kept() === 0), `${how}: and saved, with nothing left put aside`, `${await get(id)}, ${await kept()} kept`);

    if (how === "quit") return; // closing with the database held takes about a minute

    // Again, and the note gets newer text before the app is back.
    await invoke("update_object", { id, props: JSON.stringify({ _protected: true }) });
    free = await hold(db);
    await type(" third");
    await failed();
    await end();
    await free();
    const file = new DatabaseSync(db);
    file.prepare("UPDATE objects SET content = ?, updated_at = updated_at + 5000 WHERE id = ?").run(doc(paragraph("newer from elsewhere")), id);
    file.close();
    await attach("--reuse");
    await open("Plan");
    const copies = async () => (await invoke("list_objects", { limit: 100 })).filter((object) => object.title === "Plan (unsaved text)");
    check(await until(async () => (await copies()).length > 0), `${how}: text that no longer fits becomes a note of its own`);
    check(await page.getByText("has changed since your last text was typed").first().waitFor({ timeout: 3000 }).then(() => true, () => false), `${how}: a message says so`);
    if (process.env.UD_SHOTS) await page.screenshot({ path: path.join(process.env.UD_SHOTS, `unsaved-draft-${how}.png`) });
    await sleep(1500);
    const made = await copies();
    check(made.length === 1 && words(await invoke("get_object", { id: made[0].id })) === "before first second third", `${how}: once, with all of the text`, JSON.stringify(made.map(words)));
    check(made.length === 1 && JSON.parse(made[0].props || "{}")._protected === true, `${how}: and still protected from AI`, made[0]?.props);
    check(await get(id) === "newer from elsewhere", `${how}: the newer text stays`, await get(id));
    check(await kept() === 0, `${how}: nothing stays put aside`, String(await kept()));
  } catch (error) {
    check(false, `${how}: scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/unsaved-draft\.cjs:\d+/g) || []).join(" ")}`);
    if (process.env.UD_SHOTS) await page?.screenshot({ path: path.join(process.env.UD_SHOTS, `unsaved-draft-crash-${how}.png`) }).catch(() => {});
  } finally {
    await free();
    await browser?.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

(async () => {
  await Promise.all(["killed", "quit", "fallback"].map(run));
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
