// Run npm run test:editor-behaviour after building the current debug app with
// npm run sandbox:build. See docs/AGENT_SANDBOX.md for the external Playwright
// install and NODE_PATH. Optionally pass a card key after -- to run its cases.
// Add a named test below. Mark a reproduced defect with known: true and remove
// the flag when its card lands. Known cases must fail an assertion, and an
// unexpected pass fails the run. Setup, clipboard and automation errors always fail.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFile, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright-core");
const { create, enablePlugin, openObject } = require("../../demo/lib.cjs");
const { document099, legacyMarkdown, legacyLayoutMarkdown, currentLayoutDocument } = require("./compat-099-fixture.cjs");

const name = `codex-editor-behaviour-${process.pid}`;
const sandbox = (...args) => execFileSync(process.execPath, [
  path.join(__dirname, "../sandbox.cjs"), ...args,
], { encoding: "utf8" });
const cases = [];
function test(card, label, run, known = false) {
  cases.push({ card, label, run, known });
}

async function withMcp(dbPath, run) {
  const server = path.resolve(__dirname, "../../../mcp-server");
  const sdk = (file) => import(pathToFileURL(path.join(server, "node_modules/@modelcontextprotocol/sdk/dist/esm/client", file)).href);
  const { Client } = await sdk("index.js");
  const { StdioClientTransport } = await sdk("stdio.js");
  const client = new Client({ name: "compat-099", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(server, "index.js")],
      env: { ...process.env, NOTIBLE_DB_PATH: dbPath },
    }));
    return await run(async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return JSON.parse(result.content[0].text);
    });
  } finally {
    await client.close();
  }
}

const readMcpNote = (dbPath, id) => withMcp(dbPath, (call) => call("get_note", { id }));

test("NO-181", "search snippets show rendered text without Markdown syntax", async (ui) => {
  const { page, title } = ui;
  await ui.paste("## Heading\n\n**Needle** [Documentation](https://example.org) [[Target|Alias]]\n\n- [x] Finished");
  await page.locator(".core-dirty.is-saved").waitFor();
  await ui.key("Control+k");
  await page.getByRole("textbox", { name: "Search notes and settings" }).fill("Needle");
  const snippet = page.locator(".core-search-hit", { hasText: title }).locator(".core-search-hit-snippet");
  await snippet.waitFor();
  assert.equal(await snippet.textContent(), "Heading Needle Documentation Alias Finished");
});

test("NO-181", "Polish views use per-type fields and share status colours with the timeline", async (ui) => {
  const { page } = ui;
  const ctx = { page, invoke: (command, args) => page.evaluate(([name, params]) =>
    window.__TAURI_INTERNALS__.invoke(name, params), [command, args]) };
  await enablePlugin(ctx, "Planning");
  await enablePlugin(ctx, "Finance");
  const project = await create(ctx, {
    type: "project", title: "Polish views fixture",
    props: { statusSet: "simple", _views: [{ id: "polish", name: "Polish views", layout: "table" }] },
  });
  const start = "2026-12-09";
  const due = "2026-12-10";
  const active = await create(ctx, { type: "task", title: "Active task fixture", parentId: project.id, props: { status: "in-progress", start, due } });
  await create(ctx, { type: "task", title: "Done task fixture", parentId: project.id, props: { status: "done" } });
  await create(ctx, { type: "task", title: "Review task fixture", parentId: project.id, props: { status: "review" } });
  await create(ctx, { type: "note", title: "Plain note fixture", parentId: project.id });
  await create(ctx, { type: "folder", title: "Folder fixture" });
  try {
    await page.evaluate(() => {
      localStorage.setItem("notible-language", "pl");
      localStorage.setItem("notible-core-theme", "night");
    });
    await page.reload();
    await openObject(ctx, project.title);
    const table = page.locator(".plugin-view-table");
    const note = table.getByRole("row", { name: /Plain note fixture/ });
    const task = table.getByRole("row", { name: /Active task fixture/ });
    await note.waitFor();
    assert.equal(await note.getByRole("cell", { name: "Notatka", exact: true }).count(), 1);
    assert.equal(await task.getByRole("cell", { name: "Zadanie", exact: true }).count(), 1);
    assert.equal(await note.locator(".nb-datepicker, [role=combobox]").count(), 0);
    assert.equal(await task.locator(".nb-datepicker").count(), 1);
    assert.equal(await task.getByRole("combobox", { name: "Priorytet" }).count(), 1);

    await page.locator(".plugin-view-layouts").getByRole("button", { name: "Lista", exact: true }).click();
    const review = page.locator(".plugin-view-list-group", { hasText: "Review task fixture" });
    await review.waitFor();
    const groups = await page.locator(".plugin-view-list-group").allTextContents();
    assert.ok(groups.findIndex((text) => text.includes("Review task fixture"))
      < groups.findIndex((text) => text.includes("Done task fixture")));
    const activeStatus = page.locator(".plugin-view-list-row", { hasText: "Active task fixture" }).locator(".plugin-view-status-dot");
    const listColor = await activeStatus.evaluate((element) => getComputedStyle(element).backgroundColor);

    await page.locator(".core-object-tabs").getByRole("tab", { name: "Oś czasu" }).click();
    const bar = page.locator(`[data-gantt-item-id="${active.id}"] .pd-gantt-bar`);
    await bar.waitFor();
    assert.equal(await bar.evaluate((element) => getComputedStyle(element).backgroundColor), listColor);

    await page.locator(".core-object-tabs").getByRole("tab", { name: "Finanse" }).click();
    const finance = page.getByRole("button", { name: "Import i eksport", exact: true });
    await finance.click();
    assert.equal(await page.locator(".pd-finance-toolbar").getByRole("menuitem").count(), 3);

    await openObject(ctx, "Folder fixture");
    const plainEditor = page.getByRole("button", { name: "Użyj zwykłego edytora notatek", exact: true });
    await plainEditor.waitFor();
    assert.equal(await plainEditor.locator("span").textContent(), "Użyj zwykłego edytora notatek");
  } finally {
    await page.evaluate(() => {
      localStorage.removeItem("notible-language");
      localStorage.removeItem("notible-core-theme");
    });
    await page.reload();
    await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor();
  }
});

test("NO-165", "K3 slash Divider preserves literal Markdown and empty paragraphs", async (ui) => {
  await ui.insert("**raw**");
  for (let i = 0; i < 5; i++) await ui.key("Enter");
  await ui.key("Control+Home");
  await ui.key("ArrowDown");
  await ui.insert("---");
  await ui.key("Control+End");
  const before = (await ui.blocks()).slice(0, -1);
  if (!before.some((block) => block.text === "**raw**") ||
      !before.some((block) => block.text === "---") ||
      before.filter((block) => block.text === "").length < 2) {
    throw new Error(`The literal-paragraph fixture was not created: ${JSON.stringify(before)}`);
  }
  await ui.slash("Divider");
  assert.deepEqual((await ui.blocks()).slice(0, before.length), before);
  assert.equal(await ui.editor.locator("hr").count(), 1);
  await ui.reopen(ui.title);
  assert.deepEqual((await ui.blocks()).slice(0, before.length), before);
  assert.equal(await ui.editor.locator("hr").count(), 1);
});

test("NO-165", "a command in the middle keeps the paragraphs on both sides", async (ui) => {
  await ui.insert("Before");
  await ui.key("Enter");
  await ui.key("Enter");
  await ui.insert("After");
  await ui.key("ArrowUp");
  await ui.slash("Divider");
  const expected = [["P", "Before"], ["HR", ""], ["P", "After"]];
  const structure = async () => (await ui.blocks()).filter(({ tag, text }) => tag === "HR" || text)
    .map(({ tag, text }) => [tag, text]);
  assert.deepEqual(await structure(), expected);
  await ui.reopen(ui.title);
  assert.deepEqual(await structure(), expected);
});

test("NO-166", "K1 consecutive images retain paste order", async (ui) => {
  await ui.image("red");
  const first = await ui.editor.locator("img").first().getAttribute("src");
  await ui.image("blue", 2);
  const sources = await ui.editor.locator("img").evaluateAll((images) => images.map((image) => image.src));
  assert.equal(sources[0], first);
  assert.notEqual(sources[0], sources[1]);
});

test("NO-166", "K1 two pastes in the same event turn retain clipboard order", async (ui) => {
  await ui.paste("", "red", "blue");
  await ui.editor.locator("img").nth(1).waitFor({ state: "attached" });
  assert.deepEqual(await ui.imageWidths(), [120, 130]);
  await ui.reopen(ui.title);
  assert.deepEqual(await ui.imageWidths(), [120, 130]);
});

for (const [id, atStart] of [["K2", false], ["S4", true]]) {
  test("NO-166", `${id} typing after image paste stays after the image`, async (ui) => {
    await ui.type("Original");
    if (atStart) await ui.key("Home");
    await ui.image();
    await ui.type("Inserted");
    assert.ok(await ui.textIsAfter("Inserted", "img"));
    if (atStart) assert.deepEqual((await ui.blocks()).filter(({ text }) => text).map(({ text }) => text), ["Inserted", "Original"]);
  });
}

test("NO-166", "W7 prefilled Mermaid stays intact when typing after insertion", async (ui) => {
  for (const withFollowingParagraph of [false, true]) {
    await ui.clear();
    if (withFollowingParagraph) {
      await ui.key("Enter");
      await ui.type("Existing");
      await ui.key("Control+Home");
    }
    await ui.slash("Mermaid diagram");
    const diagram = cleanText(await ui.editor.locator("pre code").textContent());
    await ui.type("AfterBlock");
    assert.ok(await ui.textIsAfter("AfterBlock", "pre"));
    assert.equal(cleanText(await ui.editor.locator("pre code").textContent()), diagram);
  }
});

test("NO-166", "W8 an empty code block consistently receives the next keystrokes", async (ui) => {
  for (const prefix of ["", "Before"]) {
    await ui.clear();
    if (prefix) {
      await ui.type(prefix);
      await ui.key("Enter");
    }
    await ui.slash("Code block");
    await ui.type("codeExample");
    assert.equal(cleanText(await ui.editor.locator("pre code").textContent()), "codeExample");
  }
});

test("NO-166", "N1 redo restores the caret after the restored text", async (ui) => {
  await ui.type("First");
  await ui.key("Enter");
  await ui.type("Second");
  await ui.key("Control+z");
  await ui.key("Control+y");
  await ui.type("AfterRedo");
  assert.match(await ui.editor.textContent(), /SecondAfterRedo/u);
});

test("NO-167", "K4 Backspace selects an adjacent image before deleting it", async (ui) => {
  await ui.image();
  await ui.key("Control+End");
  await ui.key("Backspace");
  assert.equal(await ui.editor.locator("img").count(), 1);
  assert.equal(await ui.page.getByRole("button", { name: /resize image/i }).count(), 1);
  await ui.key("Backspace");
  assert.equal(await ui.editor.locator("img").count(), 0);
  await ui.key("Control+z");
  assert.equal(await ui.editor.locator("img").count(), 1);
});

test("NO-167", "S1 text on the image line is placed in a separate block", async (ui) => {
  await ui.type("Above");
  await ui.image();
  assert.equal(await ui.editor.locator('figure[contenteditable="false"] img').count(), 1);
  await ui.key("Control+Home");
  await ui.key("ArrowDown");
  await ui.type("Below");
  assert.equal(await ui.editor.locator(":scope > :has(img)").filter({ hasText: "Below" }).count(), 0);
  assert.ok(await ui.textIsAfter("Below", "img"));
});

test("NO-167", "S2 clicking an image reveals resize and image controls", async (ui) => {
  await ui.image();
  const image = ui.editor.locator("img");
  await ui.clickImage();
  const resize = ui.page.getByRole("button", { name: /resize image/i });
  const handle = await resize.boundingBox();
  assert.ok(handle, "Image resize control");
  await ui.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await ui.page.mouse.down();
  await ui.page.mouse.move(handle.x + handle.width / 2 + 40, handle.y + handle.height / 2);
  await ui.page.mouse.up();
  assert.equal(await image.getAttribute("width"), "160");
  await ui.page.getByRole("button", { name: /image options/i }).click();
  await ui.page.getByRole("textbox", { name: /alternative text/i }).fill("A [diagram]");
  await ui.page.getByRole("textbox", { name: /image width/i }).fill("180");
  await ui.page.getByRole("button", { name: "Save", exact: true }).click();
  await ui.reopen(ui.title);
  assert.equal(await image.getAttribute("alt"), "A [diagram]");
  assert.equal(await image.getAttribute("width"), "180");
});

test("NO-167", "S3 inserting an image mid-paragraph preserves both text fragments and whitespace", async (ui) => {
  await ui.type("Left Right");
  await ui.key("Home");
  for (let i = 0; i < 5; i++) await ui.key("ArrowRight");
  await ui.image();
  assert.deepEqual((await ui.blocks()).slice(0, 3).map(({ text, image }) => [text, image]), [
    ["Left ", false], ["", true], ["Right", false],
  ]);
  await ui.reopen(ui.title);
  assert.deepEqual((await ui.blocks()).slice(0, 3).map(({ text, image }) => [text, image]), [
    ["Left ", false], ["", true], ["Right", false],
  ]);
});

test("NO-167", "N3 pasted image gets its final block layout immediately", async (ui) => {
  await ui.type("Above");
  await ui.image();
  const afterPaste = await ui.blocks();
  await ui.key("Enter");
  await ui.type("Below");
  assert.deepEqual((await ui.blocks()).slice(0, 2), afterPaste.slice(0, 2));
  assert.deepEqual(afterPaste.slice(0, 2).map(({ text, image }) => [text, image]), [
    ["Above", false], ["", true],
  ]);
});

test("NO-167", "pasted images remain in bulleted and numbered items", async (ui) => {
  for (const [index, prefix] of ["- ", "1. "].entries()) {
    if (index) await ui.clear();
    await ui.type(prefix + "Parent");
    await ui.image();
    await ui.type("Caption");
    await ui.key("Enter");
    await ui.type("Next");
    const items = ui.editor.locator("li");
    assert.equal(await items.first().locator("img").count(), 1);
    assert.match(await items.first().textContent(), /Caption/u);
    assert.equal(await items.last().textContent(), "Next");
  }
});

test("NO-176", "pasting into a paragraph places the caret between the image and trailing text", async (ui) => {
  await ui.type("Before after");
  await ui.key("Home");
  for (let i = 0; i < "Before ".length; i++) await ui.key("ArrowRight");
  await ui.image();
  await ui.type("Caption");
  assert.deepEqual((await ui.blocks()).filter(({ text, image }) => text || image).map(({ text, image }) => [text, image]), [
    ["Before ", false], ["", true], ["Captionafter", false],
  ]);
});

test("NO-176", "the first DOM update with a pasted image already has its final caret", async (ui) => {
  await ui.type("Before after");
  await ui.key("Home");
  for (let i = 0; i < "Before ".length; i++) await ui.key("ArrowRight");
  await ui.editor.evaluate((root) => {
    // CCS/1 RULE: Observe the first image DOM update before any deferred animation-frame caret repair.
    const observer = new MutationObserver(() => {
      const image = root.querySelector("img");
      if (!image) return;
      observer.disconnect();
      const trailing = image.closest("figure")?.nextElementSibling;
      const selection = getSelection();
      const caret = selection?.anchorNode;
      root.dataset.pasteCaret = "incorrect";
      if (trailing?.textContent !== "after" || !caret || !trailing.contains(caret) || !selection.isCollapsed) return;
      const prefix = document.createRange();
      prefix.setStart(trailing, 0);
      prefix.setEnd(caret, selection.anchorOffset);
      if (prefix.toString().replace(/\u200b/gu, "") === "") root.dataset.pasteCaret = "committed";
    });
    observer.observe(root, { childList: true, subtree: true });
  });
  await ui.paste("", "red");
  await ui.editor.locator("img").waitFor({ state: "attached" });
  const firstCommit = await ui.editor.evaluate((root) => {
    const result = root.dataset.pasteCaret;
    delete root.dataset.pasteCaret;
    return result;
  });
  assert.equal(firstCommit, "committed",
    "the first image DOM update must already place the caret before the trailing text");
});

test("NO-177", "image width errors use the app's message in English and Polish", async (ui) => {
  const { page } = ui;
  await ui.image();
  await page.locator(".core-dirty.is-saved").waitFor();
  const image = ui.editor.locator("img");
  try {
    for (const [options, save, message] of [
      ["Image options", "Save", "Enter a width with up to 4 digits."],
      ["Opcje obrazu", "Zapisz", "Wpisz szerokość składającą się z maksymalnie 4 cyfr."],
    ]) {
      if (options === "Opcje obrazu") {
        await page.evaluate(() => localStorage.setItem("notible-language", "pl"));
        await page.reload();
        await page.locator(".core-object-row").filter({ has: page.getByText(ui.title, { exact: true }) }).first().click();
      }
      await ui.clickImage();
      await page.getByRole("button", { name: options, exact: true }).click();
      const form = page.locator(".core-image-options");
      const width = form.locator('input[name="width"]');
      const submit = form.getByRole("button", { name: save, exact: true });
      await form.evaluate((element) => {
        element.addEventListener("invalid", () => { element.dataset.nativeInvalid = "true"; }, true);
      });
      const previous = await image.getAttribute("width");
      for (const invalid of ["wide", "10000", "0", "0000"]) {
        await width.fill(invalid);
        await submit.click();
        const alert = form.getByRole("alert");
        await alert.waitFor();
        assert.equal(await alert.textContent(), message);
        assert.equal(await width.getAttribute("aria-invalid"), "true");
        assert.equal(await form.getAttribute("data-native-invalid"), null);
        assert.equal(await image.getAttribute("width"), previous);
      }
      await width.fill(options === "Image options" ? "180" : "");
      await form.getByRole("alert").waitFor({ state: "hidden" });
      await submit.click();
      await form.waitFor({ state: "hidden" });
      assert.equal(await image.getAttribute("width"), options === "Image options" ? "180" : null);
      await page.locator(".core-dirty.is-saved").waitFor();
    }
  } finally {
    await page.evaluate(() => localStorage.removeItem("notible-language"));
    await page.reload();
    await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).waitFor();
  }
});

test("NO-177", "printed heading levels 4–6 remain at least as large as body text", async (ui) => {
  const { CORE_PRINT_DEFAULTS, printableDocument } = await import("../../../src/core/app/corePrint.ts");
  const html = printableDocument("Heading sizes", "<h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6><p>Body</p>", CORE_PRINT_DEFAULTS);
  const [h3, h4, h5, h6, body] = await ui.page.evaluate(async (source) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
    frame.srcdoc = source;
    document.body.append(frame);
    try {
      await loaded;
      return ["h3", "h4", "h5", "h6", "p"].map((selector) =>
        parseFloat(frame.contentWindow.getComputedStyle(frame.contentDocument.querySelector(selector)).fontSize));
    } finally {
      frame.remove();
    }
  }, html);
  assert.ok(h3 > h4 && h4 > h5 && h5 > h6 && h6 >= body, `Computed font sizes: ${[h3, h4, h5, h6, body]}`);
});

for (const [id, formats] of [
  ["W1", [["**b**", "strong", "b"], ["*i*", "em", "i"], ["~~s~~", "s", "s"], ["`c`", "code", "c"]]],
  ["W2", [["_i_", "em", "i"]]],
]) {
  test("NO-168", `${id} closing inline Markdown applies the mark at both typing speeds`, async (ui) => {
    const actual = [];
    for (const delay of [0, 125]) {
      for (const [source, tag] of formats) {
        await ui.clear();
        await ui.type(source, delay);
        actual.push(await ui.editor.locator(tag).allTextContents());
      }
    }
    assert.deepEqual(actual, [...formats, ...formats].map(([, , text]) => [text]));
    await ui.clear();
    for (const [source] of formats) await ui.type(`Before ${source} after `);
    await ui.reopen(ui.title);
    for (const [, tag, text] of formats) assert.deepEqual(await ui.editor.locator(tag).allTextContents(), [text]);
  });
}

test("NO-168", "S6 Ctrl+E applies inline code to selected text", async (ui) => {
  await ui.type("sample");
  await ui.key("Shift+Home");
  await ui.key("Control+e");
  assert.deepEqual(await ui.editor.locator("p code").allTextContents(), ["sample"]);
  await ui.key("Control+e");
  assert.equal(await ui.editor.locator("p code").count(), 0);
  await ui.key("End");
  await ui.key("Space");
  await ui.key("Control+e");
  await ui.type("inline");
  await ui.reopen(ui.title);
  assert.deepEqual(await ui.editor.locator("p code").allTextContents(), ["inline"]);
});

test("NO-168", "underscores in identifiers and asterisks in multiplication remain literal", async (ui) => {
  await ui.type("snake_case_id 2*3*4");
  assert.equal((await ui.blocks())[0].text, "snake_case_id 2*3*4");
  assert.equal(await ui.editor.locator("em, strong, del, code").count(), 0);
  await ui.reopen(ui.title);
  assert.equal((await ui.blocks())[0].text, "snake_case_id 2*3*4");
  assert.equal(await ui.editor.locator("em, strong, del, code").count(), 0);
});

test("NO-195", "an Explorer-ordered note keeps every unedited byte through edit, Download and reopen", async (ui) => {
  const { page, editor } = ui;
  const invoke = (command, args = {}) => page.evaluate(([name, params]) =>
    window.__TAURI_INTERNALS__.invoke(name, params), [command, args]);
  const importFile = async (basename, bytes) => {
    const file = path.join(path.dirname(ui.dbPath), basename);
    await writeFile(file, bytes);
    sandbox("pick", name, file);
    const granted = await invoke("pick_file");
    assert.ok(granted, "the sandbox granted the fixture file");
    return invoke("import_markdown", { path: granted });
  };
  const title = "Explorer fixture";
  const source = `# ${title}\n\n${legacyMarkdown}`;
  // import_markdown and Explorer open both use markdown_open::read_note's parser.
  const note = await importFile("explorer.md", source);
  assert.ok(note.content.startsWith('{"content":'), "the fixture has Rust JSON key order");
  assert.equal(JSON.parse(note.content).content.filter((node) => !node.content).length, 9);
  await openObject({ page, invoke }, title);
  await editor.getByText("Koniec", { exact: true }).click();
  await ui.key("End");
  await ui.insert("!");
  await editor.getByText("Koniec!", { exact: true }).waitFor();
  await page.locator(".core-dirty.is-saved").waitFor();
  const saved = await invoke("get_object", { id: note.id });
  assert.equal(saved.content, note.content.replace("Koniec", "Koniec!"));
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download as Markdown (.md)", exact: true }).click(),
  ]);
  const bytes = await readFile(await download.path());
  assert.equal(bytes.toString(), source.replace("Koniec", "Koniec!"));
  const reopened = await importFile("explorer-downloaded.md", bytes);
  assert.equal(reopened.content, saved.content);
});

test("NO-180", "opening, renaming and editing a 0.99 note preserve untouched body bytes", async (ui) => {
  const content = document099(legacyMarkdown);
  const { page, editor, title } = ui;
  const invoke = (command, args) => page.evaluate(([command, args]) =>
    window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const titleField = page.getByRole("textbox", { name: "Note title" });
  const anchor = page.getByText("Editor behaviour anchor", { exact: true });

  await anchor.click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Editor behaviour anchor");
  const { id } = (await invoke("list_objects", {})).find((object) => object.title === title);
  await invoke("update_object", { id, content });
  await page.getByText(title, { exact: true }).click();
  await editor.getByText("Koniec", { exact: true }).waitFor();
  assert.equal((await invoke("get_object", { id })).content, content, "opening");

  const savedTitle = title + " saved";
  await titleField.fill(savedTitle);
  await page.locator(".core-dirty.is-saved").waitFor();
  const saved = await invoke("get_object", { id });
  assert.equal(saved.title, savedTitle);
  assert.equal(saved.content, content, "title-only autosave");

  const leftTitle = title + " saved on leave";
  await titleField.fill(leftTitle);
  await anchor.click();
  await page.waitForFunction(async ({ id, leftTitle }) => {
    const object = await window.__TAURI_INTERNALS__.invoke("get_object", { id });
    return object.title === leftTitle;
  }, { id, leftTitle });
  assert.equal((await invoke("get_object", { id })).content, content, "title-only save on leave");

  await ui.reopen(leftTitle);
  await editor.getByText("Koniec", { exact: true }).click();
  await ui.key("End");
  await ui.insert("!");
  await editor.getByText("Koniec!", { exact: true }).waitFor();
  await page.locator(".core-dirty.is-saved").waitFor();
  const edited = await invoke("get_object", { id });
  assert.equal(edited.content, content.replace("Koniec", "Koniec!"), "one-character body edit");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download as Markdown (.md)", exact: true }).click(),
  ]);
  const downloaded = await readFile(await download.path());
  assert.equal(downloaded.toString(), `# ${leftTitle}\n\n${legacyMarkdown.replace("Koniec", "Koniec!")}`);
  await page.locator('input[accept^=".md,"]').setInputFiles({
    name: "compat-099.md", mimeType: "text/markdown", buffer: downloaded,
  });
  await page.getByText(`Imported “${leftTitle}”.`, { exact: true }).waitFor();
  const imported = (await invoke("list_objects", {})).find((object) => object.title === leftTitle && object.id !== id);
  assert.equal(imported?.content, edited.content, "imported Markdown");
  const mcp = await readMcpNote(ui.dbPath, id);
  assert.equal(mcp.text, legacyMarkdown.replace("Koniec", "Koniec!").trimEnd());
});

test("NO-180", "new literal paragraphs and blank lines keep editor layout outside the stored text", async (ui) => {
  await ui.insert("**raw**");
  await ui.key("Enter");
  await ui.key("Enter");
  await ui.insert("After");
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  const note = await ui.page.evaluate(async (title) => {
    const list = await window.__TAURI_INTERNALS__.invoke("list_objects");
    return list.find((object) => object.title === title);
  }, ui.title);
  assert.doesNotMatch(note.content, /\u200b/u);
  assert.deepEqual(JSON.parse(note.content).content, [
    { type: "paragraph", attrs: { notibleLayout: "literal" }, content: [{ type: "text", text: "**raw**" }] },
    { type: "paragraph", attrs: { notibleLayout: "empty" } },
    { type: "paragraph", content: [{ type: "text", text: "After" }] },
  ]);
  await ui.reopen(ui.title);
  assert.deepEqual((await ui.blocks()).map(({ text }) => text), ["**raw**", "", "After"]);
  assert.equal(await ui.editor.locator("strong").count(), 0);
  assert.equal((await readMcpNote(ui.dbPath, note.id)).text, "\\*\\*raw\\*\\*\n\nAfter");
  await ui.key("Control+k");
  await ui.page.getByRole("textbox", { name: "Search notes and settings" }).fill("raw");
  const snippet = ui.page.locator(".core-search-hit", { hasText: ui.title }).locator(".core-search-hit-snippet");
  assert.equal(await snippet.textContent(), "**raw** After");
});

test("NO-187", "MCP reads and reapplies compatibility notes without changing the stored body", async (ui) => {
  const invoke = (command, args) => ui.page.evaluate(([name, params]) =>
    window.__TAURI_INTERNALS__.invoke(name, params), [command, args]);
  await withMcp(ui.dbPath, async (call) => {
    for (const [index, content] of [
      document099(legacyMarkdown), document099(legacyLayoutMarkdown), currentLayoutDocument,
    ].entries()) {
      const title = `MCP compatibility fixture ${index}`;
      const { id } = await invoke("create_object", { type: "note", title, content, props: "{}" });
      const before = await call("get_note", { id });
      if (index > 0) assert.equal(before.text, "\\*\\*raw\\*\\*\n\nAfter");
      const proposal = await call("propose_object_update", {
        id, title: title + " renamed", content: before.text, expectedUpdatedAt: before.updated_at,
      });
      assert.deepEqual(proposal.changes, ["title"]);
      const updated = await call("apply_object_update", { proposalId: proposal.proposalId });
      assert.equal(updated.title, title + " renamed");
      assert.equal((await invoke("get_object", { id })).content, content);
    }
  });
});

test("NO-180", "a 0.99 Typewriter scene keeps asterisk bullets and dialogue on save", async (ui) => {
  const { page, editor } = ui;
  const invoke = (command, args = {}) => page.evaluate(([command, args]) =>
    window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const ctx = { page, invoke };
  await enablePlugin(ctx, "Typewriter");
  await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke("list_types"))
    .some(({ name }) => name === "notible.typewriter.scene"));
  const manuscript = await create(ctx, { type: "notible.typewriter.manuscript", title: "0.99 manuscript" });
  const chapter = await create(ctx, { type: "notible.typewriter.chapter", title: "0.99 chapter", parentId: manuscript.id });
  const source = "* Scene bullet\n* Second bullet\n\n- Dzień dobry\n";
  const scene = await create(ctx, {
    type: "notible.typewriter.scene", title: "0.99 scene", parentId: chapter.id, content: document099(source),
  });
  await openObject(ctx, scene.title);
  const dialogue = editor.locator("p").getByText("- Dzień dobry", { exact: true });
  await dialogue.waitFor();
  assert.deepEqual((await editor.locator("li").allTextContents()).map(cleanText), ["Scene bullet", "Second bullet"]);
  assert.equal((await invoke("get_object", { id: scene.id })).content, scene.content);
  await dialogue.click();
  await ui.key("End");
  await ui.insert("!");
  await page.locator(".core-dirty.is-saved").waitFor();
  assert.equal((await invoke("get_object", { id: scene.id })).content, document099(source.replace("dobry", "dobry!")));
});

test("NO-173", "opening and saving an existing note preserves URL and path bytes", async (ui) => {
  const text = "See https://example.org/_seg_/static, https://example.org/a_b_c and /_seg_/static.";
  const content = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const titleField = ui.page.getByRole("textbox", { name: "Note title" });
  const anchor = ui.page.getByText("Editor behaviour anchor", { exact: true });
  const title = ui.title;
  await anchor.click();
  await ui.page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Editor behaviour anchor");
  const id = await ui.page.evaluate(async ({ title, content }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const note = (await invoke("list_objects", {})).find((object) => object.title === title);
    await invoke("update_object", { id: note.id, content });
    return note.id;
  }, { title, content });
  await ui.page.getByText(title, { exact: true }).click();
  await ui.editor.getByText(text, { exact: true }).waitFor();
  assert.equal(await ui.editor.locator("em").count(), 0);

  const savedTitle = title + " saved";
  await titleField.fill(savedTitle);
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  const saved = await ui.page.evaluate((id) => window.__TAURI_INTERNALS__.invoke("get_object", { id }), id);
  assert.equal(saved.title, savedTitle);
  assert.deepEqual(Buffer.from(saved.content), Buffer.from(content));
});

test("NO-173", "typed URLs stay literal until autolink and prose still italicizes", async (ui) => {
  const url = "https://example.org/a_b_c/_seg_";
  await ui.type(url);
  assert.equal((await ui.blocks())[0].text, url);
  assert.equal(await ui.editor.locator("em").count(), 0);
  await ui.key("Space");
  assert.equal(await ui.editor.locator('[data-url="' + url + '"]').count(), 1);
  await ui.type("(_italic_)");
  assert.deepEqual(await ui.editor.locator("em").allTextContents(), ["italic"]);
  await ui.key("Enter");
  await ui.type("* item *x*");
  assert.deepEqual(await ui.editor.locator("li em").allTextContents(), ["x"]);
  await ui.reopen(ui.title);
  assert.deepEqual(await ui.editor.locator("li").allTextContents(), ["item x"]);
  assert.deepEqual(await ui.editor.locator("li em").allTextContents(), ["x"]);
});

test("NO-182", "commas and semicolons allow underscore emphasis in typing and stored Markdown", async (ui) => {
  const source = "a,_b_ and c;_d_";
  await ui.type(source);
  assert.deepEqual(await ui.editor.locator("em").allTextContents(), ["b", "d"]);
  const { page, title } = ui;
  await page.locator(".core-dirty.is-saved").waitFor();
  await page.getByText("Editor behaviour anchor", { exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Editor behaviour anchor");
  await page.evaluate(async ({ content, title }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const { id } = (await invoke("list_objects")).find((object) => object.title === title);
    await invoke("update_object", { id, content });
  }, { content: document099(source), title });
  await ui.reopen(title);
  assert.deepEqual(await ui.editor.locator("em").allTextContents(), ["b", "d"]);
});

for (const [id, source, selector, keys] of [
  ["W3", "* ", "ul li", []],
  ["W4", "```js", 'pre[data-lang="js"]', ["Enter", "Space"]],
  ["W5", "---", "hr", ["Enter"]],
  ["S7", "[ ] ", 'li[data-task="true"]', []],
]) {
  test("NO-169", `${id} live shortcut ${JSON.stringify(source)}`, async (ui) => {
    for (const key of keys.length ? keys : [null]) {
      await ui.editor.focus();
      await ui.clear();
      await ui.type(source);
      if (key) await ui.key(key);
      assert.equal(await ui.editor.locator(selector).count(), 1);
      await ui.type("Example");
      await ui.reopen(ui.title);
      assert.equal(await ui.editor.locator(selector).count(), 1);
      assert.equal((await ui.blocks()).filter(({ text }) => text.includes("Example")).length, 1);
    }
  });
}

test("NO-169", "S5 a typed bare URL becomes an editable link", async (ui) => {
  const link = ui.editor.locator('[data-url="https://example.org"], a[href="https://example.org"]');
  for (const key of ["Space", "Enter"]) {
    await ui.editor.focus();
    await ui.clear();
    await ui.type("See https://example.org.");
    await ui.key(key);
    assert.equal(await link.count(), 1);
    await ui.type("After");
    await ui.reopen(ui.title);
    assert.equal(await link.count(), 1);
    assert.match(await ui.editor.textContent(), /\.\s*After/u);
  }
});

test("NO-169", "W3 pasted asterisk bullets also survive save and reopen", async (ui) => {
  await ui.paste("* First\n* Second");
  assert.deepEqual(await ui.editor.locator("ul li").allTextContents(), ["First", "Second"]);
  await ui.reopen(ui.title);
  assert.deepEqual(await ui.editor.locator("ul li").allTextContents(), ["First", "Second"]);
});

test("NO-175", "asterisk bullets round-trip in Typewriter while normal notes save dash bullets", async (ui) => {
  const { page } = ui;
  const invoke = (command, args = {}) => page.evaluate(([command, args]) =>
    window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const ctx = { page, invoke };
  await ui.type("* Normal bullet");
  await ui.reopen(ui.title);
  const note = (await invoke("list_objects")).find(({ title }) => title === ui.title);
  assert.equal(JSON.parse(note.content).content[0].content[0].text, "- Normal bullet");

  await enablePlugin(ctx, "Typewriter");
  await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke("list_types"))
    .some(({ name }) => name === "notible.typewriter.scene"));
  const manuscript = await create(ctx, { type: "notible.typewriter.manuscript", title: "Editor manuscript" });
  const chapter = await create(ctx, { type: "notible.typewriter.chapter", title: "Editor chapter", parentId: manuscript.id });
  const scene = await create(ctx, { type: "notible.typewriter.scene", title: "Editor scene", parentId: chapter.id });
  await openObject(ctx, scene.title);
  await ui.editor.click();
  await ui.type("* Scene bullet");
  await ui.key("Enter");
  await ui.type("Second bullet");
  await ui.key("Enter");
  await ui.key("Enter");
  await ui.type("- Dialogue");
  const assertScene = async () => {
    assert.deepEqual((await ui.editor.locator("ul li").allTextContents()).map(cleanText), ["Scene bullet", "Second bullet"]);
    assert.equal(await ui.editor.getByText("- Dialogue", { exact: true }).count(), 1);
  };
  await assertScene();
  await page.locator(".core-dirty.is-saved").waitFor();
  const saved = await invoke("get_object", { id: scene.id });
  assert.deepEqual(JSON.parse(saved.content).content.map((line) => line.content?.[0]?.text),
    ["* Scene bullet", "* Second bullet", "- Dialogue"], saved.content);
  await openObject(ctx, "Editor behaviour anchor");
  await openObject(ctx, scene.title);
  await ui.editor.getByText("Scene bullet", { exact: true }).waitFor();
  await assertScene();
});

test("NO-174", "a selection's unmatched Link filter returns typing to the note", async (ui) => {
  for (const filter of ["", "lin"]) {
    await ui.clear();
    await ui.type("Read these docs");
    for (let i = 0; i < 4; i++) await ui.key("Shift+ArrowLeft");
    await ui.openSlash(filter);
    await ui.option("Link").waitFor();
    await ui.type("q");
    await ui.menu.waitFor({ state: "hidden" });
    await ui.type("uick");
    assert.equal((await ui.blocks())[0].text, "Read these quick");
    await ui.key("Enter");
    await ui.type("Next");
    assert.deepEqual((await ui.blocks()).filter(({ text }) => text).map(({ text }) => text), ["Read these quick", "Next"]);
  }
  await ui.reopen(ui.title);
  assert.deepEqual((await ui.blocks()).filter(({ text }) => text).map(({ text }) => text), ["Read these quick", "Next"]);
});

test("NO-182", "Backspace with an empty selection Link filter deletes the selected text", async (ui) => {
  await ui.type("Read these docs");
  for (let i = 0; i < 4; i++) await ui.key("Shift+ArrowLeft");
  await ui.openSlash("lin");
  for (let i = 0; i < 3; i++) await ui.key("Backspace");
  await ui.option("Link").waitFor();
  assert.equal(await ui.page.evaluate(() => getSelection().toString()), "docs");
  await ui.key("Backspace");
  await ui.menu.waitFor({ state: "hidden" });
  assert.equal((await ui.blocks())[0].text.trimEnd(), "Read these");
});

test("NO-170", "W6 /Link creates a link with the requested text and destination", async (ui) => {
  await ui.slash("Link");
  const dialog = ui.page.getByRole("dialog");
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: /text/i }).fill("Docs");
  await dialog.getByRole("textbox", { name: /url/i }).fill("javascript:invalid");
  await dialog.getByRole("button", { name: /insert|save/i }).click();
  await dialog.getByRole("alert").waitFor();
  await dialog.getByRole("textbox", { name: /url/i }).fill("https://example.org");
  await dialog.getByRole("button", { name: /insert|save/i }).click();
  const link = ui.editor.locator('[data-url="https://example.org"], a[href="https://example.org"]');
  assert.match(await link.textContent(), /Docs/u);
  await ui.type(" After");
  assert.ok(await ui.textIsAfter("After", ".core-md-link"));
  await ui.reopen(ui.title);
  assert.match(await link.textContent(), /Docs/u);
});

test("NO-170", "W6 /Link uses selected text and cancellation preserves it", async (ui) => {
  await ui.insert("Read these [docs]");
  for (let i = 0; i < 6; i++) await ui.key("Shift+ArrowLeft");
  await ui.slash("Link");
  const dialog = ui.page.getByRole("dialog");
  assert.equal(await dialog.getByRole("textbox", { name: "Text", exact: true }).inputValue(), "[docs]");
  assert.equal((await ui.blocks())[0].text, "Read these [docs]");
  await ui.key("Escape");
  await dialog.waitFor({ state: "hidden" });
  await ui.page.waitForFunction(() => getSelection().toString() === "[docs]");
  await ui.slash("Link");
  await dialog.getByRole("textbox", { name: "URL", exact: true }).fill("https://example.org/docs");
  await dialog.getByRole("button", { name: "Insert link", exact: true }).click();
  await ui.reopen(ui.title);
  const link = ui.editor.locator('.core-md-link[data-url="https://example.org/docs"]');
  assert.equal(await link.innerText(), "[docs]");
  assert.match((await ui.blocks())[0].text, /^Read these /u);
});

test("NO-170", "S8 slash menu stays beside the caret when filtering and scrolling", async (ui) => {
  const placement = async () => {
    const caret = await ui.editor.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().toJSON());
    const menu = await ui.menu.boundingBox();
    const below = menu.y >= caret.bottom;
    const gap = below ? menu.y - caret.bottom : caret.top - menu.y - menu.height;
    assert.ok(gap >= 0 && gap <= 12, `Vertical gap: ${gap}px`);
    return below;
  };
  await ui.editor.focus();
  await ui.insert("Top ");
  await ui.openSlash("Divider");
  assert.equal(await placement(), true);
  await ui.key("Escape");
  await ui.clear();
  for (let i = 0; i < 40; i++) {
    await ui.insert(`Line ${i}`);
    await ui.key("Enter");
  }
  await ui.key("Slash");
  await ui.menu.waitFor();
  assert.equal(await placement(), false);
  await ui.type("Divider");
  await placement();
});

for (const mode of ["typing", "text input", "slash", "toolbar", "paste", "HTML paste"]) {
  test("NO-163", `headings 1–6 via ${mode} survive save and reopen`, async (ui) => {
    const live = [];
    const reopened = [];
    for (let level = 1; level <= 6; level++) {
      const title = `Headings ${mode} ${level}`;
      await ui.newNote(title);
      const text = `Heading example ${level}`;
      if (mode === "typing") await ui.type(`${"#".repeat(level)} ${text}`);
      if (mode === "text input") {
        await ui.insert("#".repeat(level));
        await ui.insert(" ");
        await ui.type(text);
      }
      if (mode === "paste") await ui.paste(`${"#".repeat(level)} ${text}\nFollowing paragraph`);
      if (mode === "HTML paste") {
        await ui.editor.evaluate((root, { level, text }) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData("text/html", `<h${level}>${text}</h${level}><p>Following paragraph</p>`);
          clipboardData.setData("text/plain", `${text}\nFollowing paragraph`);
          root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
        }, { level, text });
      }
      if (mode === "slash") {
        await ui.openSlash(`Heading ${level}`);
        await ui.option(`Heading ${level}`).click();
        await ui.type(text);
      }
      if (mode === "toolbar") {
        await ui.type(text);
        await ui.key("Shift+Home");
        await ui.page.getByRole("button", { name: "Heading level", exact: true }).click();
        await ui.page.getByRole("button", { name: `Heading ${level}`, exact: true }).click();
      }
      live.push(await ui.editor.locator(`h${level}`).allTextContents());
      await ui.reopen(title);
      reopened.push(await ui.editor.locator(`h${level}`).allTextContents());
    }
    const expected = Array.from({ length: 6 }, (_, index) => [`Heading example ${index + 1}`]);
    assert.deepEqual({ live, reopened }, { live: expected, reopened: expected });
  });
}

test("baseline", "pasted Markdown saves and reopens with its structure intact", async (ui) => {
  await ui.paste([
    "# Import", "**Bold** and *italic* with `code` and [Docs](https://example.org)", "- Parent", "  - Nested",
    "- [x] Done", "> Quote", "| A | B |", "| --- | --- |", "| C | D |", "```python", "print(42)", "```",
  ].join("\n"));
  const outline = async () => {
    const checks = ["h1", "strong", "em", "p code", ".core-md-link", 'li[data-indent="1"]',
      'li[data-checked="true"]', "blockquote", "td", 'pre[data-lang="python"] code'];
    return Promise.all(checks.map((selector) => ui.editor.locator(selector).allTextContents()));
  };
  const expected = [["Import"], ["Bold"], ["italic"], ["code"], ["[Docs](https://example.org)"],
    ["Nested"], ["✓Done"], ["Quote"], ["C", "D"], ["print(42)"]];
  const normalise = (groups) => groups.map((group) => group.map((item) => item.replace(/\u200b/gu, "")));
  assert.deepEqual(normalise(await outline()), expected);
  await ui.reopen(ui.title);
  assert.deepEqual(normalise(await outline()), expected);
});

test("baseline", "live heading, list, task and quote shortcuts", async (ui) => {
  for (const [prefix, selector] of [
    ["# ", "h1"], ["## ", "h2"], ["### ", "h3"], ["- ", "ul li"], ["1. ", "ol li"],
    ["- [ ] ", 'li[data-task="true"]'], ["> ", "blockquote"],
  ]) {
    await ui.clear();
    await ui.type(prefix + "Example");
    assert.deepEqual((await ui.editor.locator(selector).allTextContents()).map(cleanText), ["Example"], prefix);
  }
});

test("baseline", "Ctrl+B/I/U and typed Markdown links", async (ui) => {
  for (const [key, selector] of [["b", "strong, b"], ["i", "em, i"], ["u", "u"]]) {
    await ui.clear();
    await ui.type("Marked");
    await ui.key("Shift+Home");
    await ui.key(`Control+${key}`);
    assert.deepEqual((await ui.editor.locator(selector).allTextContents()).map(cleanText), ["Marked"], key);
  }
  await ui.clear();
  await ui.type("[Docs](https://example.org)");
  assert.equal(await ui.editor.locator('.core-md-link[data-url="https://example.org"]').count(), 1);
});

test("baseline", "list Tab, Shift+Tab and Enter", async (ui) => {
  await ui.type("- Parent");
  await ui.key("Enter");
  await ui.type("Child");
  const item = ui.editor.locator("li").last();
  await ui.key("Tab");
  assert.equal(await item.getAttribute("data-indent"), "1");
  await ui.key("Shift+Tab");
  assert.equal(await item.getAttribute("data-indent"), null);
  await ui.key("Enter");
  await ui.key("Enter");
  await ui.type("Outside");
  assert.deepEqual(await ui.editor.locator("li").allTextContents(), ["Parent", "Child"]);
  assert.deepEqual((await ui.editor.locator("p").allTextContents()).map(cleanText), ["Outside"]);
});

test("baseline", "table Tab advances through cells and adds a row", async (ui) => {
  await ui.slash("Markdown table");
  for (const [index, text] of ["Name", "Qty", "Eggs", "3", "Milk"].entries()) {
    if (index) await ui.key("Tab");
    await ui.type(text);
  }
  const cells = await ui.editor.locator("th, td").allTextContents();
  assert.deepEqual(cells.map((cell) => cell.replace(/\u200b/gu, "")), ["Name", "Qty", "Eggs", "3", "Milk", ""]);
});

test("baseline", "undo restores a deleted image", async (ui) => {
  await ui.image();
  const src = await ui.editor.locator("img").getAttribute("src");
  await ui.caretAfterImage();
  await ui.key("Backspace");
  if (await ui.editor.locator("img").count()) await ui.key("Backspace");
  assert.equal(await ui.editor.locator("img").count(), 0);
  await ui.key("Control+z");
  assert.deepEqual(await ui.editor.locator("img").evaluateAll((images) => images.map((image) => image.src)), [src]);
});

test("baseline", "Polish characters, currency, quotes and em dash survive reopen", async (ui) => {
  const text = "Zażółć gęślą jaźń — „€”";
  await ui.type(text);
  await ui.reopen(ui.title);
  assert.equal((await ui.blocks())[0].text, text);
});

test("baseline", "slash stays literal inside a word (S9)", async (ui) => {
  await ui.type("abc/");
  assert.equal(await ui.menu.count(), 0);
  assert.equal((await ui.blocks())[0].text, "abc/");
});

test("baseline", "quick multiline typing is grouped for undo (N2)", async (ui) => {
  await ui.type("First");
  await ui.key("Enter");
  await ui.type("Second");
  await ui.key("Control+z");
  assert.equal((await ui.blocks()).map((block) => block.text).join(""), "");
});

// CCS/1 RULE: NO-198 cases read the stored note, not only the DOM: the leak saved another note's text into the open one (UNDO-PER-NOTE).
async function storedContent(ui, title) {
  return ui.page.evaluate(async (title) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    return found && (await invoke("get_object", { id: found.id })).content;
  }, title);
}

async function openRow(ui, title) {
  await ui.page.locator(".core-object-row").filter({ has: ui.page.getByText(title, { exact: true }) }).first().click();
  await ui.page.waitForFunction((title) => document.querySelector(".core-title-input")?.value === title, title);
  await ui.frame();
}

test("NO-198", "Ctrl+Z after an image paste in another note leaves this note unchanged", async (ui) => {
  const source = ui.title;
  const target = `${source} target`;
  await ui.newNote(target);
  await ui.type("Target body");
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  await openRow(ui, source);
  await ui.editor.click();
  await ui.type("Source note text");
  await ui.image();
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  await openRow(ui, target);
  const before = await storedContent(ui, target);
  await ui.editor.click();
  await ui.key("Control+z");
  await ui.page.waitForTimeout(1500);
  assert.equal((await ui.blocks()).map((block) => block.text).join("\n"), "Target body");
  assert.equal(await storedContent(ui, target), before);
});

test("NO-198", "Ctrl+Z in a new note never brings back the previous note's list", async (ui) => {
  await ui.type("- Parent");
  await ui.key("Enter");
  await ui.type("Child");
  await ui.key("Tab");
  await ui.key("Shift+Tab");
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  const target = `${ui.title} target`;
  await ui.newNote(target);
  await ui.type("One");
  await ui.key("Enter");
  await ui.type("Two");
  await ui.key("Enter");
  await ui.type("Three");
  await ui.page.waitForTimeout(1000);
  await ui.key("Control+z");
  await ui.key("Control+z");
  await ui.page.waitForTimeout(1500);
  const text = (await ui.blocks()).map((block) => block.text).join("\n");
  assert.ok(!/Parent|Child/u.test(text), `target shows the previous note's text: ${text}`);
  const stored = await storedContent(ui, target);
  assert.ok(!/Parent|Child/u.test(stored ?? ""), `target saved the previous note's text: ${stored}`);
});

const cleanText = (text) => text.replace(/\u200b/gu, "");

function editorDriver(page, sandboxDir) {
  const editor = page.locator(".core-editor-content");
  const menu = page.getByRole("listbox", { name: "Writing commands" });
  const key = (key) => page.keyboard.press(key);
  const type = (text, delay = 0) => page.keyboard.type(text, { delay });
  const insert = (text) => page.keyboard.insertText(text);
  const option = (label) => menu.getByRole("option").filter({ has: page.getByText(label, { exact: true }) });
  const titleField = page.locator(".core-title-input");
  const row = (title) => page.locator(".core-object-row").filter({ has: page.getByText(title, { exact: true }) }).first();
  const frame = () => page.evaluate(() => new Promise(requestAnimationFrame));
  const openSlash = async (label) => {
    await key("Slash");
    await menu.waitFor();
    await type(label);
    await frame();
  };
  return {
    page, editor, menu, key, type, insert, option, openSlash, frame, dbPath: path.join(sandboxDir, "data", "notible.db"),
    async newNote(title) {
      await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
      await page.getByRole("button", { name: "New note" }).first().click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
      await titleField.fill(title);
      await row(title).waitFor();
      await editor.click();
      this.title = title;
    },
    async reopen(title) {
      await row("Editor behaviour anchor").click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Editor behaviour anchor");
      await row(title).click();
      await page.waitForFunction((title) => document.querySelector(".core-title-input")?.value === title, title);
      await frame();
    },
    async clear() {
      await key("Control+a");
      await key("Backspace");
      await frame();
    },
    async slash(label) {
      await openSlash(label);
      await option(label).click();
      await frame();
    },
    // Exercise the real editor paste handler with deterministic clipboard data.
    // The existing markdown-paste scenario separately exercises trusted Ctrl+V.
    async paste(text, ...colours) {
      await editor.evaluate(async (root, { text, colours }) => {
        const dispatch = (data) => root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
        const images = await Promise.all(colours.map(async (colour) => {
          const canvas = document.createElement("canvas");
          canvas.width = colour === "blue" ? 130 : 120;
          canvas.height = 80;
          const context = canvas.getContext("2d");
          context.fillStyle = colour;
          context.fillRect(0, 0, canvas.width, canvas.height);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
          return new File([blob], `${colour}.png`, { type: blob.type });
        }));
        if (!images.length) {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          dispatch(data);
        }
        for (const image of images) {
          const data = new DataTransfer();
          data.items.add(image);
          dispatch(data);
        }
      }, { text, colours });
      await frame();
    },
    async image(colour = "red", count = 1) {
      await this.paste("", colour);
      // CCS/1 RULE: Paste is ready when the image is laid out and the editor has placed its caret after it.
      await page.waitForFunction((index) => {
        const root = document.querySelector(".core-editor-content");
        const image = root?.querySelectorAll("img")[index];
        const selection = getSelection();
        if (!image?.getClientRects().length || !selection?.rangeCount || !selection.isCollapsed || !root.contains(selection.anchorNode)) return false;
        const afterImage = document.createRange();
        afterImage.setStartAfter(image);
        afterImage.collapse(true);
        return selection.getRangeAt(0).compareBoundaryPoints(Range.START_TO_START, afterImage) >= 0;
      }, count - 1);
    },
    async clickImage() {
      const image = editor.locator("img").first();
      // Sandbox media lives outside the desktop asset protocol's scope.
      await image.evaluate((img) => {
        if (!img.naturalWidth) {
          if (!img.hasAttribute("width")) img.width = 120;
          img.style.minHeight = "80px";
        }
      });
      await image.click();
    },
    async imageWidths() {
      const sources = await editor.locator("img").evaluateAll((images) => images.map((image) => image.src));
      return Promise.all(sources.map(async (src) => {
        const filename = path.basename(decodeURIComponent(new URL(src).pathname));
        if (!/^[\da-f-]+\.png$/iu.test(filename)) throw new Error(`Unexpected sandbox image filename ${filename}`);
        const png = await readFile(path.join(sandboxDir, "data", "media", filename));
        return png.readUInt32BE(16);
      }));
    },
    caretAfterImage: () => editor.locator("img").evaluate((image) => {
      const range = document.createRange();
      range.setStartAfter(image);
      range.collapse(true);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }),
    blocks: () => editor.evaluate((root) => Array.from(root.children, (node) => ({
      tag: node.tagName,
      text: node.textContent.replace(/\u200b/gu, "").replace(/\u00a0/gu, " "),
      image: Boolean(node.querySelector("img")),
    }))),
    textIsAfter: (word, selector) => editor.evaluate((root, { word, selector }) => {
      const before = root.querySelector(selector);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.data.includes(word)) {
          const position = before?.compareDocumentPosition(node) ?? 0;
          return Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING) && !before.contains(node);
        }
      }
      return false;
    }, { word, selector }),
  };
}

async function run() {
  const filter = process.argv[2];
  const selected = cases.filter(({ card }) => !filter || card === filter);
  if (!selected.length) throw new Error(`No editor cases for ${filter}`);
  const instance = JSON.parse(sandbox("start", name));
  let browser;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(5000);
    const ui = editorDriver(page, instance.dir);
    await ui.newNote("Editor behaviour anchor");
    const failures = [];
    let knownFailures = 0;
    for (const [index, entry] of selected.entries()) {
      const label = `[${entry.card}] ${entry.label}`;
      await ui.newNote(`Editor case ${index + 1}`);
      try {
        await entry.run(ui);
        if (entry.known) {
          failures.push(label);
          console.error(`XPASS ${label}`);
        } else {
          console.log(`PASS ${label}`);
        }
      } catch (error) {
        if (entry.known && error instanceof assert.AssertionError) {
          knownFailures++;
          console.log(`XFAIL ${label}: ${error.message.split("\n")[0]}`);
        } else {
          failures.push(label);
          console.error(`FAIL ${label}`, error);
          const shot = path.join(os.tmpdir(), `${name}-${index + 1}.png`);
          await page.screenshot({ path: shot }).then(() => console.error(`Screenshot: ${shot}`), () => {});
        }
      }
    }
    console.log(`${selected.length - failures.length - knownFailures} passed, ${knownFailures} known failures, ${failures.length} unexpected in ${name}`);
    assert.deepEqual(failures, []);
  } finally {
    try { await browser?.close(); } finally { sandbox("stop", name, "--pid", String(instance.pid)); }
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
