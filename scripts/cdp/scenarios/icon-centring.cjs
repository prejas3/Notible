// Scenario (NO-289): every icon button draws its icon centred on its own background.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/icon-centring.cjs
//   ICONS_CDP=http://127.0.0.1:93xx   measure a sandbox already seeded with `npm run demo -- --tour`
//                                     (left running) instead of seeding a new one
//   ICONS_SHOTS=<dir>                 hover shots of the sidebar's top rows and footer, both themes
//   ICONS_LIST=1                      print every icon button measured
//
// CCS/1
// M:icon-centring scenario
// RULE:checks ICON-BUTTON-CENTRED (core-only.css)
// FLOW:seed with the demo tour (every official plugin; Nib re-registered as an official package so it
//   takes the footer, as from the market), then per interface size (100 %, 80 %: on a 125 % display the
//   second is one device px per CSS px, the 100 % scaling case) and per theme (Paper, Night):
//   sidebar (top row, plugin views, footer: Settings, widgets with badge, Nib, Help), search, a note,
//   its ⋯ menu, Move to…, a notice (×), a project as Kanban (column + and ⋯, edge arrow), the view
//   picker, a column menu, the list view, the project ⋯ menu, the widgets panel, Notifications, Nib's
//   panel, Settings, Backups and recovery (Trash), Help and every plugin view.
//   On each, every visible icon-only button (one svg or img, or one or two symbol characters such as
//   + × ⋯ ‹ ›, and no other visible text; at most 64 px) has its icon's box centre within 1 device px
//   of the button's box centre, at rest and with :hover, :active and :focus-visible forced.
// Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const shots = process.env.ICONS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const node = (...args) => execFileSync(process.execPath, args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const sandboxCli = (...args) => node(path.join(repo, "scripts/cdp/sandbox.cjs"), ...args);

/** Tags the icon-only buttons on screen (data-icp) and lists them. Runs in the page. */
const MEASURE = () => {
  document.querySelectorAll("[data-icp], [data-icp-face]").forEach((el) => { el.removeAttribute("data-icp"); el.removeAttribute("data-icp-face"); });
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0; };
  const outOfFlow = (el, btn) => { for (let e = el; e && e !== btn; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "absolute" || p === "fixed") return true; } return false; };
  const list = [];
  for (const btn of document.querySelectorAll("button, [role=button], [role=menuitem], [role=tab]")) {
    if (!shown(btn) || btn.closest("[inert], [aria-hidden=true]")) continue;
    const box = btn.getBoundingClientRect();
    if (box.width > 64 || box.height > 64) continue;
    const icons = [...btn.querySelectorAll("svg, img")].filter((icon) => shown(icon) && !icon.parentElement.closest("svg") && !outOfFlow(icon, btn));
    const texts = [];
    const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) if (t.textContent.trim() && !t.parentElement.closest("svg") && !outOfFlow(t.parentElement, btn) && shown(t.parentElement)) texts.push(t);
    let kind = null;
    if (icons.length === 1 && texts.length === 0) kind = "icon";
    else if (icons.length === 0 && texts.length === 1 && /^[^\p{L}\p{N}]{1,2}$/u.test(texts[0].textContent.trim())) kind = "glyph";
    else if (icons.length === 0 && texts.length === 0) {
      // A drawn face (Nib's pixels): one visible element in the flow stands for the icon.
      const kids = [...btn.children].filter((el) => shown(el) && !outOfFlow(el, btn));
      if (kids.length === 1) { kind = "face"; kids[0].setAttribute("data-icp-face", ""); }
    }
    if (!kind) continue;
    const id = String(list.length);
    btn.setAttribute("data-icp", id);
    list.push({ id, kind, label: btn.getAttribute("aria-label") || btn.getAttribute("title") || (kind === "glyph" ? `“${texts[0].textContent.trim()}”` : "") || btn.tagName.toLowerCase(), cls: String(btn.getAttribute("class") || "").trim() });
  }
  return list;
};
/** Icon (or glyph) box centre minus button box centre, in device px. Runs in the page. */
const OFFSET = (id) => {
  const btn = document.querySelector(`[data-icp="${id}"]`);
  if (!btn) return null;
  const outOfFlow = (el) => { for (let e = el; e && e !== btn; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "absolute" || p === "fixed") return true; } return false; };
  let i = null;
  const icon = btn.querySelector("[data-icp-face]") || [...btn.querySelectorAll("svg, img")].find((el) => el.getBoundingClientRect().width > 0 && !el.parentElement.closest("svg") && !outOfFlow(el));
  if (icon) i = icon.getBoundingClientRect();
  else {
    const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const text = t.textContent;
      if (!text.trim() || outOfFlow(t.parentElement)) continue;
      const range = document.createRange();
      range.setStart(t, text.indexOf(text.trim()[0])); range.setEnd(t, text.lastIndexOf(text.trim().slice(-1)) + 1);
      i = range.getBoundingClientRect(); break;
    }
  }
  if (!i) return null;
  const b = btn.getBoundingClientRect();
  return { dx: ((i.left + i.width / 2) - (b.left + b.width / 2)) * devicePixelRatio, dy: ((i.top + i.height / 2) - (b.top + b.height / 2)) * devicePixelRatio };
};

const keyOf = (button) => `${button.label} · ${button.cls.replace(/\bis-(active|open|expanded|selected|visible)\b/gu, "").replace(/\s+/gu, " ").trim()}`;

async function measureScreen(page, cdp, screen, seen, pass) {
  const all = await page.evaluate(MEASURE);
  // A button measured already in this pass (the sidebar is on every screen) is not measured again.
  const fresh = all.filter((button) => !pass.has(keyOf(button)));
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  let bad = 0;
  for (const button of fresh) {
    let worst = { dx: 0, dy: 0, state: "rest" };
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-icp="${button.id}"]` });
    for (const state of [[], ["hover"], ["hover", "active"], ["focus", "focus-visible"]]) {
      if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: state });
      const o = await page.evaluate(OFFSET, button.id);
      if (o && Math.max(Math.abs(o.dx), Math.abs(o.dy)) > Math.max(Math.abs(worst.dx), Math.abs(worst.dy))) worst = { ...o, state: state.join("+") || "rest" };
    }
    if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    const key = keyOf(button);
    seen.set(key, button.kind); pass.add(key);
    if (Math.abs(worst.dx) > 1 || Math.abs(worst.dy) > 1) {
      bad += 1;
      check(false, `${screen}: ${button.label} (${button.kind}) is centred`, `off by dx ${worst.dx.toFixed(1)}, dy ${worst.dy.toFixed(1)} device px (${worst.state}); class "${button.cls}"`);
    }
  }
  check(all.length > 0 && bad === 0, `${screen}: ${all.length} icon buttons (${fresh.length} new), ${bad} off centre`);
}

async function quiet(page) {
  for (let i = 0; i < 3; i += 1) { await page.keyboard.press("Escape"); await page.waitForTimeout(100); }
  await page.mouse.move(900, 700);
}

async function ready(page) {
  await page.locator(".core-sidebar-top .core-new-button").waitFor({ timeout: 60000 });
  await page.locator(".core-sidebar-utilities").waitFor({ timeout: 30000 });
  await page.waitForTimeout(1000);
}

async function hoverShots(page, cdp, tag) {
  const targets = [["top-row", ".core-sidebar-top .core-sidebar-actions", ".core-sidebar-top .core-search-action"], ["views", ".core-nav", ".core-nav button.is-plugin-view"], ["footer", ".core-sidebar-utilities", ".core-sidebar-widgets-toggle"]];
  for (const [name, area, hovered] of targets) {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: hovered });
    if (!nodeId) continue;
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    await page.waitForTimeout(200);
    const box = await page.locator(area).first().boundingBox();
    await page.screenshot({ path: path.join(shots, `${tag}-${name}.png`), clip: { x: Math.max(0, box.x - 6), y: Math.max(0, box.y - 6), width: box.width + 12, height: box.height + 12 } });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  }
}

async function pickView(page, name) {
  await page.locator(".cvp-trigger").click();
  await page.waitForTimeout(250);
  await page.locator("[role=menu], [role=listbox], .cvp-menu").getByText(name, { exact: true }).first().click();
  await page.waitForTimeout(800);
}

const PROJECT = "Festiwal nad Wisłą";
/** [name, open it, (optional) undo what stays open]. Each starts from a quiet app. */
const SCREENS = [
  ["sidebar", async () => {}],
  ["search", async (page) => { if (!(await page.locator(".core-search input").isVisible())) await page.locator(".core-sidebar-top .core-search-action").click(); await page.locator(".core-search input").waitFor(); }],
  ["note", async (page, ctx) => { await openObject(ctx, "Code lab"); await page.getByRole("button", { name: "Note actions", exact: true }).waitFor(); await quiet(page); }],
  ["note ⋯ menu", async (page) => { await page.getByRole("button", { name: "Note actions", exact: true }).click(); await page.getByRole("menuitem", { name: "Move to…" }).waitFor(); }],
  ["Move to… dialog", async (page) => { await page.getByRole("button", { name: "Note actions", exact: true }).click(); await page.getByRole("menuitem", { name: "Move to…" }).click(); await page.waitForTimeout(500); }],
  ["notice", async (page, ctx) => {
    const scratch = await create(ctx, { type: "note", title: `Icon check ${Date.now()}` });
    await openObject(ctx, scratch.title); await quiet(page);
    await page.getByRole("button", { name: "Note actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
    await page.locator(".core-notice .core-notice-close").first().waitFor({ timeout: 5000 });
  }],
  ["project Kanban", async (page, ctx) => { await openObject(ctx, PROJECT); await page.locator(".cvp-trigger").waitFor(); await quiet(page); await pickView(page, "Kanban"); await page.locator(".plugin-view-kanban-col").first().waitFor(); }],
  ["view picker", async (page) => { await page.locator(".cvp-trigger").click(); await page.waitForTimeout(300); }],
  ["Kanban column menu", async (page) => { await page.getByRole("button", { name: "Column actions" }).first().click(); await page.waitForTimeout(300); }],
  ["project list", async (page) => { await pickView(page, "List"); }, async (page) => { await pickView(page, "Kanban"); }],
  ["project ⋯ menu", async (page) => { await page.getByRole("button", { name: "Project actions", exact: true }).click(); await page.waitForTimeout(300); }],
  ["widgets panel", async (page) => { await page.locator(".core-sidebar-widgets-toggle").click(); await page.waitForTimeout(400); }, async (page) => { await page.locator(".core-sidebar-widgets-toggle").click(); }],
  ["Notifications", async (page) => { await page.locator('.core-sidebar-top [data-slot="workspace.ribbon"] button').first().click(); await page.waitForTimeout(500); }],
  ["Nib panel", async (page) => { await page.locator(".core-sidebar-utilities .nib-wake").click(); await page.waitForTimeout(500); }],
  ["Settings", async (page) => { await page.locator(".core-settings-launcher-main").click(); await page.waitForTimeout(800); }],
  ["Backups and recovery", async (page) => { await page.locator(".core-settings-launcher-main").click(); await page.getByRole("button", { name: /Backups and recovery/ }).click(); await page.waitForTimeout(800); }],
  ["Help", async (page) => { await page.getByRole("button", { name: "Help", exact: true }).click(); await page.waitForTimeout(800); }],
];

/** Nib as from the market: an official package takes the footer (a side-loaded copy keeps the captioned dock). */
async function nibInFooter(page, sandboxName) {
  const dir = path.join(repo, "plugins", "notible-nib");
  sandboxCli("pick", sandboxName, dir.split(path.sep).join("/"));
  await page.evaluate(async (raw) => {
    const call = window.__TAURI_INTERNALS__.invoke;
    const picked = await call("pick_folder");
    const m = JSON.parse(raw);
    await call("upsert_plugin_registry", { pluginId: m.id, version: m.version, source: "package", installPath: picked, manifest: JSON.stringify(m), verified: true });
    await call("grant_plugin_trust", { pluginId: m.id, version: m.version });
    await call("set_plugin_registry_state", { pluginId: m.id, version: m.version, pluginState: "active" });
  }, readFileSync(path.join(dir, "plugin.json"), "utf8"));
}

(async () => {
  let browser;
  let started = null;
  try {
    let cdpUrl = process.env.ICONS_CDP;
    let sandboxName;
    if (cdpUrl) {
      sandboxName = JSON.parse(sandboxCli("list")).find((s) => s.cdp === cdpUrl)?.name;
      if (!sandboxName) throw new Error(`no sandbox serves ${cdpUrl}`);
    } else {
      sandboxName = `claude-icon-centring-${process.pid}`.slice(0, 32);
      node(path.join(repo, "scripts/demo/run.cjs"), "--skip-build", "--tour", "--name", sandboxName);
      started = JSON.parse(sandboxCli("list")).find((s) => s.name === sandboxName);
      cdpUrl = started.cdp;
    }
    if (new URL(cdpUrl).port === "9222") throw new Error("9222 is the real Notible; use a sandbox");
    browser = await chromium.connectOverCDP(cdpUrl);
    const page = browser.contexts()[0].pages()[0];
    const ctx = { page, invoke: (c, a = {}) => page.evaluate(([cc, aa]) => window.__TAURI_INTERNALS__.invoke(cc, aa), [c, a]) };
    await ready(page);
    await nibInFooter(page, sandboxName);
    const seen = new Map();
    for (const zoomKeys of [[], ["Control+-", "Control+-", "Control+-"]]) {
      for (const theme of ["paper", "night"]) {
        await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
        await page.reload();
        await ready(page);
        await page.keyboard.press("Control+0");
        for (const key of zoomKeys) await page.keyboard.press(key);
        await page.waitForTimeout(500);
        const dpr = await page.evaluate(() => devicePixelRatio);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("DOM.enable"); await cdp.send("CSS.enable");
        check(await page.locator(".core-sidebar-utilities .nib-wake").isVisible(), `Nib sits in the footer (${theme}, dpr ${dpr})`);
        if (shots) await hoverShots(page, cdp, `${theme}-dpr${dpr}`);
        const views = await page.locator(".core-nav button.is-plugin-view").evaluateAll((els) => els.map((el) => el.getAttribute("title")));
        const screens = [...SCREENS, ...views.map((name) => [`view ${name}`, async (p) => { await p.locator(`.core-nav button[title="${name}"]`).click(); await p.waitForTimeout(1000); }])];
        const pass = new Set();
        for (const [name, go, leave] of screens) {
          await quiet(page);
          try { await go(page, ctx); } catch (error) { check(false, `${name}: reached (${theme}, dpr ${dpr})`, String(error.message).split("\n")[0]); continue; }
          await measureScreen(page, cdp, `${name} (${theme}, dpr ${dpr})`, seen, pass);
          await quiet(page);
          if (leave) await leave(page).catch(() => {});
        }
        await cdp.detach().catch(() => {});
      }
    }
    await page.keyboard.press("Control+0");
    await page.evaluate(() => localStorage.removeItem("notible-core-theme"));
    console.log(`\n${seen.size} distinct icon buttons measured`);
    if (process.env.ICONS_LIST) for (const [key, kind] of [...seen].sort()) console.log(`  ${kind.padEnd(5)} ${key}`);
    check(seen.size >= 30, "at least 30 distinct icon buttons measured", `${seen.size}`);
  } catch (error) {
    check(false, "scenario ran", error.stack);
  } finally {
    await browser?.close().catch(() => {});
    if (started) { try { sandboxCli("stop", started.name, "--pid", String(started.pid)); } catch (error) { console.log(`could not stop ${started.name}: ${error.message}`); } }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll icon buttons centred");
  process.exitCode = failures.length ? 1 : 0;
})();
