// Seed a disposable demo with npm run demo -- --skip-build --name codex-<name>.
// Run with Playwright Core on NODE_PATH and pass that sandbox name.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

async function run() {
  const name = process.argv[2];
  assert.match(name ?? "", /^codex-[a-z0-9-]+$/);
  const instances = JSON.parse(execFileSync(process.execPath, [join(__dirname, "../sandbox.cjs"), "list"], { encoding: "utf8" }));
  const sandbox = instances.find((instance) => instance.name === name && instance.running);
  assert.ok(sandbox?.port >= 9301, "A running disposable demo sandbox is required");

  const browser = await chromium.connectOverCDP(sandbox.cdp);
  try {
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const button = (label) => page.getByRole("button", { name: label, exact: true });
    const projectTab = (label) => page.locator(".core-object-tabs button").filter({ hasText: new RegExp(`^${label}$`) });
    const main = page.locator(".core-main");
    const title = main.getByRole("textbox", { name: "Note title", exact: true });
    const newNote = main.locator(".core-editor-toolbar").getByRole("button", { name: "New note", exact: true });
    await openObject({ page }, "Demo project");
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
    await button("+ New view").waitFor();
    await button("+ New task").click();
    assert.equal(await page.getByRole("combobox", { name: "Type", exact: true }).innerText(), "Task");
    await page.getByRole("textbox", { name: "Title", exact: true }).and(page.locator(":focus")).waitFor();
    await button("Cancel").click();

    const showing = page.getByRole("combobox", { name: "Showing", exact: true });
    await showing.click();
    await page.getByRole("option", { name: "Issue", exact: true }).click();
    await button("+ New issue").click();
    assert.equal(await page.getByRole("combobox", { name: "Type", exact: true }).innerText(), "Issue");
    await button("Cancel").click();
    await showing.click();
    await page.getByRole("option", { name: "Task", exact: true }).click();

    for (const tab of ["Tasks", "Planning"]) {
      await projectTab(tab).click();
      const noteTitle = `Project note regression · ${tab} · ${Date.now()}`;
      if (tab === "Planning") {
        await button("Search notes and settings").click();
        await page.getByRole("textbox", { name: "Search notes and settings", exact: true }).fill("Demo project");
      }
      await newNote.click();
      await title.and(page.locator(":focus")).waitFor();
      assert.equal(await title.inputValue(), "");
      await page.keyboard.type(noteTitle);
      assert.equal(await title.inputValue(), noteTitle);
      await page.waitForFunction(async ({ name, parentId }) => {
        const objects = await window.__TAURI_INTERNALS__.invoke("list_objects", {});
        return objects.some((object) => object.title === name && object.type === "note" && object.parent_id === parentId);
      }, { name: noteTitle, parentId: project.id });
      assert.equal(await main.getByRole("button", { name: "New note", exact: true }).count(), 0);
      await button("Back to parent").click();
      await projectTab(tab).waitFor();
    }

    for (const leave of [() => button("Back to parent").click(), () => title.press("Escape")]) {
      const before = new Set((await projectNotes()).map((note) => note.id));
      await newNote.click();
      await title.and(page.locator(":focus")).waitFor();
      const blank = (await projectNotes()).find((note) => !before.has(note.id));
      assert.equal(blank?.title, "");
      await leave();
      await newNote.waitFor();
      await page.waitForFunction(async (id) => {
        const trash = await window.__TAURI_INTERNALS__.invoke("list_trash");
        return trash.some((object) => object.id === id);
      }, blank.id);
    }

    const before = new Set((await projectNotes()).map((note) => note.id));
    await newNote.click();
    await title.and(page.locator(":focus")).waitFor();
    const edited = (await projectNotes()).find((note) => !before.has(note.id));
    await title.fill("Edited");
    await title.fill("");
    await title.press("Escape");
    await title.and(page.locator(":focus")).waitFor();
    await button("Back to parent").click();
    await newNote.waitFor();
    assert.ok((await projectNotes()).some((note) => note.id === edited.id), "A cleared title still counts as edited");

    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    for (const [type, action] of [["note", "New note"], ["project", "New project"]]) {
      const workspace = await create({ page, invoke }, { type: "space", title: `Empty workspace for ${type} ${Date.now()}` });
      await openObject({ page }, workspace.title);
      await main.locator(".wd-empty-actions").getByRole("button", { name: action, exact: true }).click();
      await title.and(page.locator(":focus")).waitFor();
      assert.equal(await title.inputValue(), "");
      const objects = await invoke("list_objects", {});
      assert.ok(objects.some((object) => object.type === type && object.title === "" && object.parent_id === workspace.id));
    }

    console.log("PASS Project notes open blank and focused under their project, including with sidebar search open");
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
