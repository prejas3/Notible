// Scenario (NO-297): the look picked on NO-291 for Settings and the app's menus (SETTINGS-LOOK-B, MENU-LOOK).
//
//   npm run sandbox:build   (once, for a fresh debug build; or NOTIBLE_SANDBOX_EXE=<debug exe>)
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/settings-menus-b.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size and theme, with Sync Simple side-loaded so Settings has its Sync section:
// - Settings: one title per screen (no "Notible / Settings" above it) and it says the same as its nav
//   entry; the section icon sits in an outlined box; the nav has no panel behind it and its active
//   item is outlined; content is at most 720 px wide and nothing scrolls sideways; every setting row
//   sits in an outlined card; at most one filled button; no browser ▶ disclosure; Ctrl+K finds a setting;
//   a plugin's details replace the list instead of leaving half the page empty.
// - Menus (+, right-click on a note, the note's ⋯, the view picker): rows are at least 32 px, danger
//   items are last and follow a separator, the + menu's descriptions are whole (a second line, not cut
//   off), and the view picker lists views, then layout, then actions with icons, with Delete view last.
// Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const picker = require("../view-picker.cjs");

const repo = path.resolve(__dirname, "../../..");
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SIZES = arg("--sizes", "1024x700,1920x1080").split(",");
const THEMES = arg("--themes", "paper,night").split(",");
const shotsAt = arg("--shots", null);
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
const sandboxCli = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
// A 1 px border computes as 0.8 px at 125 % display scale: "a hairline" is anything above 0 and up to 1 px.
const hairline = (width) => { const px = parseFloat(width); return px > 0 && px <= 1; };
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const NAV = ["Appearance", "Languages", "Editor", "Keyboard shortcuts", "Plugins", "Sync", "AI assistants", "Backups and recovery", "About and updates"];

async function ready(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(600);
}

async function openObject(page, title) {
  const row = page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first();
  if (!(await row.isVisible().catch(() => false))) await page.locator(".core-sidebar .core-object-row", { hasText: "Look project" }).first().locator("..").locator(".core-tree-toggle").click().catch(() => {});
  await row.click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(700);
}

/** What a menu shows, top to bottom: each row's height, text, danger flag, and whether a separator comes right before it. */
const menuRows = (locator) => locator.evaluate((menu) => {
  const items = [...menu.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height > 0 && !b.closest(".cvp-layout-row") && !b.closest(".core-create-target"));
  const prevElement = (node) => { let el = node; while (el && !el.previousElementSibling && el.parentElement !== menu) el = el.parentElement; return el?.previousElementSibling ?? null; };
  return items.map((b) => {
    const before = prevElement(b);
    const style = getComputedStyle(b);
    const pseudo = getComputedStyle(b, "::before");
    return {
      text: b.textContent.trim(),
      height: Math.round(b.getBoundingClientRect().height),
      danger: b.classList.contains("core-menu-item-danger") || b.classList.contains("is-danger"),
      separated: Boolean(before && (before.matches("hr") || before.querySelector?.(":scope > hr:last-child")))
        || (pseudo.content !== "none" && parseFloat(pseudo.borderTopWidth) > 0)
        || Boolean(b.closest(".cvp-danger, .core-actions-menu-item")?.querySelector("hr"))
        || Boolean(b.parentElement?.classList.contains("cvp-danger")),
      icon: Boolean(b.querySelector("svg")),
      color: style.color,
    };
  });
});

function checkMenu(rows, tag, name) {
  check(rows.length > 0 && rows.every((row) => row.height >= 32), `[${tag}] ${name}: every row is at least 32 px`, JSON.stringify(rows.map((row) => [row.text, row.height])));
  const dangers = rows.filter((row) => row.danger);
  if (dangers.length) {
    const last = rows[rows.length - 1];
    check(last.danger, `[${tag}] ${name}: the danger item is last`, rows.map((row) => row.text).join(" | "));
    check(last.separated, `[${tag}] ${name}: a separator comes before the danger item`, JSON.stringify(last));
  }
}

async function runSize(size) {
  const name = `claude-no297-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  let browser;
  try {
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke), null, { timeout: 60000 });
    // Sync Simple stands in for a sync plugin, so Settings → Sync is there.
    const dir = path.join(repo, "plugins", "notible-sync-simple");
    sandboxCli("pick", name, dir.split(path.sep).join("/"));
    await page.evaluate(async (raw) => {
      const call = window.__TAURI_INTERNALS__.invoke;
      const picked = await call("pick_folder");
      const m = JSON.parse(raw);
      await call("upsert_plugin_registry", { pluginId: m.id, version: m.version, source: "local-file", installPath: picked, manifest: JSON.stringify(m), verified: false });
      await call("grant_plugin_trust", { pluginId: m.id, version: m.version });
      await call("set_plugin_registry_state", { pluginId: m.id, version: m.version, pluginState: "active" });
      const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
      const project = await call("create_object", { type: "project", title: "Look project", content: doc, props: "{}", parentId: null });
      for (const [title, status] of [["Draft plan", "todo"], ["Call vendor", "in-progress"]]) await call("create_object", { type: "task", title, content: doc, props: JSON.stringify({ status }), parentId: project.id });
      await call("create_object", { type: "note", title: "Look note", content: doc, props: "{}", parentId: null });
    }, readFileSync(path.join(dir, "plugin.json"), "utf8"));
    for (const theme of THEMES) await runTheme(page, `${size}-${theme}`, theme);
    check(errors.length === 0, `[${size}] no page errors`, errors.join(" | "));
  } finally {
    await browser?.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

async function runTheme(page, tag, theme) {
  await page.evaluate((value) => { localStorage.setItem("notible-core-theme", value); localStorage.setItem("notible-language", "en"); }, theme);
  await page.reload();
  await ready(page);
  const shot = async (label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };

  // ---- Settings ----
  await page.locator(".core-settings-launcher-main").click();
  await page.locator(".core-settings-nav").waitFor();
  const nav = await page.locator(".core-settings-nav button strong").allInnerTexts();
  check(JSON.stringify(nav.map((text) => text.trim())) === JSON.stringify(NAV), `[${tag}] the nav lists the nine sections`, JSON.stringify(nav));
  const navLook = await page.locator(".core-settings-nav").evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderTopWidth, key: el.querySelector(".core-settings-search-key")?.textContent ?? "" }));
  check(/rgba\(0, 0, 0, 0\)|transparent/.test(navLook.background) && navLook.border === "0px", `[${tag}] no panel behind the nav`, JSON.stringify(navLook));
  check(navLook.key === "Ctrl K", `[${tag}] Find a setting shows its Ctrl K hint`, navLook.key);
  await page.locator(".core-settings-detail").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press("Control+k");
  check(await page.evaluate(() => document.activeElement?.matches(".core-settings-search input") ?? false), `[${tag}] Ctrl+K in Settings goes to Find a setting`);
  await page.keyboard.press("Escape");

  for (const [index, label] of NAV.entries()) {
    await page.locator(".core-settings-nav button").nth(index).click();
    await page.waitForTimeout(450);
    const look = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
      const main = document.querySelector(".core-main");
      const detail = document.querySelector(".core-settings-detail");
      const titles = [...main.querySelectorAll("h1:not(.core-visually-hidden), h2")].filter(visible).map((el) => el.textContent.trim());
      const active = document.querySelector(".core-settings-nav button.is-active");
      const rows = [...detail.querySelectorAll(".core-setting-row, .core-settings-action")].filter(visible);
      const summaries = [...document.querySelectorAll(".core-settings-shell details > summary")].filter(visible);
      const mark = detail.querySelector(".core-settings-section-heading .core-settings-mark");
      return {
        titles,
        heading: main.querySelector("h1")?.textContent,
        invalidLabels: [...detail.querySelectorAll("label[for]")].filter((label) => !label.control).map((label) => label.htmlFor),
        mark: mark && visible(mark) ? getComputedStyle(mark).borderTopWidth : "none",
        activeBorder: active ? getComputedStyle(active).borderTopWidth + " " + getComputedStyle(active).borderTopColor : "",
        width: Math.round(detail.getBoundingClientRect().width),
        sideways: main.scrollWidth > main.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        // A row is in a card when it, or the list it sits in, has the card outline.
        loose: rows.filter((row) => ![row, row.parentElement].some((el) => parseFloat(getComputedStyle(el).borderLeftWidth) > 0)).map((row) => row.textContent.trim().slice(0, 40)),
        primaries: [...document.querySelectorAll(".core-settings-shell .core-button-primary")].filter(visible).map((b) => b.textContent.trim()),
        triangles: summaries.filter((s) => getComputedStyle(s).display === "list-item").map((s) => s.textContent.trim()),
      };
    });
    check(look.heading === "Settings" && look.invalidLabels.length === 0, "Settings has a main heading and labels target controls", JSON.stringify(look.invalidLabels));
    const groups = label === "Appearance" ? ["core-theme", "core-density"] : label === "Editor" ? ["core-code-wrap"] : [];
    for (const id of groups) {
      await page.locator('label[for="' + id + '-selected"]').click();
      check(await page.locator("#" + id + " button[aria-pressed=true]").evaluate((button) => button === document.activeElement), id + " label focuses the selected option");
    }
    check(look.titles.length === 1 && look.titles[0] === label, `[${tag}] ${label}: one title on the screen and it matches the nav`, JSON.stringify(look.titles));
    check(hairline(look.mark), `[${tag}] ${label}: the section icon sits in an outlined box`, look.mark);
    check(hairline(look.activeBorder.split(" ")[0]) && !/rgba\(0, 0, 0, 0\)/.test(look.activeBorder), `[${tag}] ${label}: the active nav item is outlined`, look.activeBorder);
    check(look.width <= 722 && !look.sideways, `[${tag}] ${label}: content at most 720 px and nothing scrolls sideways`, JSON.stringify({ width: look.width, sideways: look.sideways }));
    check(look.loose.length === 0, `[${tag}] ${label}: every setting row sits in an outlined card`, JSON.stringify(look.loose));
    check(look.primaries.length <= 1, `[${tag}] ${label}: at most one filled button`, JSON.stringify(look.primaries));
    check(look.triangles.length === 0, `[${tag}] ${label}: disclosures use the drawn chevron, not the browser's ▶`, JSON.stringify(look.triangles));
    await shot(`settings-${String(index + 1).padStart(2, "0")}-${label.replace(/\W+/g, "-").toLowerCase()}`);
    if (label === "Plugins") {
      await page.locator(".core-plugin-index-row .core-plugin-index-open").first().click();
      await page.waitForTimeout(500);
      const detail = await page.evaluate(() => {
        const pane = document.querySelector(".core-plugins-detail-pane");
        const list = document.querySelector(".core-settings-detail");
        return { pane: Math.round(pane.getBoundingClientRect().width), listShown: list.getBoundingClientRect().width > 0, back: Boolean(pane.querySelector(".core-plugin-detail-back")) };
      });
      check(detail.pane > 300 && detail.pane <= 722 && !detail.listShown && detail.back, `[${tag}] Plugins: a plugin's details replace the list at the same width, with a way back`, JSON.stringify(detail));
      await shot("settings-05b-plugin-details");
      await page.locator(".core-plugin-detail-back").click();
      await page.waitForTimeout(300);
    }
  }

  // ---- Menus ----
  await page.getByRole("button", { name: "Back", exact: false }).first().click().catch(() => {});
  await openObject(page, "Look note");

  // + menu
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
  const plus = page.locator(".core-create-menu-described");
  await plus.waitFor();
  await page.waitForTimeout(250);
  checkMenu(await menuRows(plus), tag, "+ menu");
  const cut = await plus.evaluate((menu) => [...menu.querySelectorAll("button small")].filter((s) => s.scrollWidth > s.clientWidth + 1 || getComputedStyle(s).whiteSpace === "nowrap").map((s) => s.textContent));
  check(cut.length === 0, `[${tag}] + menu: descriptions are whole, on a second line`, JSON.stringify(cut));
  check(await plus.locator("kbd.core-menu-hint").count() >= 1, `[${tag}] + menu: shortcuts show as kbd chips`);
  await shot("menu-plus");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // Right-click on a note in the sidebar
  await page.locator(".core-sidebar .core-object-row", { hasText: "Look note" }).first().click({ button: "right" });
  const context = page.locator(".core-row-context-menu").first();
  await context.waitFor();
  checkMenu(await menuRows(context), tag, "right-click menu");
  check(await context.locator("kbd.core-menu-hint").count() >= 1, `[${tag}] right-click menu: Rename shows its F2 chip`);
  await shot("menu-context");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await page.waitForTimeout(200);

  // The note's ⋯
  await page.getByRole("button", { name: "Note actions", exact: true }).click();
  const actions = page.locator(".core-actions-menu-list").first();
  await actions.waitFor();
  checkMenu(await menuRows(actions), tag, "⋯ menu");
  await shot("menu-actions");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // The view picker, with a second view so Delete view is offered.
  await openObject(page, "Look project");
  await page.locator(".cvp-trigger").first().waitFor({ timeout: 20000 });
  if (!(await picker.pickerState(page)).actions.includes("Delete view")) {
    await picker.pickerAction(page, "Duplicate view");
    await page.waitForTimeout(600);
  }
  const open = await picker.openPicker(page);
  const order = await open.evaluate((menu) => [...menu.children].map((el) => el.className).filter((name, i, all) => name !== all[i - 1]));
  const expected = ["cvp-group", "cvp-footer", "cvp-actions", "cvp-danger"];
  check(JSON.stringify(order.filter((c) => expected.includes(c))) === JSON.stringify(expected) && order[order.length - 1] === "cvp-danger", `[${tag}] view picker: views, then layout, then actions, then Delete view`, JSON.stringify(order));
  const pickerRows = (await menuRows(open)).filter((row) => !/^(Tasks|Copy of)/.test(row.text) || row.danger);
  checkMenu(await menuRows(open), tag, "view picker");
  check(pickerRows.filter((row) => /view|Modules/.test(row.text)).every((row) => row.icon), `[${tag}] view picker: every action has an icon`, JSON.stringify(pickerRows.map((row) => [row.text, row.icon])));
  await shot("menu-view-picker");
  await picker.closePicker(page);
}

(async () => {
  try {
    for (const size of SIZES) await runSize(size);
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/settings-menus-b\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
