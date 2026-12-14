// Run with NODE_PATH pointing to playwright-core after a fresh sandbox build.
// Optional: KANBAN_SHOT=<temp image path> captures the expanded workflow on success or failure.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { showAs } = require("../view-picker.cjs");

const name = `codex-kanban-columns-${process.pid}`;
const sandbox = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });

async function run() {
  const { cdp, pid } = JSON.parse(sandbox("start", name, "--size", "1460x800"));
  let browser;
  let page;
  try {
    browser = await chromium.connectOverCDP(cdp);
    page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const ready = page.getByRole("button", { name: "Create a note, folder or project", exact: true });
    await ready.waitFor();
    await page.evaluate(async () => {
      localStorage.setItem("notible-language", "en");
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const content = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
      const project = await invoke("create_object", {
        type: "project", title: "Kanban controls", content, props: "{}", parentId: null,
      });
      for (const [title, status] of [["Move me", "in-progress"], ["Finished", "done"], ["Imported", "resolved"], ["Unsorted", ""]]) {
        await invoke("create_object", {
          type: "task", title, content, props: JSON.stringify({ status }), parentId: project.id,
        });
      }
      const simple = await invoke("create_object", {
        type: "project", title: "Simple status project", content, props: '{"statusSet":"simple"}', parentId: null,
      });
      await invoke("create_object", {
        type: "note", title: "Plain note", content, props: "{}", parentId: simple.id,
      });
    });
    await page.reload();
    await ready.waitFor();
    await page.locator(".core-object-row", { hasText: "Kanban controls" }).click();
    const board = page.locator(".plugin-view-kanban").first();
    const columns = board.locator("[data-kanban-col]");
    const column = (status) => board.locator(`[data-kanban-col="${status}"]`);
    const action = (status) => column(status).getByRole("button", { name: "Column actions" });
    const card = (status, title) => column(status).locator(".plugin-view-kanban-card", { hasText: title });
    const more = page.getByRole("button", { name: "More actions", exact: true });
    const collapse = board.getByRole("menuitem", { name: "Collapse column" });
    const search = page.getByRole("searchbox", { name: "Search" });
    await card("in-progress", "Move me").waitFor();
    assert.equal(await columns.count(), 4, "only occupied columns appear on load");

    const newTask = page.getByRole("button", { name: "New task", exact: true });
    const toolbarForm = page.locator(".plugin-view-create-form");
    const checkToolbarDefault = async () => {
      await newTask.click();
      await toolbarForm.getByRole("button", { name: "More fields" }).click();
      assert.match(await toolbarForm.getByRole("combobox", { name: "Status" }).innerText(), /In progress/i);
      await page.keyboard.press("Escape");
      await toolbarForm.waitFor({ state: "hidden" });
    };
    await checkToolbarDefault();
    const layout = (name) => ({ click: () => showAs(page, name) }); // NO-223: layouts live in the view picker
    await layout("List").click();
    await page.locator(".plugin-view-list-row").first().waitFor();
    await checkToolbarDefault();
    await layout("Kanban").click();
    await card("in-progress", "Move me").waitFor();

    await action("in-progress").click();
    await collapse.waitFor();
    // NO-222: search is an icon that opens the box.
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await collapse.waitFor({ state: "hidden" });
    assert.equal(await search.evaluate((el) => el === document.activeElement), true, "outside click reaches the search input");
    await action("in-progress").click();
    await action("done").click();
    await column("done").getByRole("menu").waitFor();
    assert.equal(await column("in-progress").getByRole("menu").count(), 0, "another column can open its menu in one click");
    await page.keyboard.press("Escape");
    await collapse.waitFor({ state: "hidden" });
    assert.equal(await action("done").evaluate((el) => el === document.activeElement), true, "Escape returns focus to the trigger");
    await action("done").click();
    await collapse.click();
    await collapse.waitFor({ state: "hidden" });
    await card("done", "Finished").waitFor({ state: "hidden" });
    await action("done").click();
    await board.getByRole("menuitem", { name: "Expand column" }).click();
    await card("done", "Finished").waitFor();

    const drag = async (from, to) => {
      const source = card(from, "Move me");
      await source.scrollIntoViewIfNeeded();
      const box = await source.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      try {
        await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2);
        const target = column(to).locator(".plugin-view-kanban-head");
        await target.waitFor();
        await target.scrollIntoViewIfNeeded();
        const targetBox = await target.boundingBox();
        await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 6 });
        await board.locator(`[data-kanban-col="${to}"].is-drop-target`).waitFor();
      } finally {
        await page.mouse.up();
      }
      await card(to, "Move me").waitFor();
      await column(from).waitFor({ state: "hidden" });
    };
    await drag("in-progress", "todo");
    await drag("todo", "in-progress");

    await more.click();
    await page.getByRole("menuitemcheckbox", { name: "Show 11 empty statuses" }).click();
    assert.equal(await columns.count(), 15, "all configured statuses plus imported and unstatused columns appear");
    await action("todo").click();
    await collapse.waitFor();
    await column("todo").getByRole("button", { name: "Add to To do", exact: true }).click();
    await collapse.waitFor({ state: "hidden" });
    const form = column("todo").locator(".plugin-view-create-form");
    const title = form.getByRole("textbox", { name: "Title" });
    await title.press("Escape");
    await form.waitFor({ state: "hidden" });
    await column("todo").getByRole("button", { name: "+ Add", exact: true }).click();
    await title.fill("Created in To do");
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await card("todo", "Created in To do").waitFor();
    if (await form.count()) await title.press("Escape");
    if (process.env.KANBAN_SHOT) await page.screenshot({ path: process.env.KANBAN_SHOT });
    await more.click();
    await page.getByRole("menuitemcheckbox", { name: "Hide empty statuses" }).click();
    assert.equal(await columns.count(), 5, "the populated To do column stays visible");
    await page.locator(".core-object-row", { hasText: "Simple status project" }).click();
    // NO-222: "Showing" became the Show chips in Filter and sort.
    await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
    await page.getByRole("dialog", { name: "Filter and sort" }).getByRole("button", { name: "All types", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Filter and sort" }).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "New task", exact: true }).click();
    const newTaskForm = page.locator(".plugin-view-create-form");
    await newTaskForm.getByRole("textbox", { name: "Title" }).fill("Simple task");
    await newTaskForm.getByRole("button", { name: "Add", exact: true }).click();
    const simpleCard = card("todo", "Simple task");
    await simpleCard.waitFor();
    assert.equal(await board.getByText("Plain note", { exact: true }).count(), 0);
    const box = await simpleCard.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2);
      await board.locator(".plugin-view-kanban-ghost").waitFor();
      assert.deepEqual(await columns.evaluateAll((items) => items.map((item) => item.dataset.kanbanCol)), ["todo", "in-progress", "blocked", "done"]);
      if (process.env.KANBAN_SHOT) await page.screenshot({ path: process.env.KANBAN_SHOT });
    } finally {
      await page.mouse.up();
    }
    assert.deepEqual(errors, [], "the scenario produces no uncaught application errors");
    console.log(`PASS ${name}: column menus, collapse/expand, last-card round trip, status count, and column quick add`);
  } catch (error) {
    if (page && process.env.KANBAN_SHOT) await page.screenshot({ path: process.env.KANBAN_SHOT }).catch(() => {});
    throw error;
  } finally {
    await browser?.close().catch(() => {});
    sandbox("stop", name, "--pid", String(pid));
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
