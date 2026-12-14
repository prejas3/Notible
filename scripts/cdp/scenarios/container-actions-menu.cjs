// Scenario (NO-216): one "⋯" actions menu in the header of every workspace, project and folder.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/container-actions-menu.cjs
//   CAM_SHOTS=<dir>   save screenshots per size and theme (UI cleanliness gate)
//   CAM_SIZES=1024x700,1920x1080
//
// Per size (real window size via `sandbox start --size`), in a fresh sandbox:
// for a workspace, a project and a folder, ⋯ (named "Workspace/Project/Folder
// actions") lists Move to…, Download as Markdown (.md), Modules and view
// settings…, a separator, Delete; the old header buttons are gone; keyboard
// Enter/Space opens on the first item, arrows/Home/End move, Escape closes and
// returns focus to ⋯; Delete asks (count, Continue, Delete all) before
// anything is trashed; Modules opens the dialog in edit mode; Move to… opens
// the picker under ⋯. The tab strip is hidden with one module and shown with
// two or more; a project with every module off gets one back through ⋯.
// Screenshots: workspace with one module, with three, project with the board
// toolbar, folder, and the open menu, in light and dark. Needs a fresh
// `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.CAM_SIZES || "1024x700,1920x1080").split(",");
const THEMES = [["light", null], ["dark", "night"]];
const shots = process.env.CAM_SHOTS;
const ITEMS = ["Move to…", "Download as Markdown (.md)", "Modules and view settings…", "Move to Trash"];
// NO-223: set-up screens (Automations, Schemas) and a folder's editor switch sit between Modules and Delete.
const EXTRAS = new Set(["Automations", "Schemas", "Use plain note editor"]);
const itemsOk = (items, kind) => Array.isArray(items) && items.length >= 4
  && JSON.stringify(items.slice(0, 3)) === JSON.stringify(ITEMS.slice(0, 3)) && items[items.length - 1] === "Move to Trash"
  && items.slice(3, -1).every((item) => EXTRAS.has(item)) && (kind !== "folder" || items.includes("Use plain note editor"));

async function home(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
}

async function seed(ctx) {
  const ids = {};
  const make = async (title, type, parentId, props = {}) => (ids[title] = (await create(ctx, { title, type, parentId, props })).id);
  await make("One module", "space", null, { _modules: ["notible.views:overview"] });
  await make("Solo project", "project", ids["One module"], { status: "planned" });
  await make("Three modules", "space", null);
  await make("Board project", "project", ids["Three modules"], { status: "planned" });
  for (const [title, status] of [["Write the brief", "todo"], ["Book the venue", "in_progress"], ["Send invites", "todo"]]) await make(title, "task", ids["Board project"], { status });
  await make("Plain folder", "folder", ids["Three modules"]);
  await make("Folder note", "note", ids["Plain folder"]);
  await make("All off project", "project", null, { status: "planned", _modules: ["notible.gone:ghost"] });
  await make("Delete me", "folder", null);
  await make("Inside delete me", "note", ids["Delete me"]);
  return ids;
}

async function open(page, title) {
  // A visible sidebar row is clicked directly; nested items are found through search.
  const row = page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first();
  if (await row.isVisible().catch(() => false)) await row.click();
  else await openObject({ page }, title);
  await page.locator(".core-title-input").first().waitFor({ timeout: 15000 });
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(500);
}

const menuState = () => {
  const menu = document.querySelector(".core-actions-menu-list");
  const items = menu ? [...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent.trim()) : null;
  const separatorBeforeDelete = menu ? Boolean([...menu.querySelectorAll(".core-actions-menu-item")].find((item) => item.textContent.trim() === "Move to Trash")?.querySelector("hr")) : false;
  return { items, separatorBeforeDelete, focused: document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute("aria-label") };
};

// RULE:MOVE-MENU-START (NO-240): the Move to… list stays inside the content area, right of the sidebar.
async function moveMenuInside(page) {
  return page.evaluate(() => {
    const menu = document.querySelector(".core-move-menu")?.getBoundingClientRect();
    const sidebar = document.querySelector(".core-sidebar")?.getBoundingClientRect();
    const sidebarRight = sidebar && sidebar.width > 0 && sidebar.right > 0 ? sidebar.right : 0;
    const box = menu && { left: Math.round(menu.left), right: Math.round(menu.right), sidebarRight: Math.round(sidebarRight), viewport: window.innerWidth };
    return { ok: Boolean(menu && menu.width > 0 && menu.left >= sidebarRight - 0.5 && menu.right <= window.innerWidth + 0.5), box };
  });
}

async function checkContainer(page, invoke, label, kind, size, inside) {
  const trigger = page.getByRole("button", { name: label, exact: true });
  check(await trigger.count() === 1, `${size} ${kind}: one "${label}" button in the header`);
  const header = page.locator(".core-editor-toolbar .core-editor-actions");
  const old = await header.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")).filter((name) => ["Move to…", "Download as Markdown (.md)", "Move to Trash"].includes(name)));
  check(old.length === 0, `${size} ${kind}: Move to…, Download and the trash button left the header`, old.join(", "));
  check(await page.locator(".core-object-tabs-modules").count() === 0 && await page.getByRole("button", { name: /^Modules/ }).count() === 0, `${size} ${kind}: no Modules button outside ⋯`);

  // Mouse: the five entries, in order.
  await trigger.click();
  let state = await page.evaluate(menuState);
  const menuItems = state.items;
  check(itemsOk(state.items, kind) && state.separatorBeforeDelete, `${size} ${kind}: ⋯ lists Move to…, Download, Modules and view settings…, a separator, Delete`, JSON.stringify(state));
  check(await page.locator(".core-actions-menu-list .core-menu-item-danger", { hasText: "Move to Trash" }).count() === 1, `${size} ${kind}: Delete is in the danger colour`);
  const cut = await page.locator(".core-actions-menu-list").evaluate((menu) => [menu, ...menu.querySelectorAll("[role=menuitem]")]
    .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim() || "menu"));
  const box = await page.locator(".core-actions-menu-list").boundingBox();
  const viewport = await page.evaluate(() => innerWidth);
  check(cut.length === 0 && box.x >= 0 && box.x + box.width <= viewport, `${size} ${kind}: no menu item is cut off and the menu stays in the window`, JSON.stringify([cut, box]));
  await page.keyboard.press("Escape");

  // Keyboard.
  await trigger.focus();
  await page.keyboard.press("Enter");
  state = await page.evaluate(menuState);
  check(state.items !== null && state.focused === "Move to…", `${size} ${kind}: Enter opens ⋯ on the first item`, JSON.stringify(state));
  const walk = [];
  for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "Home", "End"]) {
    await page.keyboard.press(key);
    walk.push((await page.evaluate(menuState)).focused);
  }
  const n = menuItems.length;
  const expectedWalk = [1, 2, 3, 4 % n, 3, 0, n - 1].map((index) => menuItems[index]);
  // Four downs from the first item wrap only when there are four items; with more, rebuild the path the same way.
  if (n > 4) { expectedWalk[4] = menuItems[3]; }
  check(JSON.stringify(walk) === JSON.stringify(expectedWalk), `${size} ${kind}: arrows, Home and End move through the items (wrapping)`, walk.join(" → "));
  await page.keyboard.press("Escape");
  state = await page.evaluate(menuState);
  check(state.items === null && state.focused === label, `${size} ${kind}: Escape closes ⋯ and returns focus to it`, JSON.stringify(state));
  await page.keyboard.press(" ");
  state = await page.evaluate(menuState);
  check(state.items !== null && state.focused === "Move to…", `${size} ${kind}: Space opens ⋯ too`);
  await page.keyboard.press("Escape");

  // Delete asks first; Cancel and Escape change nothing.
  const title = await page.locator(".core-title-input").first().inputValue();
  const id = (await invoke("list_objects", {})).find((object) => object.title === title)?.id;
  await trigger.click();
  await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
  const confirmText = await page.locator(".core-actions-menu-list").innerText();
  check(confirmText.includes(`+ ${inside} item`) && /Everything inside goes to the trash with it\./.test(confirmText), `${size} ${kind}: Delete asks first, with the number of items inside (${inside}, also with search open)`, confirmText);
  await page.locator(".core-actions-menu-list").getByRole("button", { name: "Cancel", exact: true }).click();
  check(JSON.stringify((await page.evaluate(menuState)).items) === JSON.stringify(menuItems), `${size} ${kind}: Cancel goes back to the menu`);
  await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
  await page.locator(".core-actions-menu-list").getByRole("button", { name: "Continue", exact: true }).click();
  const second = await page.locator(".core-actions-menu-list").innerText();
  check(second.includes(`+ ${inside} item`) && await page.getByRole("button", { name: `Move ${inside + 1} item${inside ? "s" : ""} to Trash`, exact: true }).count() === 1, `${size} ${kind}: Continue shows the final Delete all step`, second);
  await page.keyboard.press("Escape");
  const trashed = (await invoke("list_trash")).some((object) => object.id === id);
  check(!trashed && await page.locator(".core-actions-menu-list").count() === 0, `${size} ${kind}: Escape at the last step deletes nothing`);

  // Modules opens the dialog in edit mode.
  await trigger.click();
  await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 5000 }).catch(() => {});
  check(await dialog.getByRole("heading", { name: "Modules and view settings", exact: true }).count() === 1
    && await dialog.getByRole("button", { name: "Save", exact: true }).count() === 1
    && await dialog.getByRole("textbox", { name: "Name" }).count() === 0, `${size} ${kind}: Modules opens the dialog in edit mode`);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click().catch(() => {});

  // Move to… opens the picker under ⋯.
  await trigger.click();
  await page.getByRole("menuitem", { name: "Move to…", exact: true }).click();
  const picker = page.locator(".core-move-menu");
  await picker.waitFor({ timeout: 5000 }).catch(() => {});
  const [pickerBox, triggerBox] = [await picker.boundingBox(), await trigger.boundingBox()];
  check(Boolean(pickerBox && triggerBox && pickerBox.y >= triggerBox.y + triggerBox.height - 1 && Math.abs(pickerBox.x + pickerBox.width - (triggerBox.x + triggerBox.width)) < 4),
    `${size} ${kind}: Move to… opens the picker anchored under ⋯`, JSON.stringify([pickerBox, triggerBox]));
  const listInside = await moveMenuInside(page);
  check(listInside.ok, `${size} ${kind}: the ⋯ Move to… list stays right of the sidebar and inside the window`, JSON.stringify(listInside.box));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
}

(async () => {
  for (const size of SIZES) {
    const name = `claude-no216-${size}`;
    const info = JSON.parse(sandboxCli("start", name, "--size", size));
    const browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(15000);
    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    try {
      await home(page);
      const ids = await seed({ page, invoke });
      await page.reload();
      await home(page);

      // Behaviour, once per size (light theme).
      await open(page, "One module");
      check(await page.locator(".core-object-tabbar").count() === 0, `${size}: a workspace with one module has no tab strip`);
      await checkContainer(page, invoke, "Workspace actions", "workspace", size, 1);
      await open(page, "Board project");
      await checkContainer(page, invoke, "Project actions", "project", size, 3);
      check(await page.getByRole("button", { name: "Back to parent", exact: true }).count() === 1, `${size} nested project has one way back via the parent arrow (NO-305)`);
      await open(page, "Plain folder");
      await checkContainer(page, invoke, "Folder actions", "folder", size, 1);
      await open(page, "Three modules");
      // NO-223: no tab strip; several modules are listed in the one view picker.
      const listed = await require("../view-picker.cjs").pickerState(page);
      check(await page.locator(".core-object-tabbar").count() === 0 && listed.groups.flatMap((group) => group.items).length >= 2, `${size}: a workspace with several modules lists them in its view picker, no tab strip`, JSON.stringify(listed));

      // Every module off: ⋯ still reaches Modules, and turning one on brings the view back.
      await open(page, "All off project");
      check(await page.locator(".core-container-slot-empty").count() === 1, `${size}: a project with every module off shows the empty fallback`);
      await page.getByRole("button", { name: "Project actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator(".cmp-row", { hasText: /^Tasks/ }).locator("input[type=checkbox]").check();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForTimeout(800);
      const modules = JSON.parse((await invoke("get_object", { id: ids["All off project"] })).props)._modules;
      check(modules.includes("notible.views:tasks") && await page.locator(".core-container-slot-empty").count() === 0, `${size}: a container with every module off re-enables one from ⋯`, JSON.stringify(modules));

      // Delete all really trashes the container and what is inside.
      await open(page, "Delete me");
      await page.getByRole("button", { name: "Folder actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.getByRole("button", { name: "Move 2 items to Trash", exact: true }).click();
      await page.locator(".core-notice", { hasText: "2 items moved to the trash." }).waitFor({ timeout: 8000 }).catch(() => {});
      const trash = (await invoke("list_trash")).map((object) => object.id);
      check(trash.includes(ids["Delete me"]) && trash.includes(ids["Inside delete me"]), `${size}: Delete all moves the folder and its contents to the trash`);

      // Screenshots: both themes.
      for (const [theme, stored] of THEMES) {
        await page.evaluate((value) => { if (value) localStorage.setItem("notible-core-theme", value); else localStorage.removeItem("notible-core-theme"); }, stored);
        await page.reload();
        await home(page);
        for (const [title, file] of [["One module", "workspace-one-module"], ["Three modules", "workspace-three-modules"], ["Board project", "project-board"], ["Plain folder", "folder"]]) {
          await open(page, title);
          if (shots) await page.screenshot({ path: path.join(shots, `no216-${file}-${size}-${theme}.png`) });
        }
        // The two ⋯ on a project page must not be mistaken for each other.
        await open(page, "Board project");
        const headerTrigger = page.getByRole("button", { name: "Project actions", exact: true });
        const headerBox = await headerTrigger.boundingBox();
        const titleBox = await page.locator(".core-title-input").first().boundingBox();
        check(Boolean(headerBox && titleBox && headerBox.y < titleBox.y + titleBox.height && headerBox.y + headerBox.height > titleBox.y), `${size} ${theme}: the header ⋯ sits in the title row`, JSON.stringify([headerBox, titleBox]));
        await headerTrigger.click();
        if (shots) await page.screenshot({ path: path.join(shots, `no216-project-menu-open-${size}-${theme}.png`) });
        await page.keyboard.press("Escape");
        // NO-240, NO-256: a note's Move to… (now in its ⋯, as on containers) opens under ⋯, clear of the sidebar.
        await open(page, "Folder note");
        const noteMore = page.getByRole("button", { name: "Note actions", exact: true });
        await noteMore.click();
        await page.getByRole("menuitem", { name: "Move to…", exact: true }).click();
        await page.locator(".core-move-menu").waitFor({ timeout: 5000 }).catch(() => {});
        const [noteInside, buttonBox, listBox] = [await moveMenuInside(page), await noteMore.boundingBox(), await page.locator(".core-move-menu").boundingBox()];
        check(noteInside.ok && Boolean(buttonBox && listBox && listBox.y >= buttonBox.y + buttonBox.height - 1),
          `${size} ${theme}: a note's Move to… list opens under its ⋯, right of the sidebar`, JSON.stringify([noteInside.box, buttonBox, listBox]));
        if (shots) await page.screenshot({ path: path.join(shots, `no240-note-move-to-${size}-${theme}.png`) });
        await page.keyboard.press("Escape");
      }
    } catch (error) {
      if (shots) await page.screenshot({ path: path.join(shots, `no216-crash-${size}.png`) }).catch(() => {});
      check(false, `${size}: scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/container-actions-menu\.cjs:\d+/g) || []).join(" ")}`);
    } finally {
      await browser.close().catch(() => {});
      sandboxCli("stop", name);
    }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
