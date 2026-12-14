// NO-124: the sidebar footer links (Help, Settings) stay
// visible and clickable with the Nib dock in the sidebar, in every state:
// Sidebar widgets collapsed and expanded, Nib idle and expanded. Opening Nib
// must not reflow the editor. With REVEAL=<folder title>, opening that tree
// row must leave it inside the tree port (NO-116).
//
// Needs a sandbox with Nib installed and an object open, e.g. `npm run demo`
// then `sandbox.cjs stop demo --keep` / `start demo --reuse --size 1460x740`.
//
//   CDP=http://127.0.0.1:9301 [SHOTS=<dir>] [TAG=1460x740] [THEME=day|night]
//   [REVEAL="Demo folder"] NODE_PATH=<playwright-core> node sidebar-footer-hit.cjs
//
// Exit code 1 on any failure.
const { chromium } = require("playwright-core");
const path = require("node:path");

const CDP = process.env.CDP;
const SHOTS = process.env.SHOTS;
const TAG = process.env.TAG || "window";
const THEME = process.env.THEME;
const REVEAL = process.env.REVEAL;
if (!CDP) throw new Error("Set CDP to the sandbox's cdp URL (sandbox.cjs start prints it)");
if (/:9222\b/.test(CDP)) throw new Error("Port 9222 is the real app. Use a sandbox.");

// Import Markdown moved into the + menu (NO-261).
const LINKS = ["Help", "Settings"];
let failures = 0;
function check(ok, what, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} [${TAG}${THEME ? ` ${THEME}` : ""}] ${what}${detail ? ` (${detail})` : ""}`);
}

/** Every footer link: inside the window and the topmost element at its centre and near both edges. */
async function hitTest(page) {
  return page.evaluate((labels) => labels.map((label) => {
    const button = [...document.querySelectorAll(".core-sidebar-utilities button")].find((candidate) => candidate.textContent.trim() === label);
    if (!button) return { label, found: false };
    const r = button.getBoundingClientRect();
    const xs = [r.left + 6, r.left + r.width / 2];
    const ys = [r.top + 3, r.top + r.height / 2, r.bottom - 3];
    const blockers = [];
    for (const x of xs) for (const y of ys) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !button.contains(hit)) blockers.push(hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}` : "nothing");
    }
    return { label, found: true, top: Math.round(r.top), bottom: Math.round(r.bottom), inWindow: r.top >= 0 && r.bottom <= innerHeight && r.height > 0, blockers };
  }), LINKS);
}

async function assertFooter(page, state) {
  for (const result of await hitTest(page)) {
    if (!result.found) { check(false, `${state}: ${result.label} exists`); continue; }
    check(result.inWindow && result.blockers.length === 0, `${state}: ${result.label} visible and on top`, `y ${result.top}-${result.bottom}${result.blockers.length ? `, covered by ${[...new Set(result.blockers)].join(", ")}` : ""}`);
  }
}

const rect = (page, selector) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(","); }, selector);

async function setWidgets(page, expanded) {
  const toggle = page.locator(".core-sidebar-widgets-toggle").first();
  if (!(await toggle.count())) return false;
  if ((await toggle.getAttribute("aria-expanded")) !== String(expanded)) await toggle.click();
  await page.waitForTimeout(250);
  return (await toggle.getAttribute("aria-expanded")) === String(expanded);
}

async function setNib(page, open) {
  const isOpen = async () => (await page.locator(".core-sidebar .nib-panel").count()) > 0;
  if (open && !(await isOpen())) await page.locator(".core-sidebar .nib-wake").click();
  if (!open && (await isOpen())) await page.locator(".core-sidebar .nib-close").click();
  await page.waitForTimeout(300);
  return (await isOpen()) === open;
}

(async () => {
  const browser = await chromium.connectOverCDP(CDP);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.waitForLoadState("domcontentloaded");
    if (THEME) {
      await page.evaluate((theme) => localStorage.setItem("notible-core-theme", theme), THEME);
      await page.reload();
    }
    await page.locator(".core-sidebar-utilities").waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    const size = await page.evaluate(() => `${innerWidth}x${innerHeight}`);
    console.log(`viewport ${size}`);

    // An open note: the corner shows on the notes screen, and the editor is what must not move.
    if (!(await page.locator(".core-editor-toolbar").count())) {
      const row = page.locator(".core-sidebar-tree-scroll .core-object-row").first();
      await row.click();
      await page.locator(".core-editor-toolbar").waitFor({ timeout: 10000 });
    }
    await page.mouse.move(900, 400);
    await page.mouse.down(); await page.mouse.up(); // dismisses Nib's intro bubble if any
    check(await page.locator(".core-sidebar .core-corner .nib").count() > 0, "Nib is docked in the sidebar");

    for (const widgets of [false, true]) {
      const widgetsSet = await setWidgets(page, widgets);
      const widgetsName = widgetsSet ? `widgets ${widgets ? "expanded" : "collapsed"}` : "no widgets panel";
      check(await setNib(page, false), `${widgetsName}: Nib idle`);
      const mainIdle = await rect(page, ".core-main");
      const editorIdle = await rect(page, ".core-title-input");
      await assertFooter(page, `${widgetsName}, Nib idle`);
      if (SHOTS && !widgets) await page.screenshot({ path: path.join(SHOTS, `footer-${TAG}-${THEME || "theme"}-nib-idle.png`) });
      check(await setNib(page, true), `${widgetsName}: Nib expanded`);
      await assertFooter(page, `${widgetsName}, Nib expanded`);
      check(await rect(page, ".core-main") === mainIdle && await rect(page, ".core-title-input") === editorIdle, `${widgetsName}: opening Nib does not move the editor`, `${mainIdle} / ${editorIdle}`);
      const nib = await page.evaluate(() => { const r = document.querySelector(".core-sidebar .nib-panel").getBoundingClientRect(); const f = document.querySelector(".core-sidebar-utilities").getBoundingClientRect(); return { panelBottom: Math.round(r.bottom), footerTop: Math.round(f.top), top: Math.round(r.top) }; });
      check(nib.panelBottom <= nib.footerTop && nib.top >= 0, `${widgetsName}: Nib panel ends above the footer and fits the window`, JSON.stringify(nib));
      if (SHOTS && !widgets) await page.screenshot({ path: path.join(SHOTS, `footer-${TAG}-${THEME || "theme"}-nib-expanded.png`) });
      // A real click lands on Settings while Nib is open.
      await page.locator(".core-sidebar-utilities button", { hasText: "Settings" }).click({ trial: true, timeout: 3000 }).then(() => check(true, `${widgetsName}: Playwright can click Settings with Nib open`), (error) => check(false, `${widgetsName}: Playwright can click Settings with Nib open`, error.message.split("\n")[0]));
      await setNib(page, false);
    }
    await setWidgets(page, false);

    if (REVEAL) {
      const target = page.locator(".core-sidebar-tree-scroll .core-object-row", { hasText: REVEAL }).first();
      await target.scrollIntoViewIfNeeded();
      await target.click();
      await page.waitForTimeout(1200);
      const seen = await page.evaluate(() => {
        const port = document.querySelector(".core-sidebar-tree-scroll").getBoundingClientRect();
        const row = document.querySelector(".core-sidebar-tree-scroll .core-object-row.is-selected");
        if (!row) return null;
        const r = row.getBoundingClientRect();
        return { inside: r.top >= port.top - 1 && r.bottom <= port.bottom + 1, row: [Math.round(r.top), Math.round(r.bottom)], port: [Math.round(port.top), Math.round(port.bottom)], title: row.textContent.trim().slice(0, 40) };
      });
      check(Boolean(seen?.inside), `opening "${REVEAL}" leaves its tree row inside the tree port`, JSON.stringify(seen));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `reveal-${TAG}-${THEME || "theme"}.png`) });
    }
  } finally {
    await browser.close();
  }
  console.log(failures ? `${failures} failure(s)` : "sidebar-footer-hit: all checks passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
