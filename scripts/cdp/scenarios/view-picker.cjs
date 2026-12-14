// Scenario: NO-223 one view picker per container replaces the tab strip, saved views and layout buttons.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/view-picker.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size and theme: a project has no tab strip and no back arrow; the picker sits in the views
// toolbar, which stays one row; it lists saved views under Work and never the ⋯ screens; Show as
// changes the layout and saves it; New view asks for a name; Duplicate, Delete and Undo work;
// the choice survives a reload; the keyboard opens, walks and closes it; Automations opens from ⋯
// with the picker above it naming it; a folder's ⋯ holds the plain-editor switch; a workspace lists
// its modules in the picker; the container's other props are never lost. Needs a fresh
// `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const picker = require("../view-picker.cjs");

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SIZES = arg("--sizes", "1024x700,1920x1080").split(",");
const THEMES = arg("--themes", "paper,night").split(",");
const shotsAt = arg("--shots", null);
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
const sandboxCli = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${detail ? ` ${detail}` : ""}`); if (!ok) failures.push(message); };

async function runSize(size) {
  const name = `claude-vp-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  try {
    await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor({ timeout: 30000 });
    const ids = await page.evaluate(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
      const space = await invoke("create_object", { type: "space", title: "Picker space", content: doc, props: "{}", parentId: null });
      // A legacy project: no _modules, no _views, plus a prop nobody here owns.
      const project = await invoke("create_object", { type: "project", title: "Picker project", content: doc, props: JSON.stringify({ status: "planned", keepMe: "yes" }), parentId: space.id });
      for (const [title, status] of [["Draft plan", "todo"], ["Call vendor", "in-progress"], ["Ship it", "done"]]) await invoke("create_object", { type: "task", title, content: doc, props: JSON.stringify({ status }), parentId: project.id });
      const folder = await invoke("create_object", { type: "folder", title: "Picker folder", content: doc, props: "{}", parentId: space.id });
      await invoke("create_object", { type: "note", title: "Folder note", content: doc, props: "{}", parentId: folder.id });
      return { space: space.id, project: project.id, folder: folder.id };
    });
    for (const theme of THEMES) await runTheme(page, invoke, ids, `${size}-${theme}`, theme);
    check(errors.length === 0, `[${size}] no page errors`, errors.join(" | "));
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

async function open(page, title) {
  const row = page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first();
  if (!(await row.isVisible().catch(() => false))) {
    await page.locator(".core-sidebar .core-object-row", { hasText: "Picker space" }).first().locator("button").first().click().catch(() => {});
  }
  await row.click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(700);
}

async function runTheme(page, invoke, ids, tag, theme) {
  await page.evaluate((value) => { localStorage.setItem("notible-core-theme", value); localStorage.setItem("notible-language", "en"); }, theme);
  await page.reload();
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor({ timeout: 30000 });
  const shot = async (label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };
  const propsOf = async (id) => JSON.parse((await invoke("get_object", { id })).props);

  await open(page, "Picker project");
  await page.locator(".plugin-view-kanban").first().waitFor({ timeout: 20000 });
  const layout = await page.evaluate(() => {
    const bar = document.querySelector(".plugin-view-toolbar");
    const kids = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0 && !el.classList.contains("plugin-view-toolbar-gap"));
    const mids = kids.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    const box = bar.getBoundingClientRect();
    return {
      strip: document.querySelectorAll(".core-object-tabbar").length,
      inToolbar: Boolean(bar.querySelector(".cvp-trigger")),
      pickerRow: document.querySelectorAll(".core-view-picker-row").length,
      layoutButtons: document.querySelectorAll(".plugin-view-layouts").length,
      spread: Math.max(...mids) - Math.min(...mids),
      overflow: kids.some((el) => el.getBoundingClientRect().right > box.right + 1),
    };
  });
  check(layout.strip === 0 && layout.inToolbar && layout.pickerRow === 0 && layout.layoutButtons === 0, `[${tag}] no tab strip or layout buttons; the picker sits in the toolbar`, JSON.stringify(layout));
  check(layout.spread <= 4 && !layout.overflow, `[${tag}] the toolbar stays one row with the picker`, JSON.stringify(layout));
  const header = await page.locator(".core-editor-toolbar .core-editor-actions").getByRole("button").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") || b.textContent.trim()));
  // NO-305: a nested project also has Back to parent (this one sits inside a parent).
  check(JSON.stringify(header) === JSON.stringify(["Back to parent", "Project actions"]), `[${tag}] the header is the title, Back to parent and ⋯ only`, header.join(", "));
  check((await picker.trigger(page).innerText()).trim() === "Tasks", `[${tag}] the picker names the current view`);

  // What the picker lists.
  const state = await picker.pickerState(page);
  const all = state.groups.flatMap((group) => group.items);
  check(state.groups[0]?.name === "Work" && state.groups[0].items[0] === "Tasks", `[${tag}] Work lists the saved views first`, JSON.stringify(state.groups));
  check(!all.includes("Automations") && !all.includes("Schemas"), `[${tag}] set-up screens are not in the picker`, all.join(", "));
  check(["Rename view", "Duplicate view", "New view", "Modules and view settings…"].every((action) => state.actions.includes(action)) && !state.actions.includes("Delete view"), `[${tag}] the footer edits the view; Delete waits for a second view`, state.actions.join(", "));
  const open1 = await picker.openPicker(page);
  const box = await open1.boundingBox();
  const viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  check(box.x >= 0 && box.x + box.width <= viewport.w && box.y + box.height <= viewport.h, `[${tag}] the picker menu stays inside the window`, JSON.stringify(box));
  await shot("picker-open");
  // Keyboard: Escape closes and returns focus; Enter opens on the current view; arrows move.
  await page.keyboard.press("Escape");
  await picker.menu(page).waitFor({ state: "hidden" });
  check(await picker.trigger(page).evaluate((el) => el === document.activeElement), `[${tag}] Escape closes the picker and focuses it`);
  await page.keyboard.press("Enter");
  await picker.menu(page).waitFor();
  await page.waitForTimeout(100);
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
  await page.keyboard.press("ArrowDown");
  const moved = await page.evaluate(() => document.activeElement?.textContent?.trim());
  check(focused === "Tasks" && moved && moved !== focused, `[${tag}] Enter opens on the current view and arrows move`, `${focused} → ${moved}`);
  await page.keyboard.press("Escape");

  const modulesBefore = JSON.stringify((await propsOf(ids.project))._modules);
  // Show as: the layout is part of the view and is saved.
  await picker.showAs(page, "List");
  await page.locator(".plugin-view-list").first().waitFor();
  const views1 = (await propsOf(ids.project))._views;
  check(Array.isArray(views1) && views1[0]?.layout === "list", `[${tag}] Show as List saves the layout on the view`, JSON.stringify(views1));
  await picker.showAs(page, "Kanban");
  await page.locator(".plugin-view-kanban").first().waitFor();

  // New view asks for its name; Duplicate; Delete with Undo; the choice survives a reload.
  await picker.pickerAction(page, "New view");
  const nameBox = page.getByRole("textbox", { name: "View name" });
  await nameBox.waitFor();
  check(await nameBox.evaluate((el) => el === document.activeElement), `[${tag}] New view puts the cursor in its name`);
  await page.keyboard.type("Sprint", { delay: 10 });
  await page.keyboard.press("Enter");
  await page.locator(".cvp-trigger", { hasText: /^\s*Sprint\s*$/ }).waitFor();
  // Exactly "Sprint": typing replaces "New view", never appends to it (NO-228 found "New viewSprint" under load).
  const named = ((await propsOf(ids.project))._views ?? []).map((view) => view.name);
  check(named.includes("Sprint") && !named.some((name) => name.includes("New view")), `[${tag}] the new view is called Sprint and is shown`, named.join(", "));
  await picker.pickerAction(page, "Duplicate view");
  await page.locator(".cvp-trigger", { hasText: "Sprint copy" }).waitFor();
  await picker.pickerAction(page, "Delete view");
  await page.locator(".core-view-undo").waitFor();
  check((await propsOf(ids.project))._views.length === 2, `[${tag}] Delete view removes it`);
  await page.locator(".core-view-undo button").click();
  await page.locator(".cvp-trigger", { hasText: "Sprint copy" }).waitFor();
  await page.waitForTimeout(500);
  check((await propsOf(ids.project))._views.length === 3, `[${tag}] Undo brings it back`);
  await picker.chooseView(page, "Sprint");
  await page.reload();
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor({ timeout: 30000 });
  await open(page, "Picker project");
  check((await picker.trigger(page).innerText()).trim() === "Sprint", `[${tag}] the last view is remembered for the project`);
  // Put things back for the next theme: delete the two extra views.
  for (const view of ["Sprint copy", "Sprint"]) { await picker.chooseView(page, view); await picker.pickerAction(page, "Delete view"); }
  await page.locator(".core-view-undo").waitFor();
  const props = await propsOf(ids.project);
  check(props.keepMe === "yes" && props.status === "planned" && JSON.stringify(props._modules) === modulesBefore && props._views.length === 1, `[${tag}] editing views keeps the project's other props and its modules`, JSON.stringify({ keepMe: props.keepMe, modules: props._modules, views: props._views.length }));

  // Automations opens from ⋯, and the picker above it names it. It is off by default: turn it on once from Modules.
  await page.getByRole("button", { name: "Project actions", exact: true }).click();
  let automations = page.getByRole("menuitem", { name: "Automations", exact: true });
  if (await automations.count() === 0) {
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    await page.locator(".cmp-offer", { hasText: "Automations" }).getByRole("button", { name: "Turn on" }).click();
    await page.waitForTimeout(2500);
    await page.locator(".cmp-confirm").click();
    await page.waitForTimeout(1200);
    const listed = (await picker.pickerState(page)).groups.flatMap((group) => group.items);
    check(!listed.includes("Automations"), `[${tag}] turning Automations on does not put it in the picker`, listed.join(", "));
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    automations = page.getByRole("menuitem", { name: "Automations", exact: true });
  }
  if (await automations.count()) {
    await automations.click();
    await page.locator(".core-view-picker-row .cvp-trigger", { hasText: "Automations" }).waitFor();
    check(true, `[${tag}] ⋯ → Automations opens it with the picker above naming it`);
    await shot("automations");
    await picker.chooseView(page, "Tasks");
    await page.locator(".plugin-view-kanban").first().waitFor();
  } else {
    await page.keyboard.press("Escape");
    check(false, `[${tag}] ⋯ lists Automations for a project`);
  }
  await shot("board");

  // A folder: same picker, and its ⋯ holds the plain-editor switch.
  await open(page, "Picker folder");
  check(await picker.trigger(page).count() === 1 && await page.locator(".core-object-tabbar").count() === 0, `[${tag}] a folder has the same picker and no tab strip`);
  check(await page.getByRole("button", { name: "Use plain note editor", exact: true }).count() === 0, `[${tag}] the folder header has no plain-editor button`);
  await page.getByRole("button", { name: "Folder actions", exact: true }).click();
  check(await page.getByRole("menuitem", { name: "Use plain note editor", exact: true }).count() === 1, `[${tag}] the folder's ⋯ holds Use plain note editor`);
  await page.keyboard.press("Escape");

  // A workspace: its modules are in the picker.
  await open(page, "Picker space");
  const ws = await picker.pickerState(page);
  const wsItems = ws.groups.flatMap((group) => group.items);
  check(wsItems.includes("Overview") && await page.locator(".core-object-tabbar").count() === 0, `[${tag}] a workspace lists its modules in the picker`, wsItems.join(", "));
  await shot("workspace");
}

(async () => {
  try {
    for (const size of SIZES) await runSize(size);
  } catch (error) {
    check(false, `scenario crashed: ${error.message}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
