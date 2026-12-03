// NO-127 pre-release fixes, checked in a running sandbox:
//   menu    - the + create menu shows whole, inside the window, its first and
//             last items on top, and the sidebar gets no horizontal scrollbar
//             (CREATE-MENU-FIXED).
//   reveal  - opening a nested note scrolls only the tree: the brand and the +
//             button stay in view and the row lands inside both scrollports
//             (TREE-REVEAL-SCROLLS-TREE-ONLY).
//   editor  - (EN only) a bullet list followed by a checklist keeps the
//             checklist after an edit and a reopen; a pasted bare ``` fence gets
//             its detected language, a pasted ```text fence stays text.
//
// Needs the demo sandbox (`npm run demo -- --name <n> [--skip-build]`), resized
// with `sandbox.cjs stop <n> --keep` / `start <n> --reuse --size WxH`.
//
//   CDP=http://127.0.0.1:9301 [SHOTS=<dir>] [TAG=1460x740] [LANG_CODE=en|pl]
//   [PARTS=menu,reveal,editor] [SHORT_REVEAL=1] NODE_PATH=<playwright-core> node prerelease-no127.cjs
//
// Exit code 1 on any failure.
const { chromium } = require("playwright-core");
const path = require("node:path");

const CDP = process.env.CDP;
const SHOTS = process.env.SHOTS;
const TAG = process.env.TAG || "window";
const LANG_CODE = process.env.LANG_CODE || "en";
const PARTS = new Set((process.env.PARTS || "menu,reveal,editor").split(","));
const SHORT_REVEAL = process.env.SHORT_REVEAL === "1";
if (!CDP) throw new Error("Set CDP to the sandbox's cdp URL (sandbox.cjs start prints it)");
if (/:9222\b/.test(CDP)) throw new Error("Port 9222 is the real app. Use a sandbox.");

let failures = 0;
function check(ok, what, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} [${TAG} ${LANG_CODE}] ${what}${detail ? ` (${detail})` : ""}`);
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `no127-${name}-${TAG}-${LANG_CODE}.png`) }); };

async function closeSearch(page) {
  if (await page.locator(".core-sidebar-tree-scroll").isHidden()) await page.locator(".core-search-action").click();
  await page.locator(".core-sidebar-tree-scroll").waitFor({ state: "visible", timeout: 5000 });
}

async function openBySearch(page, title, { preserveSidebarScroll = false } = {}) {
  const search = page.locator(".core-search input");
  if (!(await search.isVisible())) await page.locator(".core-search-action").click();
  await search.fill(title);
  const heading = page.locator("strong").and(page.getByText(title, { exact: true }));
  const hit = page.locator(".core-search-hit", { has: heading }).first();
  await hit.waitFor({ timeout: 8000 });
  // Playwright scrolls clipped search hits into view before clicking them.
  // The reveal check isolates the scroll caused by opening the note.
  if (preserveSidebarScroll) await hit.evaluate((button) => button.click());
  else await hit.click();
  await closeSearch(page);
}

async function checkMenu(page) {
  await page.evaluate(() => { document.querySelector(".core-sidebar-content").scrollTop = 0; });
  await page.locator(".core-new-button").click();
  const menu = page.locator(".core-create-menu-described");
  await menu.waitFor({ timeout: 5000 });
  await page.waitForTimeout(250);
  const box = await page.evaluate(() => {
    const menu = document.querySelector(".core-create-menu-described");
    const r = menu.getBoundingClientRect();
    const content = document.querySelector(".core-sidebar-content");
    const hit = (button) => {
      const b = button.getBoundingClientRect();
      const found = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return Boolean(found && button.contains(found));
    };
    const buttons = [...menu.querySelectorAll(":scope > button")];
    const firstOnTop = hit(buttons[0]);
    menu.scrollTop = menu.scrollHeight;
    const last = buttons[buttons.length - 1];
    const lr = last.getBoundingClientRect();
    return {
      rect: [r.left, r.top, r.right, r.bottom].map(Math.round),
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      items: buttons.length,
      firstOnTop,
      lastOnTop: hit(last),
      lastInside: lr.top >= r.top - 1 && lr.bottom <= r.bottom + 1,
      sidebarOverflowX: content.scrollWidth - content.clientWidth,
      pageOverflowX: document.documentElement.scrollWidth - innerWidth,
    };
  });
  check(box.inside, "+ menu lies inside the window", `rect ${box.rect.join(",")}, ${box.items} items`);
  check(box.firstOnTop, "+ menu first item is on top");
  check(box.lastOnTop && box.lastInside, "+ menu last item (More with plugins) is reachable and on top");
  check(box.sidebarOverflowX <= 0 && box.pageOverflowX <= 0, "no horizontal scrollbar in the sidebar or page", `sidebar ${box.sidebarOverflowX}, page ${box.pageOverflowX}`);
  await page.evaluate(() => { document.querySelector(".core-create-menu-described").scrollTop = 0; });
  await shot(page, "create-menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached", timeout: 3000 });
}

async function checkReveal(page, title) {
  await page.evaluate(() => {
    document.querySelector(".core-sidebar-content").scrollTop = 0;
    document.querySelector(".core-sidebar-tree-scroll").scrollTop = 0;
  });
  await openBySearch(page, title, { preserveSidebarScroll: true });
  await page.waitForTimeout(1200);
  const seen = await page.evaluate(() => {
    const content = document.querySelector(".core-sidebar-content");
    const outer = content.getBoundingClientRect();
    const brand = document.querySelector(".core-brand").getBoundingClientRect();
    const plus = document.querySelector(".core-new-button").getBoundingClientRect();
    const port = document.querySelector(".core-sidebar-tree-scroll").getBoundingClientRect();
    const row = document.querySelector(".core-sidebar-tree-scroll .core-object-row.is-selected");
    const r = row?.getBoundingClientRect();
    return {
      contentScrollTop: content.scrollTop,
      brandVisible: brand.top >= 0 && brand.bottom <= innerHeight,
      plusVisible: plus.top >= 0 && plus.bottom <= innerHeight,
      rowInside: Boolean(r) && r.top >= port.top - 1 && r.bottom <= port.bottom + 1,
      rowInsideOuter: Boolean(r) && r.top >= outer.top - 1 && r.bottom <= outer.bottom + 1,
      treeClipped: port.bottom > outer.bottom + 1,
      row: r ? [Math.round(r.top), Math.round(r.bottom)] : null,
      port: [Math.round(port.top), Math.round(port.bottom)],
      outer: [Math.round(outer.top), Math.round(outer.bottom)],
    };
  });
  check(seen.contentScrollTop === 0 && seen.brandVisible && seen.plusVisible, `opening "${title}" keeps the brand and + in view`, `sidebar scrollTop ${seen.contentScrollTop}`);
  check(seen.rowInside, `opening "${title}" puts its row inside the tree port`, `row ${seen.row}, port ${seen.port}`);
  check(seen.rowInsideOuter, `opening "${title}" puts its row inside the sidebar viewport`, `row ${seen.row}, sidebar ${seen.outer}`);
  if (SHORT_REVEAL) check(seen.treeClipped, "the short window clips the tree port", `port ${seen.port}, sidebar ${seen.outer}`);
  await shot(page, `reveal-${title.replace(/\W+/g, "-").toLowerCase()}`);
}

async function paste(page, text) {
  await page.evaluate(async (value) => {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([value], { type: "text/plain" }) })]);
  }, text);
  await page.keyboard.press("Control+v");
  await page.waitForTimeout(400);
}

async function newNote(page, title) {
  await page.locator(".core-new-button").click();
  await page.locator(".core-create-menu-described button", { hasText: "New note" }).first().click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
  await page.locator(".core-title-input").fill(title);
  await page.locator(".core-object-row", { hasText: title }).first().waitFor();
  await page.locator(".core-editor [contenteditable=true], [contenteditable=true]").first().click();
}

async function checkEditor(page, context) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const editor = page.locator("[contenteditable=true]").first();
  const stamp = Date.now().toString(36);

  // 1. Bullet list, then a checklist: kept after an edit and a reopen.
  const listTitle = `NO-127 lists ${stamp}`;
  await newNote(page, listTitle);
  await paste(page, "- Bullet\n- [ ] Task");
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" more");
  await page.waitForTimeout(1200);
  await openBySearch(page, "Demo · every editor block");
  await page.waitForTimeout(600);
  await openBySearch(page, listTitle);
  await page.waitForTimeout(800);
  const lists = await editor.evaluate((root) => ({
    tasks: [...root.querySelectorAll("ul.core-md-task-list > li")].map((li) => li.textContent.replace(/​/g, "").trim()),
    bullets: [...root.querySelectorAll("ul.core-md-list:not(.core-md-task-list) > li")].map((li) => li.textContent.trim()),
    literal: root.textContent.includes("[ ]"),
  }));
  check(lists.tasks.length === 1 && lists.tasks[0].startsWith("Task") && lists.bullets.join("|") === "Bullet" && !lists.literal,
    "bullet list then checklist survives an edit and a reopen", JSON.stringify(lists));
  await shot(page, "lists-reopened");

  // 8. A bare pasted fence gets a language; a named one keeps it.
  const codeTitle = `NO-127 fences ${stamp}`;
  await newNote(page, codeTitle);
  await paste(page, "```\nconst add = (a, b) => a + b;\nconsole.log(add(1, 2));\n```");
  const bare = await editor.evaluate((root) => root.querySelector("pre.core-code-block")?.dataset.lang ?? null);
  check(bare === "javascript", "a pasted bare fence gets the detected language", `lang ${JSON.stringify(bare)}`);
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await paste(page, "```text\nconst kept = () => 1;\n```");
  const langs = await editor.evaluate((root) => [...root.querySelectorAll("pre.core-code-block")].map((pre) => pre.dataset.lang));
  check(langs.includes("text"), "a pasted ```text fence stays text", JSON.stringify(langs));
  await shot(page, "fences");
}

(async () => {
  const browser = await chromium.connectOverCDP(CDP);
  const context = browser.contexts()[0];
  const page = context.pages()[0];
  try {
    await page.waitForLoadState("domcontentloaded");
    const current = await page.evaluate(() => localStorage.getItem("notible-language"));
    if (current !== LANG_CODE) {
      await page.evaluate((value) => localStorage.setItem("notible-language", value), LANG_CODE);
      await page.reload();
    }
    await page.locator(".core-sidebar-content").waitFor({ timeout: 30000 });
    await page.waitForTimeout(1000);
    console.log(`viewport ${await page.evaluate(() => `${innerWidth}x${innerHeight}`)}`);
    if (PARTS.has("menu")) await checkMenu(page);
    if (PARTS.has("reveal")) {
      for (const title of ["Gantt dependency sample", "Linked target"]) await checkReveal(page, title);
    }
    if (PARTS.has("editor") && LANG_CODE === "en") await checkEditor(page, context);
  } finally {
    await browser.close();
  }
  console.log(failures ? `${failures} failure(s)` : "prerelease-no127: all checks passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
