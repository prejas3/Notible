// Run with Playwright Core on NODE_PATH, after npm run sandbox:build.
// With no argument it seeds its own disposable demo (scripts/demo/run.cjs
// --skip-build --name codex-pnn-<pid>) and stops and deletes it at the end
// (NO-257: the suite can run it as is). Or seed one yourself with
// npm run demo -- --skip-build --name codex-<name> and pass that name; it is kept.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

async function run() {
  const own = !process.argv[2];
  const name = process.argv[2] ?? `codex-pnn-${process.pid}`;
  assert.match(name, /^codex-[a-z0-9-]+$/);
  if (own) execFileSync(process.execPath, [join(__dirname, "../../demo/run.cjs"), "--skip-build", "--name", name], { stdio: "inherit" });
  try {
    await runOn(name);
  } finally {
    if (own) execFileSync(process.execPath, [join(__dirname, "../sandbox.cjs"), "stop", name], { stdio: "inherit" });
  }
}

async function runOn(name) {
  const instances = JSON.parse(execFileSync(process.execPath, [join(__dirname, "../sandbox.cjs"), "list"], { encoding: "utf8" }));
  const sandbox = instances.find((instance) => instance.name === name && instance.running);
  assert.ok(sandbox?.port >= 9301, "A running disposable demo sandbox is required");

  const browser = await chromium.connectOverCDP(sandbox.cdp);
  try {
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const button = (label) => page.getByRole("button", { name: label, exact: true });
    // NO-223: one view picker replaces the tab strip; "waitFor" means that view is the one shown.
    const picker = require("../view-picker.cjs");
    const projectTab = (label) => ({
      click: () => picker.chooseView(page, label),
      waitFor: () => page.locator(".cvp-trigger", { hasText: new RegExp(`^${label}$`) }).waitFor(),
    });
    const main = page.locator(".core-main");
    const title = main.getByRole("textbox", { name: "Note title", exact: true });
    const toolbar = main.locator(".core-editor-toolbar .core-editor-actions");
    const createInProject = async () => {
      await button("Create a note, folder or project").click();
      const menu = page.getByRole("menu").filter({ hasText: "Inside Demo project" });
      await menu.getByRole("button", { name: /^New note/ }).click();
    };
    for (const [theme, mode] of [["paper", "light"], ["night", "dark"]]) {
      await page.evaluate((choice) => localStorage.setItem("notible-core-theme", choice), theme);
      await page.reload();
      await page.locator(`html[data-notible-mode="${mode}"]`).waitFor();
      await openObject({ page }, "Demo project");
      await button("Project actions").waitFor();
      const actions = toolbar.getByRole("button");
      const labels = await actions.evaluateAll((buttons) =>
        buttons.map((action) => action.getAttribute("aria-label")));
      assert.deepEqual(labels, ["Back to parent", "Project actions"]);
      const boxes = await Promise.all((await actions.all()).map((action) => action.boundingBox()));
      for (let index = 1; index < boxes.length; index += 1) {
        const previous = boxes[index - 1];
        const current = boxes[index];
        assert.ok(current.x > previous.x + previous.width, `Toolbar actions overlap in ${mode} mode`);
        assert.ok(Math.abs(current.y + current.height / 2 - previous.y - previous.height / 2) < 1,
          `Toolbar actions are misaligned in ${mode} mode`);
      }
      if (process.env.SHOTS) await toolbar.screenshot({ path: join(process.env.SHOTS, `project-toolbar-${mode}.png`) });
      await page.getByRole("textbox", { name: "Search notes and settings", exact: true }).press("Escape");
    }
    const project = await page.evaluate(async () => {
      const objects = await window.__TAURI_INTERNALS__.invoke("list_objects", {});
      return objects.find((object) => object.type === "project" && object.title === "Demo project");
    });
    assert.ok(project);
    const projectNotes = () => page.evaluate(async (parentId) => {
      const objects = await window.__TAURI_INTERNALS__.invoke("list_objects", {});
      return objects.filter((object) => object.type === "note" && object.parent_id === parentId);
    }, project.id);

    await projectTab("Tasks").click();
    await picker.trigger(page).waitFor();
    await button("New task").click();
    const composer = page.locator(".plugin-view-create-form");
    const composerType = composer.getByRole("combobox", { name: "Type", exact: true });
    const moreFields = composer.getByRole("button", { name: "More fields", exact: true });
    const closeComposer = composer.getByRole("button", { name: "Close", exact: true });
    await composer.getByRole("textbox", { name: "Title", exact: true }).and(page.locator(":focus")).waitFor();
    await moreFields.click();
    assert.equal(await composerType.innerText(), "Task");
    await closeComposer.click();

    // NO-222: the kind of item is a Show chip in Filter and sort.
    const show = async (type) => {
      await button("Filter and sort").click();
      await page.getByRole("dialog", { name: "Filter and sort" }).getByRole("button", { name: type, exact: true }).click();
      await page.keyboard.press("Escape");
    };
    await show("Issue");
    await button("New issue").click();
    await moreFields.click();
    assert.equal(await composerType.innerText(), "Issue");
    await closeComposer.click();
    await show("Task");

    // A second view for the search-open path: Calendar. Planning is listed only when the
    // project has planning items (older projects list what they use), and the demo has none.
    for (const tab of ["Tasks", "Calendar"]) {
      await projectTab(tab).click();
      const noteTitle = `Project note regression · ${tab} · ${Date.now()}`;
      if (tab === "Calendar") {
        await button("Search notes and settings").click();
        await page.getByRole("textbox", { name: "Search notes and settings", exact: true }).fill("Demo project");
        await createInProject();
      } else {
        await page.locator(".core-sidebar .core-object-row").filter({ hasText: /^Demo project$/ }).click({ button: "right" });
        const rowMenu = page.getByRole("menu");
        await rowMenu.getByRole("button", { name: "New inside…", exact: true }).click();
        await rowMenu.getByRole("button", { name: "New note", exact: true }).click();
      }
      await title.and(page.locator(":focus")).waitFor();
      assert.equal(await title.inputValue(), "");
      await page.keyboard.type(noteTitle);
      assert.equal(await title.inputValue(), noteTitle);
      await page.waitForFunction(async ({ name, parentId }) => {
        const objects = await window.__TAURI_INTERNALS__.invoke("list_objects", {});
        return objects.some((object) => object.title === name && object.type === "note" && object.parent_id === parentId);
      }, { name: noteTitle, parentId: project.id });
      await button("Back to parent").click();
      await projectTab(tab).waitFor();
    }

    for (const leave of [() => button("Back to parent").click(), () => title.press("Escape")]) {
      const before = new Set((await projectNotes()).map((note) => note.id));
      await createInProject();
      await title.and(page.locator(":focus")).waitFor();
      const blank = (await projectNotes()).find((note) => !before.has(note.id));
      assert.equal(blank?.title, "");
      await leave();
      await projectTab("Calendar").waitFor(); // the view left last
      await page.waitForFunction(async (id) => {
        const trash = await window.__TAURI_INTERNALS__.invoke("list_trash");
        return trash.some((object) => object.id === id);
      }, blank.id);
    }

    const before = new Set((await projectNotes()).map((note) => note.id));
    await createInProject();
    await title.and(page.locator(":focus")).waitFor();
    const edited = (await projectNotes()).find((note) => !before.has(note.id));
    await title.fill("Edited");
    await title.fill("");
    await title.press("Escape");
    await title.and(page.locator(":focus")).waitFor();
    await button("Back to parent").click();
    await projectTab("Calendar").waitFor(); // the view left last
    assert.ok((await projectNotes()).some((note) => note.id === edited.id), "A cleared title still counts as edited");

    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    const shortcutNote = async (parentId) => {
      const beforeShortcut = new Set((await invoke("list_objects", {})).map((object) => object.id));
      await page.keyboard.press("Control+n");
      await title.and(page.locator(":focus")).waitFor();
      const note = (await invoke("list_objects", {})).find((object) =>
        !beforeShortcut.has(object.id) && object.type === "note" && object.title === "");
      assert.equal(note?.parent_id ?? null, parentId);
      assert.ok(note, "Ctrl+N created a blank note");
      await title.press("Escape");
    };
    await shortcutNote(project.id);
    const folder = await create({ page, invoke }, { type: "folder", title: "Shortcut folder", parentId: project.id });
    await openObject({ page }, folder.title);
    await shortcutNote(folder.id);
    const nestedItem = await create({ page, invoke }, { type: "note", title: "Shortcut source note", parentId: folder.id });
    await openObject({ page }, nestedItem.title);
    await shortcutNote(folder.id);
    const rootFolder = await create({ page, invoke }, { type: "folder", title: "Top-level shortcut folder" });
    await openObject({ page }, rootFolder.title);
    await shortcutNote(rootFolder.id);
    await page.locator(".core-breadcrumb").getByRole("button", { name: "All notes", exact: true }).click();
    await title.waitFor({ state: "hidden" });
    await shortcutNote(null);

    for (const [type, action] of [["note", "New note"], ["project", "New project"]]) {
      const workspace = await create({ page, invoke }, { type: "space", title: `Empty workspace for ${type} ${Date.now()}` });
      await openObject({ page }, workspace.title);
      await main.locator(".wd-empty-actions").getByRole("button", { name: action, exact: true }).click();
      await title.and(page.locator(":focus")).waitFor();
      assert.equal(await title.inputValue(), "");
      assert.equal(await title.getAttribute("placeholder"), type === "project" ? "Untitled project" : "Untitled note");
      const objects = await invoke("list_objects", {});
      assert.ok(objects.some((object) => object.type === type && object.title === "" && object.parent_id === workspace.id));
    }

    console.log("PASS Project notes open blank and focused under their project, including with sidebar search open");
    console.log("PASS Project toolbar actions are ordered and aligned in light and dark modes");
    console.log("PASS Ctrl+N uses the closest folder or project, and works at top level with no selection");
    console.log("PASS Back and Escape trash untouched notes and preserve edited notes");
    console.log("PASS Filtered views label and preselect Task and Issue");
    console.log("PASS Empty workspace actions open and focus new blank notes and projects");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
