// Scenario (NO-261): the sidebar, variant B of NO-230.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/sidebar-b.cjs
//   SB_SHOTS=<dir>   save screenshots per size and theme (UI cleanliness gate)
//   SB_SIZES=1440x900,1280x720,1024x700
//
// In one sandbox with 25 notes and the sidebar's plugins side-loaded from
// plugins/ (Notifications, Habits, Graph, Library, ReportIt, Schemas, and Nib
// registered as an official package so it takes the footer), per window size:
// - one top row: logo, search, bell and + share a row at the top;
// - the tree shows at least 15 rows (today's sidebar showed 5);
// - opening a note far down the tree (from search) scrolls only the tree: the
//   sidebar itself stays at 0 and the logo, bell, + and search stay in view;
// - the "All notes" heading stays at the top of the tree and leads back to the
//   notes from a plugin view;
// - plugin views are one row of icons with names, Libraries, ReportIt and
//   Schemas with icons of their own, and no "Notes" entry;
// - the footer is one row (Settings, widgets, Nib, Help), each on top;
// - widgets start folded and open in a panel above the footer, inside the
//   window; Nib's panel opens upward, inside the sidebar and the window;
// - the + menu has its group headings and Import Markdown….
// Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const NAME = "claude-sidebar-b";
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.SB_SIZES || "1440x900,1280x720,1024x700").split(",");
const shots = process.env.SB_SHOTS;
const PLUGINS = ["notible-notifications", "notible-habits", "notible-graph", "notible-library", "notible-reportit", "notible-schemas", "notible-nib"];
const title = (n) => `Sidebar note ${String(n).padStart(2, "0")}`;

async function ready(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 60000 });
  await page.locator(".core-sidebar-tree-scroll .core-object-row").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
}

async function setup(page, invoke) {
  for (const folder of PLUGINS) {
    const dir = path.join(repo, "plugins", folder);
    sandboxCli("pick", NAME, dir.split(path.sep).join("/"));
    const manifest = readFileSync(path.join(dir, "plugin.json"), "utf8");
    await page.evaluate(async (raw) => {
      const call = window.__TAURI_INTERNALS__.invoke;
      const picked = await call("pick_folder");
      const m = JSON.parse(raw);
      // Nib stands in for a market install: an official package takes the footer; a side-loaded copy keeps the captioned dock.
      const official = m.id === "notible.nib";
      await call("upsert_plugin_registry", { pluginId: m.id, version: m.version, source: official ? "package" : "local-file", installPath: picked, manifest: JSON.stringify(m), verified: official });
      await call("grant_plugin_trust", { pluginId: m.id, version: m.version });
      await call("set_plugin_registry_state", { pluginId: m.id, version: m.version, pluginState: "active" });
    }, manifest);
  }
  for (let n = 1; n <= 25; n += 1) await create({ page, invoke }, { type: "note", title: title(n) });
  await page.reload();
  // A loop, not waitForFunction: that would take the returned Promise itself as truthy.
  const deadline = Date.now() + 30000;
  while (!(await invoke("list_types").catch(() => [])).some((type) => type.name === "habit")) {
    if (Date.now() > deadline) throw new Error("Habits did not register its type within 30 s");
    await page.waitForTimeout(500);
  }
  await create({ page, invoke }, { type: "habit", title: "Write daily", props: { $: { graphExclude: true }, schedule: { kind: "daily" }, days: [] } });
}

const layout = () => {
  const box = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
  const tree = box(".core-sidebar-tree-scroll");
  const head = box(".core-sidebar-tree-scroll > .core-list-heading");
  const rows = [...document.querySelectorAll(".core-sidebar-tree-scroll .core-object-row")]
    .filter((row) => { const r = row.getBoundingClientRect(); return r.height > 0 && r.top >= head.bottom - 1 && r.bottom <= tree.bottom + 1; }).length;
  return {
    rows, innerHeight,
    contentScroll: document.querySelector(".core-sidebar-content").scrollTop,
    treeScroll: document.querySelector(".core-sidebar-tree-scroll").scrollTop,
    sidebar: box(".core-sidebar"), tree, head,
    brand: box(".core-brand"), search: box(".core-sidebar-top .core-search-action"), bell: box(".core-sidebar-top .nnot-bell"), plus: box(".core-sidebar-top .core-new-button"),
    footer: box(".core-sidebar-utilities"),
  };
};

/** Each footer button: inside the window and the topmost element at its centre. */
const footerHits = () => [...document.querySelectorAll(".core-sidebar-utilities button")].filter((button) => button.getClientRects().length).map((button) => {
  const r = button.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { label: (button.getAttribute("title") || button.textContent).trim(), top: Math.round(r.top), onTop: Boolean(hit && button.contains(hit)), inWindow: r.top >= 0 && r.bottom <= innerHeight };
});

async function openFromSearch(page, text) {
  await page.locator(".core-sidebar-top .core-search-action").click();
  const input = page.locator(".core-search input");
  await input.fill(text);
  await page.locator(".core-search-hit", { hasText: text }).first().click();
  // Close search with its own button: Escape would go to the note that just opened.
  if (await page.locator(".core-search input").count()) await page.locator(".core-sidebar-top .core-search-action").click();
  await page.locator(".core-sidebar-tree-scroll .core-object-row.is-selected", { hasText: text }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
}

async function checkSize(page, size) {
  const [, height] = size.split("x").map(Number);
  const tag = (text) => `${size}: ${text}`;
  // Start at the top of the tree with the first note open.
  await page.locator(".core-sidebar-tree-scroll .core-object-row", { hasText: title(1) }).first().click();
  await page.locator(".core-sidebar-tree-scroll").evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(400);
  let m = await page.evaluate(layout);
  const row = [m.brand, m.search, m.bell, m.plus];
  check(row.every(Boolean) && row.every((b) => b.top >= 0 && b.bottom <= 60) && Math.max(...row.map((b) => b.top)) - Math.min(...row.map((b) => b.top)) < 12,
    tag("logo, search, bell and + share one row at the top"), JSON.stringify(row.map((b) => b && Math.round(b.top))));
  check(m.rows >= 15, tag(`the tree shows ${m.rows} rows (at least 15)`));
  check(m.footer.bottom <= height && m.footer.bottom > height - 60, tag("the footer is the last row in the window"), `footer ${Math.round(m.footer.top)}-${Math.round(m.footer.bottom)}`);

  await openFromSearch(page, title(25));
  m = await page.evaluate(layout);
  check(m.contentScroll === 0, tag(`opening a note far down scrolls only the tree (sidebar scrollTop ${m.contentScroll}, tree ${Math.round(m.treeScroll)})`));
  check(m.treeScroll > 0, tag("the tree scrolled to the opened note"));
  check([m.brand, m.search, m.bell, m.plus].every((b) => b.top >= 0 && b.bottom <= 60), tag("logo, bell, + and search stay in view after opening it"));
  check(Math.abs(m.head.top - m.tree.top) < 2, tag("the All notes heading stays at the top of the tree"), `heading ${Math.round(m.head.top)}, tree ${Math.round(m.tree.top)}`);

  for (const hit of await page.evaluate(footerHits)) check(hit.onTop && hit.inWindow, tag(`footer: ${hit.label} is on top and in the window`), `y ${hit.top}`);
  const footerTops = (await page.evaluate(footerHits)).map((hit) => hit.top);
  check(Math.max(...footerTops) - Math.min(...footerTops) < 8, tag("the footer is one row"), footerTops.join(","));

  // Widgets: folded by default, then a panel above the footer with its content in the window.
  const toggle = page.locator(".core-sidebar-widgets-toggle");
  check(await toggle.getAttribute("aria-expanded") === "false", tag("widgets start folded"));
  await toggle.click();
  await page.locator(".core-sidebar-widgets").waitFor({ state: "visible", timeout: 5000 });
  await page.locator(".core-sidebar-widgets", { hasText: "Write daily" }).waitFor({ timeout: 10000 });
  const widgets = await page.evaluate(() => {
    const panel = document.querySelector(".core-sidebar-widgets").getBoundingClientRect();
    const footer = document.querySelector(".core-sidebar-utilities").getBoundingClientRect();
    const habit = [...document.querySelectorAll(".core-sidebar-widgets *")].find((el) => el.children.length === 0 && el.textContent.trim() === "Write daily");
    const h = habit?.getBoundingClientRect();
    return { panelBottom: panel.bottom, footerTop: footer.top, habitIn: Boolean(h && h.top >= panel.top && h.bottom <= panel.bottom && h.bottom <= innerHeight) };
  });
  check(widgets.panelBottom <= widgets.footerTop + 0.5 && widgets.habitIn, tag("open widgets show their content above the footer"), JSON.stringify(widgets));
  if (shots) await page.screenshot({ path: path.join(shots, `sidebar-b-${size}-widgets.png`) });
  await toggle.click();
  check(await page.locator(".core-sidebar-widgets").isHidden(), tag("widgets fold again"));

  // Nib from the footer: its panel opens upward, inside the sidebar and the window.
  const wake = page.locator(".core-sidebar-utilities .core-corner.is-compact .nib-wake");
  check(await wake.count() === 1, tag("Nib sits in the footer as a small face"));
  if (await wake.count()) {
    await wake.click();
    await page.locator(".nib-panel").waitFor({ timeout: 10000 });
    const nib = await page.evaluate(() => {
      const panel = document.querySelector(".nib-panel").getBoundingClientRect();
      const sidebar = document.querySelector(".core-sidebar").getBoundingClientRect();
      const footer = document.querySelector(".core-sidebar-utilities").getBoundingClientRect();
      return { left: panel.left, right: panel.right, top: panel.top, bottom: panel.bottom, sidebarLeft: sidebar.left, sidebarRight: sidebar.right, footerTop: footer.top };
    });
    check(nib.left >= nib.sidebarLeft && nib.right <= nib.sidebarRight + 0.5 && nib.top >= 0 && nib.bottom <= nib.footerTop + 0.5, tag("Nib's panel opens above the footer, inside the sidebar"), JSON.stringify(nib));
    const footerAfter = (await page.evaluate(footerHits)).map((hit) => hit.label).join(",");
    check(footerAfter.includes("Help") && footerAfter.includes("Settings"), tag("Settings and Help stay in the footer with Nib open"), footerAfter);
    if (shots) await page.screenshot({ path: path.join(shots, `sidebar-b-${size}-nib.png`) });
    await page.locator(".nib-panel .nib-close").click().catch(() => page.keyboard.press("Escape"));
  }
}

(async () => {
  let info = JSON.parse(sandboxCli("start", NAME, "--size", SIZES[0]));
  let browser;
  try {
    browser = await chromium.connectOverCDP(info.cdp);
    let page = browser.contexts()[0].pages()[0];
    await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke), null, { timeout: 60000 });
    const invoke = (command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
    await setup(page, invoke);
    await page.reload();
    await ready(page);

    // Size-independent checks, once.
    const nav = await page.evaluate(() => [...document.querySelectorAll(".core-nav button")].map((button) => ({ name: button.textContent.trim(), title: button.title, icon: button.querySelector("svg")?.innerHTML ?? "", wide: button.getBoundingClientRect().width })));
    check(nav.length >= 5 && nav.every((item) => item.title && item.wide <= 40), "plugin views are one row of named icons", JSON.stringify(nav.map((item) => `${item.name}:${Math.round(item.wide)}`)));
    check(!nav.some((item) => item.name === "Notes"), "there is no Notes entry");
    const icons = ["Libraries", "ReportIt", "Schemas"].map((name) => nav.find((item) => item.name === name)?.icon);
    check(icons.every(Boolean) && new Set(icons).size === 3, "Libraries, ReportIt and Schemas have icons of their own");
    await page.locator(".core-new-button").click();
    const menu = await page.locator(".core-create-menu").innerText();
    check(/^Core$/im.test(menu) && /^From plugins$/im.test(menu) && menu.includes("Import Markdown…") && menu.indexOf("Import Markdown…") < menu.indexOf("More with plugins…"), "the + menu has its groups and Import Markdown… above More with plugins…");
    if (shots) await page.screenshot({ path: path.join(shots, "sidebar-b-plus.png") });
    await page.keyboard.press("Escape");
    await page.locator(".core-nav button", { hasText: "Graph" }).click();
    await page.waitForTimeout(500);
    await page.locator(".core-list-heading-link").click();
    await page.waitForTimeout(500);
    check(await page.locator(".core-nav button.is-active").count() === 0, "All notes leads back from a plugin view to the notes");

    for (const [index, size] of SIZES.entries()) {
      if (index > 0) {
        await browser.close().catch(() => {});
        sandboxCli("stop", NAME, "--keep");
        info = JSON.parse(sandboxCli("start", NAME, "--reuse", "--size", size));
        browser = await chromium.connectOverCDP(info.cdp);
        page = browser.contexts()[0].pages()[0];
      }
      for (const [theme, stored] of [["day", null], ["night", "night"]]) {
        await page.evaluate((value) => { if (value) localStorage.setItem("notible-core-theme", value); else localStorage.removeItem("notible-core-theme"); }, stored);
        await page.reload();
        await ready(page);
        if (theme === "day") await checkSize(page, size);
        if (shots) {
          await page.locator(".core-sidebar-tree-scroll .core-object-row", { hasText: title(3) }).first().click();
          await page.waitForTimeout(600);
          await page.screenshot({ path: path.join(shots, `sidebar-b-${size}-${theme}.png`) });
        }
      }
    }
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/sidebar-b\.cjs:\d+/g) || []).join(" ")}`);
  } finally {
    await browser?.close().catch(() => {});
    sandboxCli("stop", NAME);
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
