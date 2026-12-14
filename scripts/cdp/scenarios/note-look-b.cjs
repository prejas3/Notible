// Scenario (NO-256): the note page, variant B of NO-248.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/note-look-b.cjs
//   NLB_SHOTS=<dir>   save screenshots per size and theme (UI cleanliness gate)
//   NLB_SIZES=1024x700,1920x1080
//
// Per size (real window size via `sandbox start --size`), in a fresh sandbox:
// the header is the title, a Properties icon (narrow windows only) and one ⋯
// "Note actions" (Move to…, Download, Print, Version history, a separator, Move
// to trash in the danger colour); no outlined buttons; the title lines up with
// the body. The routine save status is visually hidden; a slow save (> 2 s) and
// a failed one show a line under the title, and Try again saves. A failed save
// shows only that line (no toast, no raw "database is locked") and nothing in the
// header or body moves (NO-259); leaving a note whose save fails gives one plain
// toast, and its text comes back when it is reopened. The footer is
// one line (backlinks, words, Edited HH:MM) with Created and characters in its
// tooltip; the backlinks unfold from the count with their snippet as text.
// Spelling marks are off until Settings → Editor → Check spelling. The "/" menu
// has a hint, group headings, one Heading row with 1–6 chips, a description on
// the highlighted row only, a fade while more is below; ← → Enter, "/h3" and a
// chip click insert the right heading. Move to trash from ⋯ has Undo.
// Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync, spawn } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, doc, paragraph } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.NLB_SIZES || "1024x700,1920x1080").split(",");
const shots = process.env.NLB_SHOTS;
const BODY = ["## Meeting notes", "Some **bold** text and a [link](https://example.com).", "- [ ] Follow up", "- [x] Sent", "> A quote", "We recieve teh agenda tomorow."];
const MENU = ["Move to…", "Download as Markdown (.md)", "Print / Save as PDF", "Version history", "Move to Trash"];

async function home(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
}

async function open(page, title) {
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first().click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(500);
}

async function caretAtEnd(page) {
  await page.locator(".core-editor-content").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+End");
}

const lastBlock = (page) => page.evaluate(() => { const last = [...document.querySelector(".core-editor-content").children].filter((el) => el.textContent.replace(/\u200b/g, "").trim()).at(-1); return last ? `${last.tagName}:${last.textContent.trim()}` : ""; });

/**
 * Hold the sandbox database's write lock for `ms` from another process, as a
 * busy disk or another writer would. Saves wait for it (busy_timeout 5 s): a
 * shorter hold makes a slow save, a longer one a failed save. Resolves once the
 * lock is held; `.done` once it is released.
 */
function holdWriteLock(dbPath, ms) {
  const child = spawn(process.execPath, ["-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN IMMEDIATE");
    console.log("locked");
    setTimeout(() => { try { db.exec("ROLLBACK"); db.close(); } catch {} }, Number(process.argv[2]));
  `, dbPath, String(ms)], { stdio: ["ignore", "pipe", "inherit"] });
  const done = new Promise((resolve) => child.on("exit", resolve));
  const locked = new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => { if (String(chunk).includes("locked")) resolve(); });
    child.on("exit", () => reject(new Error("the lock process ended before locking")));
  });
  return Object.assign(locked, { done });
}

async function checkPage(page, invoke, size, ids, dbPath) {
  const wide = Number(size.split("x")[0]) >= 1200;
  await open(page, "Look");
  // Header.
  const header = page.locator(".core-editor-toolbar");
  check(await header.locator(".core-note-action, .core-button-secondary").count() === 0, `${size}: no outlined buttons in the note header`);
  const more = page.getByRole("button", { name: "Note actions", exact: true });
  check(await more.count() === 1, `${size}: one ⋯ "Note actions" in the header`);
  const props = page.locator(".core-properties-toggle");
  const propsShown = await props.isVisible();
  check(wide ? !propsShown : propsShown && (await props.textContent()).trim() === "" && await props.getAttribute("aria-label") === "Properties", `${size}: the Properties toggle is ${wide ? "hidden (the panel is always shown)" : "an icon named Properties"}`);
  const align = await page.evaluate(() => {
    const title = document.querySelector(".core-title-input");
    const style = getComputedStyle(title);
    const titleLeft = title.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
    const walker = document.createTreeWalker(document.querySelector(".core-editor-content"), NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
    const node = walker.nextNode();
    const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, 1);
    const more = document.querySelector('[aria-label="Note actions"]').getBoundingClientRect();
    const body = document.querySelector(".core-editor-content").getBoundingClientRect();
    return { titleLeft: Math.round(titleLeft), bodyLeft: Math.round(range.getBoundingClientRect().left), moreRight: Math.round(more.right), bodyRight: Math.round(body.right) };
  });
  check(Math.abs(align.titleLeft - align.bodyLeft) <= 3, `${size}: the title lines up with the body text`, JSON.stringify(align));
  check(align.moreRight <= align.bodyRight + 2, `${size}: ⋯ sits within the note column`, JSON.stringify(align));

  // ⋯ menu.
  await more.click();
  const menu = await page.evaluate(() => {
    const list = document.querySelector(".core-actions-menu-list");
    const items = [...list.querySelectorAll("[role=menuitem]")];
    const trash = items.find((item) => item.textContent.trim() === "Move to Trash");
    return { items: items.map((item) => item.textContent.trim()), separator: Boolean(trash?.parentElement.querySelector("hr")), danger: Boolean(trash?.classList.contains("core-menu-item-danger")), inWindow: list.getBoundingClientRect().right <= innerWidth && list.getBoundingClientRect().left >= 0 };
  });
  check(JSON.stringify(menu.items) === JSON.stringify(MENU) && menu.separator && menu.danger && menu.inWindow, `${size}: ⋯ lists Move to…, Download, Print, Version history, a separator and Move to trash in red`, JSON.stringify(menu));
  await page.getByRole("menuitem", { name: "Version history", exact: true }).click();
  check(await page.locator(".core-history-panel").isVisible(), `${size}: ⋯ → Version history opens the panel`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await more.focus();
  await page.keyboard.press("Enter");
  check(await page.evaluate(() => document.activeElement?.textContent?.trim()) === "Move to…", `${size}: Enter opens ⋯ on its first item`);
  await page.keyboard.press("Escape");

  // Spelling marks: off.
  check(await page.locator(".core-editor-content").getAttribute("spellcheck") === "false", `${size}: spelling marks are off by default`);

  // Save status: hidden while saving normally.
  await caretAtEnd(page);
  await page.keyboard.type(" ok");
  await page.locator(".core-dirty.is-saved").waitFor({ timeout: 8000 });
  const dirtyBox = await page.locator(".core-dirty").boundingBox();
  check(Boolean(dirtyBox && dirtyBox.width <= 1 && dirtyBox.height <= 1) && await page.locator(".core-save-alert").count() === 0, `${size}: a normal save shows nothing (status kept for screen readers only)`, JSON.stringify(dirtyBox));
  // Slow save.
  const slowLock = holdWriteLock(dbPath, 4500);
  await slowLock;
  await page.keyboard.type("!");
  const slow = page.locator(".core-save-alert", { hasText: "Still saving…" });
  const slowShown = await slow.waitFor({ timeout: 5500 }).then(() => true, () => false);
  if (shots && slowShown) await page.screenshot({ path: path.join(shots, `no256-slow-save-${size}.png`) });
  check(slowShown, `${size}: a save over 2 s shows "Still saving…" under the title`);
  await slowLock.done;
  await slow.waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  check(await page.locator(".core-save-alert").count() === 0, `${size}: the line goes when the slow save lands`);
  // NO-259: the header's icons and the body stay put while the line shows.
  const layout = () => page.evaluate(() => {
    const top = (selector) => { const el = document.querySelector(selector); return el && el.getClientRects().length ? Math.round(el.getBoundingClientRect().top) : null; };
    return { more: top('[aria-label="Note actions"]'), props: top(".core-properties-toggle"), body: top(".core-editor-content") };
  });
  const before = await layout();
  const failLock = holdWriteLock(dbPath, 8000);
  await failLock;
  await page.keyboard.type("?");
  const failed = page.locator(".core-save-alert.is-failed");
  const failShown = await failed.waitFor({ timeout: 9000 }).then(() => true, () => false);
  check(failShown && (await failed.textContent()).includes("Not saved yet"), `${size}: a failed save says so under the title, with Try again`);
  const during = await layout();
  check(JSON.stringify(during) === JSON.stringify(before), `${size}: ⋯, Properties and the body don't move while the line shows`, JSON.stringify({ before, during }));
  const alertBox = await failed.boundingBox();
  const bodyBox = await page.locator(".core-editor-content").boundingBox();
  check(Boolean(alertBox && bodyBox && alertBox.y + alertBox.height <= bodyBox.y), `${size}: the line sits above the body, not over it`, JSON.stringify({ alertBox, bodyBox }));
  await page.waitForTimeout(300);
  const toasts = await page.locator(".core-alert").allTextContents();
  check(toasts.length === 0 && !(await page.locator("body").innerText()).includes("database is locked"), `${size}: one message only: no toast, no raw "database is locked"`, JSON.stringify(toasts));
  if (shots && failShown) await page.screenshot({ path: path.join(shots, `no259-failed-save-${size}.png`) });
  await failLock.done;
  await failed.getByRole("button", { name: "Try again", exact: true }).click().catch(() => {});
  await failed.waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  const stored = JSON.stringify(await invoke("get_object", { id: ids.Look }));
  check(await page.locator(".core-save-alert").count() === 0 && stored.includes("tomorow. ok!?"), `${size}: Try again saves and the line goes`);
  // NO-259: a note left while its save fails gets one plain toast, and the text comes back.
  const leftLock = holdWriteLock(dbPath, 8000);
  await leftLock;
  await caretAtEnd(page); // Try again left focus on its (now gone) button
  await page.keyboard.type("%");
  await open(page, "Other note");
  const leftToast = page.locator(".core-alert");
  const leftShown = await leftToast.waitFor({ timeout: 9000 }).then(() => true, () => false);
  const leftText = leftShown ? await leftToast.textContent() : "";
  check(leftText.includes("Notible couldn't save “Look” just now") && !leftText.includes("database"), `${size}: leaving a note whose save fails shows one plain toast`, leftText);
  check(await page.locator(".core-save-alert").count() === 0, `${size}: the other note shows no "Not saved yet" line`);
  await leftLock.done;
  await page.locator(".core-alert button").first().click({ timeout: 1000 }).catch(() => {});
  await open(page, "Look");
  let restored = false;
  for (let i = 0; i < 20 && !restored; i += 1) {
    restored = JSON.stringify(await invoke("get_object", { id: ids.Look })).includes("tomorow. ok!?%");
    if (!restored) await page.waitForTimeout(500);
  }
  check(restored, `${size}: reopening it brings the text back and saves it`);
  await page.locator(".core-error-dismiss, .core-alert button").first().click({ timeout: 1000 }).catch(() => {});

  // Footer.
  const footer = page.locator(".core-editor-stats");
  const footerText = (await footer.innerText()).replace(/\s+/g, " ").trim();
  const tip = await footer.getAttribute("title");
  check(/^1 backlink\b.* \d+ words Edited \d{1,2}:\d{2}( [AP]M)?$/.test(footerText), `${size}: the footer is one line: backlinks · words · Edited HH:MM`, footerText);
  check(/Created /.test(tip ?? "") && /Edited .*:\d\d:\d\d/.test(tip ?? "") && /characters/.test(tip ?? ""), `${size}: Created, full times and characters are in the footer's tooltip`, tip);
  const footerBox = await footer.boundingBox();
  check(Boolean(footerBox && footerBox.height < 30), `${size}: the footer stays on one line`, JSON.stringify(footerBox));
  check(await page.locator(".core-backlink-row").count() === 0, `${size}: backlinks are folded at first`);
  await page.locator(".core-backlinks-toggle").click();
  const snippet = await page.locator(".core-backlink-row small").first().textContent().catch(() => "");
  check(snippet === "Links to Look and more detail.", `${size}: the backlink snippet reads as text`, snippet);
  check(await page.locator(".core-backlinks-toggle").getAttribute("aria-expanded") === "true", `${size}: the count says it is open`);

  // Spelling switch.
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.locator(".core-settings-nav button", { hasText: "Editor" }).first().click();
  const spell = page.getByRole("switch", { name: "Check spelling" }).or(page.getByRole("checkbox", { name: "Check spelling" }));
  await spell.first().click({ force: true });
  await open(page, "Look");
  check(await page.locator(".core-editor-content").getAttribute("spellcheck") === "true", `${size}: Settings → Editor → Check spelling turns the marks on`);
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.locator(".core-settings-nav button", { hasText: "Editor" }).first().click();
  await spell.first().click({ force: true });
  await open(page, "Look");
  check(await page.locator(".core-editor-content").getAttribute("spellcheck") === "false", `${size}: and off again`);

  // The "/" menu.
  await caretAtEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  const slash = page.locator(".core-slash-menu");
  await slash.waitFor({ timeout: 4000 });
  await page.waitForTimeout(200);
  const state = await page.evaluate(() => {
    const menu = document.querySelector(".core-slash-menu");
    const options = [...menu.querySelectorAll("[role=option]")];
    return {
      hint: menu.querySelector(".core-slash-hint")?.textContent,
      groups: [...menu.querySelectorAll(".core-slash-group")].map((group) => group.textContent),
      first: options[0]?.querySelector("strong")?.textContent,
      chips: options[0]?.querySelectorAll(".core-slash-chip").length,
      headingRows: options.filter((option) => /^Heading/.test(option.querySelector("strong")?.textContent ?? "")).length,
      smalls: menu.querySelectorAll("small").length,
      fade: getComputedStyle(menu).getPropertyValue("--core-slash-fade").trim(),
      scrolls: menu.scrollHeight > menu.clientHeight,
    };
  });
  check(state.hint === "Type to filter · ↑↓ to choose · Enter", `${size}: the "/" menu starts with a hint line`, state.hint);
  check(JSON.stringify(state.groups.slice(0, 4)) === JSON.stringify(["Text", "Lists", "Blocks", "Insert"]), `${size}: group headings Text, Lists, Blocks, Insert (then Create)`, JSON.stringify(state.groups));
  check(state.first === "Heading" && state.chips === 6 && state.headingRows === 1, `${size}: one Heading row with six level chips`, JSON.stringify(state));
  check(state.smalls === 1, `${size}: only the highlighted row has a description`, String(state.smalls));
  check(!state.scrolls || state.fade === "28px", `${size}: a fade at the bottom while more rows are below`, JSON.stringify(state));
  if (shots) await page.screenshot({ path: path.join(shots, `no256-slash-${size}-${await theme(page)}.png`) });
  await page.keyboard.press("ArrowDown");
  check(await page.locator(".core-slash-row.is-active strong").textContent() === "Bullet list" && await slash.locator("small").count() === 1, `${size}: ↓ moves to Bullet list, which shows its description`);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp"); // wraps to the last row
  await page.waitForTimeout(250);
  const end = await page.evaluate(() => {
    const menu = document.querySelector(".core-slash-menu");
    const active = menu.querySelector(".core-slash-row.is-active").getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    return { visible: active.bottom <= box.bottom + 1 && active.top >= box.top, fade: getComputedStyle(menu).getPropertyValue("--core-slash-fade").trim() };
  });
  check(end.visible && end.fade === "0px", `${size}: at the last row the list is scrolled to its end and the fade is gone`, JSON.stringify(end));
  await page.keyboard.press("ArrowDown"); // wraps to Heading
  await page.keyboard.press("ArrowRight");
  check(await page.locator(".core-slash-chip.is-picked").textContent() === "2", `${size}: → picks level 2 on the Heading row`);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two");
  check(await lastBlock(page) === "H2:Two", `${size}: ← → and Enter insert that heading`, await lastBlock(page));
  await page.keyboard.press("Enter");
  await page.keyboard.type("/h3");
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Three");
  check(await lastBlock(page) === "H3:Three", `${size}: "/h3" Enter inserts Heading 3`, await lastBlock(page));
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await slash.waitFor({ timeout: 4000 });
  await page.getByRole("button", { name: "Heading 4", exact: true }).click();
  await page.keyboard.type("Four");
  check(await lastBlock(page) === "H4:Four", `${size}: clicking chip 4 inserts Heading 4`, await lastBlock(page));
  await page.locator(".core-dirty.is-saved").waitFor({ timeout: 8000 }).catch(() => {});
  const saved = JSON.stringify(await invoke("get_object", { id: ids.Look }));
  check(saved.includes("## Two") && saved.includes("### Three") && saved.includes("#### Four"), `${size}: the headings are saved as Markdown`);

  // Move to trash, then Undo.
  await more.click();
  await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
  const notice = page.locator(".core-notice", { hasText: "moved to the trash" });
  const trashed = await notice.waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(trashed && (await invoke("list_trash")).some((object) => object.id === ids.Look), `${size}: ⋯ → Move to trash trashes the note, with a notice`);
  await notice.getByRole("button", { name: "Undo", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Look", null, { timeout: 8000 }).catch(() => {});
  check(!(await invoke("list_trash")).some((object) => object.id === ids.Look), `${size}: Undo brings it back`);
}

const theme = (page) => page.evaluate(() => localStorage.getItem("notible-core-theme") === "night" ? "night" : "day");

async function screenshots(page, size, dbPath) {
  for (const stored of [null, "night"]) {
    await page.evaluate((value) => { if (value) localStorage.setItem("notible-core-theme", value); else localStorage.removeItem("notible-core-theme"); }, stored);
    await page.reload();
    await home(page);
    const name = stored ? "night" : "day";
    await open(page, "Look");
    await page.mouse.move(1, 1);
    await page.screenshot({ path: path.join(shots, `no256-note-${size}-${name}.png`) });
    await page.getByRole("button", { name: "Note actions", exact: true }).click();
    await page.screenshot({ path: path.join(shots, `no256-menu-${size}-${name}.png`) });
    await page.keyboard.press("Escape");
    await page.locator(".core-backlinks-toggle").click();
    await page.evaluate(() => { const main = document.querySelector(".core-main"); main.scrollTo(0, main.scrollHeight); });
    await page.mouse.move(1, 1);
    await page.screenshot({ path: path.join(shots, `no256-footer-${size}-${name}.png`) });
    await caretAtEnd(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await page.locator(".core-slash-menu").waitFor({ timeout: 4000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(shots, `no256-slash-${size}-${name}.png`) });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    // NO-259: the failed-save state in this theme.
    const lock = holdWriteLock(dbPath, 7000);
    await lock;
    await page.keyboard.type(".");
    const failed = page.locator(".core-save-alert.is-failed");
    if (await failed.waitFor({ timeout: 9000 }).then(() => true, () => false)) {
      await page.mouse.move(1, 1);
      await page.screenshot({ path: path.join(shots, `no259-failed-save-${size}-${name}.png`) });
    }
    await lock.done;
    await failed.getByRole("button", { name: "Try again", exact: true }).click().catch(() => {});
    await failed.waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  }
}

(async () => {
  for (const size of SIZES) {
    const name = `claude-no256-${size}`;
    const info = JSON.parse(sandboxCli("start", name, "--size", size));
    const browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(15000);
    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    try {
      await home(page);
      const ids = {};
      ids.Other = (await create({ page, invoke }, { title: "Other note", type: "note", content: doc(paragraph("Links to [[Look]] and **more** detail.")) })).id;
      ids.Look = (await create({ page, invoke }, { title: "Look", type: "note", content: doc(...BODY.map(paragraph)) })).id;
      await page.reload();
      await home(page);
      await checkPage(page, invoke, size, ids, path.join(info.dir, "data", "notible.db"));
      if (shots) { await page.reload(); await home(page); await screenshots(page, size, path.join(info.dir, "data", "notible.db")); }
    } catch (error) {
      if (shots) await page.screenshot({ path: path.join(shots, `no256-crash-${size}.png`) }).catch(() => {});
      check(false, `${size}: scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/note-look-b\.cjs:\d+/g) || []).join(" ")}`);
    } finally {
      await browser.close().catch(() => {});
      sandboxCli("stop", name);
    }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
