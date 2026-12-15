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
const { seedJournals, scratchNote } = require("./long-notes-fixture.cjs");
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
  await ui.key("Escape");
});

test("NO-181", "Polish views use per-type fields and share status colours with the timeline", async (ui) => {
  const { page } = ui;
  const ctx = { page, invoke: (command, args) => page.evaluate(([name, params]) =>
    window.__TAURI_INTERNALS__.invoke(name, params), [command, args]) };
  await enablePlugin(ctx, "Planning");
  await enablePlugin(ctx, "Finance");
  const project = await create(ctx, {
    type: "project", title: "Polish views fixture",
    // Its module list, as a project made in the app has: a legacy one would hide the empty Finance (NO-228).
    props: { statusSet: "simple", _modules: ["notible.views:tasks", "notible.planning:timeline", "notible.finance:finance"], _views: [{ id: "polish", name: "Polish views", layout: "table" }] },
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

    await require("../view-picker.cjs").showAs(page, "Lista");
    const review = page.locator(".plugin-view-list-group", { hasText: "Review task fixture" });
    await review.waitFor();
    const groups = await page.locator(".plugin-view-list-group").allTextContents();
    assert.ok(groups.findIndex((text) => text.includes("Review task fixture"))
      < groups.findIndex((text) => text.includes("Done task fixture")));
    const activeStatus = page.locator(".plugin-view-list-row", { hasText: "Active task fixture" }).locator(".plugin-view-status-dot");
    const listColor = await activeStatus.evaluate((element) => getComputedStyle(element).backgroundColor);

    await require("../view-picker.cjs").chooseView(page, "Oś czasu");
    const bar = page.locator(`[data-gantt-item-id="${active.id}"] .pd-gantt-bar`);
    await bar.waitFor();
    assert.equal(await bar.evaluate((element) => getComputedStyle(element).backgroundColor), listColor);

    await require("../view-picker.cjs").chooseView(page, "Finanse");
    const finance = page.getByRole("button", { name: "Import i eksport", exact: true });
    await finance.click();
    assert.equal(await page.locator(".pd-finance-toolbar").getByRole("menuitem").count(), 3);

    await openObject(ctx, "Folder fixture");
    // NO-223: the folder's plain-editor switch lives in its ⋯ menu.
    await page.getByRole("button", { name: require("../../../locales/pl.json").strings.app["Folder actions"], exact: true }).click();
    const plainEditor = page.getByRole("menuitem", { name: "Użyj zwykłego edytora notatek", exact: true });
    await plainEditor.waitFor();
    await page.keyboard.press("Escape");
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

test("NO-285", "Sort lines runs from a slash on a new line in fenced code", async (ui) => {
  await ui.slash("Code block");
  await ui.type("b");
  await ui.key("Enter");
  await ui.type("a");
  await ui.key("Enter");
  await ui.type("/sort");
  await ui.page.locator(".core-slash-menu [role=option]", { hasText: "Sort lines" }).click();
  await ui.frame();
  // The command leaves an empty line, which sorts first.
  assert.equal(cleanText(await ui.editor.locator("pre code").textContent()), "\na\nb");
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
    page.getByRole("button", { name: "Note actions", exact: true }).click().then(() => page.getByRole("menuitem", { name: "Download as Markdown (.md)", exact: true }).click()),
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
  await ui.revealRow(title);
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
    page.getByRole("button", { name: "Note actions", exact: true }).click().then(() => page.getByRole("menuitem", { name: "Download as Markdown (.md)", exact: true }).click()),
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
  await ui.key("Escape");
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
  await ui.revealRow(title);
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
      await ui.prepare(title);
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

test("NO-374", "300 dated rows open without a long frame and stay editable", async (ui) => {
  const { page, title } = ui;
  const row = page.locator(".core-object-row").filter({ has: page.getByText(title, { exact: true }) }).first();
  async function measure(dated) {
    const rows = Array.from({ length: 300 }, (_, i) =>
      `| R-${i + 1} | 2026-11-02 | Anna-Maria Holm-Lindqvist | follow-up re-check x-ray co-op ${i + 1} |`);
    const markdown = ["| A | B | C | D |", "| --- | --- | --- | --- |",
      ...rows.map(line => dated ? line : line.replaceAll("-", " "))].join("\n");
    await openRow(ui, "Editor behaviour anchor");
    await page.evaluate(async ({ title, content }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const { id } = (await invoke("list_objects", {})).find(object => object.title === title);
      await invoke("update_object", { id, content });
    }, { title, content: flatDoc(markdown) });

    // Time the actual sidebar click through the first painted frame with row 300.
    const timing = await row.evaluate(async button => {
      const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
      const start = await frame();
      let previous = start, gap = 0;
      button.click();
      for (;;) {
        const now = await frame();
        gap = Math.max(gap, now - previous);
        previous = now;
        const last = document.querySelector(".core-editor-content tbody tr:last-child td:last-child");
        if (last?.textContent.endsWith(" 300")) break;
        if (now - start > 3000) throw Error("Last table row missing");
      }
      const painted = await frame();
      return { open: painted - start, gap: Math.max(gap, painted - previous) };
    });
    const spans = await ui.editor.locator(".core-table-word").count();
    console.log("300 rows", { spans, ...timing });
    assert.equal(spans, dated ? 2400 : 0);
    assert.ok(timing.open < 150 && timing.gap < 100, JSON.stringify(timing));

    const cell = ui.editor.locator("tbody tr").first().locator("td").last();
    const median = await cell.evaluate(async cell => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      cell.closest("[contenteditable]").focus();
      getSelection().collapse(cell, cell.childNodes.length);
      const samples = [];
      for (let i = 0; i < 25; i++) {
        await frame();
        document.body.getBoundingClientRect();
        const start = performance.now();
        document.execCommand("insertText", false, "z");
        await Promise.resolve();
        samples.push(performance.now() - start);
      }
      return samples.slice(4).sort((a, b) => a - b)[10];
    });
    const typed = markdown.replace(" 1 |\n", " 1" + "z".repeat(25) + " |\n");
    await waitStored(ui, title, typed);
    if (dated) {
      // Split a protected word and type through the unwrap, then undo the
      // complete edit sequence, including the timed inserts.
      await cell.locator(".core-table-word").first().evaluate(span => {
        getSelection().collapse(span.firstChild, 3);
      });
      await ui.type("Q");
      await ui.key("Backspace");
      await ui.type(" X");
      assert.match(await cell.textContent(), /^fol Xlow-up /);
      await ui.key("Enter");
      await waitStored(ui, title, typed.replace("follow-up", "fol X<br>low-up"));
      for (let i = 0; i < 30; i++) await ui.key("Control+z");
      await waitStored(ui, title, markdown);
      assert.equal(await cell.textContent(), "follow-up re-check x-ray co-op 1");
    }
    return median;
  }
  const plain = await measure(false);
  const dated = await measure(true);
  console.log("300 rows, median ms per key", { plain, dated });
  assert.ok(dated <= plain * 1.3 + 1, "Dated table typing slowed down");
});

test("NO-374", "wrapping keeps formatted table text in stored Markdown", async (ui) => {
  const markdown = [
    "| Name | Route |",
    "| --- | --- |",
    "| **Anna-Maria**<br>Holm-Lindqvist | north-east |",
  ].join("\n");
  await ui.paste(markdown);
  await ui.editor.locator("strong .core-table-word").waitFor();
  await waitStored(ui, ui.title, markdown);
  await ui.reopen(ui.title);
  assert.equal(await ui.editor.locator("td strong").textContent(), "Anna-Maria");
  assert.equal(await ui.editor.locator("td br").count(), 1);
});

test("NO-345", "short table columns keep whole words beside prose", async (ui) => {
  const prose = "This sentence has several ordinary words. ".repeat(7).trim();
  await ui.slash("Markdown table");
  await ui.type("Version");
  await ui.key("Tab");
  await ui.type(prose);
  const { CORE_PRINT_DEFAULTS, printableDocument } = await import("../../../src/core/app/corePrint.ts");
  async function check(columns, width = 640) {
    const table = ui.editor.locator("table");
    const html = printableDocument("Widths", await table.evaluate(el => el.outerHTML), CORE_PRINT_DEFAULTS);
    await table.evaluate(async (el, { html, columns, targetWidth }) => {
      function measure(node) {
        node.style.width = targetWidth + "px";
        for (const row of node.rows) {
          for (const cell of [...row.cells].slice(0, columns)) {
            const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              const text = walker.currentNode;
              for (const match of text.data.matchAll(/\S+/gu)) {
                const range = node.ownerDocument.createRange();
                range.setStart(text, match.index);
                range.setEnd(text, match.index + match[0].length);
                if (range.getClientRects().length > 1) throw Error("Split word " + match[0]);
              }
            }
          }
        }
        if (node.offsetWidth > targetWidth + 2 || node.scrollWidth > targetWidth + 2) {
          throw Error("Table overflow " + node.scrollWidth + " at " + targetWidth);
        }
      }
      const frame = document.createElement("iframe");
      frame.style.position = "absolute";
      frame.style.visibility = "hidden";
      frame.srcdoc = html;
      const loaded = new Promise(resolve => { frame.onload = () => resolve(); });
      document.body.append(frame);
      const width = el.style.width;
      try {
        measure(el);
        await loaded;
        measure(frame.contentDocument.querySelector("table"));
      } finally {
        el.style.width = width;
        frame.remove();
      }
    }, { html, columns, targetWidth: width });
  }
  await check(1);
  await ui.clear();
  await ui.paste(["| Version | Date | Author | Comment |", "| --- | --- | --- | --- |",
    `| V1.0-rc | 2026-11-02 | Mira Holm-Lindqvist | ${"x".repeat(150)} |`,
    ...Array(19).fill(`| V1.0 | 06.05.25 | Alexandria Example | ${prose} |`)].join("\n"));
  assert.equal(await ui.editor.locator("tr").count(), 21);
  await check(3);
  await ui.clear();
  const values = ["2026-11-02 to 2026-12-01", "Holm-Lindqvist Anna-Maria", "ref-2026-11-02-abcdefg",
    "Jean-Baptiste Saint-Ex", "north-east sub-station", "x-ray re-check pre-op"];
  await ui.paste(["| A | B | C | D | E | F |", "| --- | --- | --- | --- | --- | --- |",
    "| " + values.join(" | ") + " |", "| | | | Jean-Baptiste Saint-Exupéry | | |"].join("\n"));
  assert.deepEqual(await ui.editor.locator("tbody tr").first().locator("td").allTextContents(), values);
  await check(6, 715);
  const last = ui.editor.locator("tbody tr").first().locator("td").last();
  await last.evaluate(cell => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await ui.type(" new-word more");
  assert.equal(await last.textContent(), values[5] + " new-word more");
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

test("NO-373", "a linked journal keeps its image, sections and wide table on reopen", async (ui) => {
  const title = "Tide table";
  await openRow(ui, title);
  await ui.editor.focus();
  await ui.key("Control+Home");
  await ui.image("blue");
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  await ui.reopen(title);
  assert.equal(await ui.editor.locator("img").count(), 1);
  assert.equal(await ui.editor.locator("h2").count(), 10);
  assert.equal(await ui.editor.locator("pre").count(), 10);
  assert.equal(await ui.editor.locator(".core-md-wikilink").count(), 10);
  assert.equal(await ui.editor.locator("tbody tr").count(), 48);
  assert.match(await ui.editor.locator("tbody tr").last().innerText(), /violet-lantern-western-passage-47/);
});

test("NO-368", "Alt-click edits the note link inside its brackets", async (ui) => {
  const source = "Typed links";
  await ui.prepare(source);
  const line = "See [[Tide table]] then more text after it.";
  await ui.type(line);
  await waitStored(ui, source, line);
  const link = ui.editor.locator(".core-md-wikilink");
  await link.click({ modifiers: ["Alt"] });
  await ui.editor.locator(".core-md-wikilink.is-editing").waitFor();
  await ui.type("Z");
  await waitStored(ui, source, "See [[Tide tableZ]] then more text after it.");
});

test("NO-346", "plain clicks follow MCP and picker links and show backlinks", async (ui) => {
  const targets = ["Juniper Orchard", "Maple Orchard"];
  const source = "Orchard directory";
  await ui.prepare(source);
  await ui.type("Index");
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  const id = await ui.page.evaluate(async title =>
    (await window.__TAURI_INTERNALS__.invoke("list_objects", {})).find(o => o.title === title).id, source);
  await withMcp(ui.dbPath, async call => {
    const before = await call("get_note", { id });
    const proposal = await call("append_to_note", {
      id, expectedUpdatedAt: before.updated_at, markdown: targets.map(title => `- [[${title}]]`).join("\n"),
    });
    await call("apply_object_update", { proposalId: proposal.proposalId });
  });
  const follow = async (selector, title) => {
    await ui.editor.locator(selector).filter({ hasText: title }).click({ timeout: 10000 });
    await ui.page.waitForFunction(title => document.querySelector(".core-title-input")?.value === title, title);
    const toggle = ui.page.locator(".core-backlinks-toggle");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    await ui.page.locator(".core-backlink-row").filter({ hasText: ui.title }).waitFor();
  };
  for (const title of targets) {
    await follow("li .core-md-wikilink", title);
    await ui.reopen(source);
  }
  // Keep the MCP source so a stale backlink cannot satisfy the picker check.
  await ui.newNote("Picked orchard");
  await ui.type("[[Juniper");
  await ui.page.getByRole("listbox", { name: "Link a note" }).getByText(targets[0], { exact: true }).click();
  await ui.page.locator(".core-dirty.is-saved").waitFor();
  await follow(".core-md-wikilink", targets[0]);
});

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

// CCS/1 RULE: NO-243 cases write the open note from outside the editor and read the stored note back: undo must never erase that write (UNDO-REBASE, UNDO-NATIVE).
const flatDoc = (text) => JSON.stringify({ type: "doc", content: text.split("\n").map((line) => line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" }) });
const flatText = (raw) => JSON.parse(raw).content.map((node) => (node.content ?? []).map((child) => child.text ?? "").join("")).join("\n").replace(/\n+$/u, "");

async function storedText(ui, title) {
  const raw = await storedContent(ui, title);
  return raw ? flatText(raw) : raw;
}

async function waitStored(ui, title, expected) {
  const deadline = Date.now() + 8000;
  let last;
  while (Date.now() < deadline) {
    last = await storedText(ui, title);
    if (last === expected) return;
    await ui.page.waitForTimeout(200);
  }
  assert.equal(last, expected, `stored ${JSON.stringify(last)}, expected ${JSON.stringify(expected)}`);
}

/** Types `first`, lets it land as its own undo step, types `second` and waits for the save. */
async function typeTwoSteps(ui, first, second) {
  await ui.type(first);
  await ui.page.waitForTimeout(1000);
  await ui.type(second);
  await waitStored(ui, ui.title, first + second);
}

/** Writes the open note outside the editor, the way sync or a plugin does, and waits until the editor shows it. */
async function outsideWrite(ui, text, writer, shown) {
  await ui.page.evaluate(async ({ title, content, writer }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const current = await invoke("get_object", { id: found.id });
    await invoke("update_object", { id: found.id, content, expectedUpdatedAt: current.updated_at, ...(writer ? { writer } : {}) });
    window.dispatchEvent(new Event("notible:workspace-changed"));
  }, { title: ui.title, content: flatDoc(text), writer });
  await ui.page.waitForFunction((shown) => document.querySelector(".core-editor-content")?.textContent.includes(shown), shown);
  await ui.frame();
}

test("NO-243", "Ctrl+Z after a sync write undoes only my typing and keeps the synced text", async (ui) => {
  await typeTwoSteps(ui, "Start", " typed");
  await outsideWrite(ui, "Start typed\n\nFrom sync", "sync", "From sync");
  await ui.editor.click();
  await ui.key("Control+z");
  await waitStored(ui, ui.title, "Start\n\nFrom sync");
});

test("NO-243", "Ctrl+Z after a plugin write without a writer keeps that write", async (ui) => {
  await typeTwoSteps(ui, "Start", " typed");
  await outsideWrite(ui, "Plugin line\n\nStart typed", undefined, "Plugin line");
  await ui.editor.click();
  await ui.key("Control+z");
  await waitStored(ui, ui.title, "Plugin line\n\nStart");
});

test("NO-243", "Ctrl+Z after an AI (MCP) apply keeps the AI's text", async (ui) => {
  await typeTwoSteps(ui, "Start", " typed");
  const id = await ui.page.evaluate(async (title) => (await window.__TAURI_INTERNALS__.invoke("list_objects", {})).find((object) => object.title === title).id, ui.title);
  await withMcp(ui.dbPath, async (call) => {
    const found = { id };
    const before = await call("get_note", { id: found.id });
    const proposal = await call("propose_object_update", { id: found.id, title: ui.title, content: `${before.text}\n\nAdded by AI`, expectedUpdatedAt: before.updated_at });
    await call("apply_object_update", { proposalId: proposal.proposalId });
  });
  await ui.page.waitForFunction(() => document.querySelector(".core-editor-content")?.textContent.includes("Added by AI"), undefined, { timeout: 8000 });
  await ui.frame();
  await ui.editor.click();
  await ui.key("Control+z");
  await waitStored(ui, ui.title, "Start\n\nAdded by AI");
});

test("NO-243", "An outside edit of my own last words stops Ctrl+Z instead of undoing it", async (ui) => {
  await typeTwoSteps(ui, "Start", " typed");
  await outsideWrite(ui, "Start TYPED by sync", "sync", "TYPED by sync");
  await ui.editor.click();
  await ui.key("Control+z");
  await ui.page.waitForTimeout(1500);
  assert.equal(await storedText(ui, ui.title), "Start TYPED by sync");
  assert.equal((await ui.blocks()).map((block) => block.text).join("\n"), "Start TYPED by sync");
});

test("NO-243", "Undo from the Edit or context menu (historyUndo) uses the same history and keeps the synced text", async (ui) => {
  await typeTwoSteps(ui, "Start", " typed");
  await outsideWrite(ui, "Start typed\n\nFrom sync", "sync", "From sync");
  await ui.editor.click();
  const history = (inputType) => ui.editor.evaluate((root, inputType) => {
    const event = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
    root.dispatchEvent(event);
    return event.defaultPrevented;
  }, inputType);
  assert.equal(await history("historyUndo"), true, "historyUndo reached the browser's own undo");
  await waitStored(ui, ui.title, "Start\n\nFrom sync");
  assert.equal(await history("historyRedo"), true, "historyRedo reached the browser's own redo");
  await waitStored(ui, ui.title, "Start typed\n\nFrom sync");
});

// CCS/1 RULE: NO-244 cases are the NO-231 audit's open risks. Each is known: true until the card named in it lands; that card removes the flag (EDITOR-SUITE).
async function storedObject(ui, title) {
  return ui.page.evaluate(async (title) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    return found && invoke("get_object", { id: found.id });
  }, title);
}

// CCS/1 RULE: NO-242 cases (OVERWRITE-NOTICE, KEEP-REPLACED): typing wins over a simultaneous outside write; the stored note is mine, theirs is a Version history row, and a message that stays until closed opens that row.
async function historyTexts(ui, title) {
  return ui.page.evaluate(async (title) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const rows = await invoke("list_history", { objectId: found.id, limit: 100 });
    return Promise.all(rows.map(async (row) => ({ ...row, patch: (await invoke("get_history_entry", { objectId: found.id, id: row.id })).patch })));
  }, title);
}

async function assertOtherVersionOffered(ui, title, theirs) {
  const history = await historyTexts(ui, title);
  const kept = history.find((row) => flatText(JSON.parse(row.patch).content) === theirs);
  assert.ok(kept, `the other version ${JSON.stringify(theirs)} is not in Version history`);
  const notice = ui.page.locator("[data-notice=overwrite]");
  const button = notice.getByRole("button", { name: "Show the other version" });
  await button.waitFor({ timeout: 4000 });
  assert.match(await notice.textContent(), /was also changed elsewhere\. Your text was kept\./u);
  // It stays: past the 8 s an ordinary message lasts, and past further autosaves.
  await ui.page.waitForTimeout(9000);
  assert.ok(await button.isVisible(), "the message closed by itself");
  return { button, kept };
}

async function assertButtonOpensVersion(ui, button, theirs) {
  await button.click();
  const panel = ui.page.locator(".core-history-panel");
  await panel.waitFor();
  await panel.locator(".core-history-list .is-selected").waitFor();
  await ui.page.waitForFunction((theirs) => document.querySelector(".core-history-rendered")?.textContent.includes(theirs), theirs.split("\n").pop());
  assert.equal(await ui.page.locator("[data-notice=overwrite]").count(), 0, "the message stayed after opening the version");
  await panel.getByRole("button", { name: "Close" }).click();
}

test("NO-242", "R2: typing while a sync write lands keeps my text, keeps theirs in Version history and offers it until closed", async (ui) => {
  await ui.type("Base");
  await waitStored(ui, ui.title, "Base");
  await ui.page.waitForTimeout(800);
  await ui.type(" mine");
  // Within the 700 ms autosave delay: the editor is dirty, so the reload is skipped.
  await ui.page.evaluate(async ({ title, content }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const current = await invoke("get_object", { id: found.id });
    await invoke("update_object", { id: found.id, content, expectedUpdatedAt: current.updated_at, writer: "sync" });
    window.dispatchEvent(new Event("notible:workspace-changed"));
  }, { title: ui.title, content: flatDoc("Base\n\nTheirs") });
  await waitStored(ui, ui.title, "Base mine");
  const { button } = await assertOtherVersionOffered(ui, ui.title, "Base\n\nTheirs");
  await assertButtonOpensVersion(ui, button, "Base\n\nTheirs");
});

test("NO-242", "R2: typing while an AI (MCP) apply lands keeps my text and offers the AI's version, marked AI", async (ui) => {
  await ui.type("Base");
  await waitStored(ui, ui.title, "Base");
  await ui.page.waitForTimeout(800);
  const id = await ui.page.evaluate(async (title) => (await window.__TAURI_INTERNALS__.invoke("list_objects", {})).find((object) => object.title === title).id, ui.title);
  await withMcp(ui.dbPath, async (call) => {
    const before = await call("get_note", { id });
    const proposal = await call("propose_object_update", { id, title: ui.title, content: `${before.text}\n\nFrom AI`, expectedUpdatedAt: before.updated_at });
    await ui.type(" mine");
    await call("apply_object_update", { proposalId: proposal.proposalId });
  });
  await waitStored(ui, ui.title, "Base mine");
  const { button, kept } = await assertOtherVersionOffered(ui, ui.title, "Base\n\nFrom AI");
  assert.equal(kept.writer, "mcp");
  await assertButtonOpensVersion(ui, button, "Base\n\nFrom AI");
});

test("NO-242", "R2: leaving the note right after typing over a sync write still keeps and offers theirs", async (ui) => {
  const source = ui.title;
  await ui.type("Base");
  await waitStored(ui, source, "Base");
  await ui.page.waitForTimeout(800);
  await ui.type(" mine");
  await ui.page.evaluate(async ({ title, content }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const current = await invoke("get_object", { id: found.id });
    await invoke("update_object", { id: found.id, content, expectedUpdatedAt: current.updated_at });
  }, { title: source, content: flatDoc("Base\n\nPlugin line") });
  await openRow(ui, "Editor behaviour anchor");
  await waitStored(ui, source, "Base mine");
  const { button } = await assertOtherVersionOffered(ui, source, "Base\n\nPlugin line");
  assert.match(await ui.page.locator("[data-notice=overwrite]").textContent(), new RegExp(`“${source}”`, "u"));
  await assertButtonOpensVersion(ui, button, "Base\n\nPlugin line");
  assert.equal(await ui.page.locator(".core-title-input").inputValue(), source);
});

test("NO-242", "A write that skipped history is kept as a version before the editor replaces it", async (ui) => {
  await ui.type("Base");
  await waitStored(ui, ui.title, "Base");
  await ui.page.waitForTimeout(800);
  await ui.type(" mine");
  // A raw database write, as an old plugin store or an external tool would make: no history row.
  const id = await ui.page.evaluate(async (title) => (await window.__TAURI_INTERNALS__.invoke("list_objects", {})).find((object) => object.title === title).id, ui.title);
  execFileSync(process.execPath, ["-e", `
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]);
    db.prepare("UPDATE objects SET content = ?, updated_at = updated_at + 1 WHERE id = ?").run(process.argv[3], process.argv[2]);
  `, ui.dbPath, id, flatDoc("Base\n\nRaw line")], { stdio: "pipe" });
  await waitStored(ui, ui.title, "Base mine");
  await assertOtherVersionOffered(ui, ui.title, "Base\n\nRaw line");
});

test("NO-255", "A note over the 2 MiB history cap: typing over a sync write still keeps theirs and offers it", async (ui) => {
  await ui.type("Base");
  await waitStored(ui, ui.title, "Base");
  // Over the cap through a hidden prop, so the editor's text stays small.
  await ui.page.evaluate(async (title) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const current = await invoke("get_object", { id: found.id });
    const props = { ...JSON.parse(current.props || "{}"), _padNo255: "x".repeat(2 * 1024 * 1024 + 16) };
    await invoke("update_object", { id: found.id, props: JSON.stringify(props), expectedUpdatedAt: current.updated_at });
    window.dispatchEvent(new Event("notible:workspace-changed"));
  }, ui.title);
  await ui.page.waitForTimeout(1200);
  await ui.type(" mine");
  await ui.page.evaluate(async ({ title, content }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const found = (await invoke("list_objects", {})).find((object) => object.title === title);
    const current = await invoke("get_object", { id: found.id });
    await invoke("update_object", { id: found.id, content, expectedUpdatedAt: current.updated_at, writer: "sync" });
    window.dispatchEvent(new Event("notible:workspace-changed"));
  }, { title: ui.title, content: flatDoc("Base\n\nTheirs big") });
  await waitStored(ui, ui.title, "Base mine");
  const { button, kept } = await assertOtherVersionOffered(ui, ui.title, "Base\n\nTheirs big");
  assert.ok(kept.patch.length > 2 * 1024 * 1024, "the kept version is the full one, over the cap");
  await assertButtonOpensVersion(ui, button, "Base\n\nTheirs big");
});

// NO-231 audit's rich note (probe231.cjs): every construct, ending on a lone fence.
const AUDIT_RICH_NOTE = [
  "# H1", "###### H6", "", "Para with **bold**, *it*, ***both***, ==mark==, ~~gone~~, `code_x`, \\*literal\\*.",
  "Link [docs](https://ex.org/a_b_c) and https://ex.org/x_y_z and C:\\Users\\me\\file_name.txt", "",
  "- one", "\t- nested", "\t\t- deeper", "3. three", "4. four", "- [ ] open", "- [x] done", "",
  "> quote line one", "> quote line two", "", "```ts", "const a = 1;", "", "const b = 2;", "```", "",
  "| A | B |", "| --- | --- |", "| x \\| y | `z` |", "", "Footnote here[^1]", "", "[^1]: The note.", "",
  "[[Other note|Alias]]", "", "---", "", "", "Two blanks above", "Trailing spaces  ", "<br> raw html", "```", "lone fence above",
].join("\n");

test("NO-247", "R5: typing a letter at the end and deleting it leaves the stored note byte for byte", async (ui) => {
  await ui.type("x");
  await waitStored(ui, ui.title, "x");
  await outsideWrite(ui, AUDIT_RICH_NOTE, undefined, "lone fence above");
  const before = await storedObject(ui, ui.title);
  await ui.editor.click();
  await ui.key("Control+End");
  await ui.type("Q");
  await ui.page.waitForTimeout(300);
  await ui.key("Backspace");
  await ui.page.waitForTimeout(2500);
  const after = await storedObject(ui, ui.title);
  assert.equal(after.content, before.content, "the round trip changed the stored note");
});

test("NO-247", "R5: a net-zero edit (Enter, Backspace) does not save", async (ui) => {
  await ui.type("x");
  await waitStored(ui, ui.title, "x");
  await outsideWrite(ui, "Alpha\n\nBeta", undefined, "Beta");
  const before = await storedObject(ui, ui.title);
  await ui.editor.click();
  await ui.key("Control+End");
  await ui.key("Enter");
  await ui.key("Backspace");
  await ui.page.waitForTimeout(2500);
  const after = await storedObject(ui, ui.title);
  assert.equal(after.updated_at, before.updated_at, "a net-zero edit saved the note");
  assert.equal(after.content, before.content);
});

// CCS/1 RULE: Typing cost must not grow with the note (NO-247, TYPING-BUDGET). Per key: the
// editor's and React's work for one insertText, measured after the previous frame's layout
// is done (that layout is reported, not budgeted: it is the browser's, and machine-bound).
const LONG_NOTE = Array.from({ length: 3000 }, (_, i) => i % 10 === 0 ? `## Section ${i}` : `Paragraph ${i} with **bold** and a [link](https://ex.org/${i}).`).join("\n");
const TYPING_BUDGET_MS = 5;

test("NO-247", "R3: typing in a 3,000-line note stays under the per-key budget", async (ui) => {
  await ui.type("x");
  await waitStored(ui, ui.title, "x");
  await outsideWrite(ui, LONG_NOTE, undefined, "Paragraph 2999");
  await ui.editor.click();
  await ui.key("Control+End");
  const warmup = 10;
  const samples = 61; // Odd count for an unambiguous median.
  const times = await ui.editor.evaluate(async (_, count) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    const result = { handler: [], laidOut: [] };
    for (let i = 0; i < count; i += 1) {
      await frame();
      document.body.getBoundingClientRect();
      const start = performance.now();
      document.execCommand("insertText", false, "z");
      // React commits discrete input in a microtask queued during the event.
      await Promise.resolve();
      result.handler.push(performance.now() - start);
      await frame();
      document.body.getBoundingClientRect();
      result.laidOut.push(performance.now() - start);
    }
    return result;
  }, warmup + samples);
  const median = (values) => values.slice(warmup).sort((a, b) => a - b)[Math.floor(samples / 2)];
  console.log(`  long note: median ${median(times.handler).toFixed(2)} ms per key in handlers, ${median(times.laidOut).toFixed(2)} ms until laid out`);
  assert.ok(median(times.handler) < TYPING_BUDGET_MS, `median ${median(times.handler).toFixed(2)} ms per key, budget ${TYPING_BUDGET_MS} ms`);
  await waitStored(ui, ui.title, `${LONG_NOTE}${"z".repeat(warmup + samples)}`);
});

// Paste corpus: real-shaped clipboard HTML from other apps, through the editor's own paste handler.
async function pasteHtml(ui, html, text) {
  await ui.editor.evaluate((root, { html, text }) => {
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", text);
    root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, { html, text });
  await ui.frame();
}

async function pastedText(ui, html, text, expected) {
  await pasteHtml(ui, html, text);
  await waitStored(ui, ui.title, expected);
}

const WORD_LIST_HTML = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><body><!--StartFragment--><p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>\u00b7<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>First bullet</p><p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;text-indent:-18.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;</span></span></span><![endif]>Nested bullet</p><p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>\u00b7<span>&nbsp;</span></span></span><![endif]>Second bullet</p><!--EndFragment--></body></html>`;
const WORD_HEADING_HTML = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><!--StartFragment--><h1><span lang=EN-GB>Word heading<o:p></o:p></span></h1><p class=MsoNormal>Body <b>bold</b> text.<o:p></o:p></p><!--EndFragment--></body></html>`;

test("NO-246", "paste from Word: mso-list bullets become a nested list", async (ui) => {
  await pastedText(ui, WORD_LIST_HTML, "\u00b7   First bullet\no  Nested bullet\n\u00b7   Second bullet", "- First bullet\n\t- Nested bullet\n- Second bullet");
});

test("NO-246", "paste from Word: a Heading 1 stays a heading", async (ui) => {
  await pastedText(ui, WORD_HEADING_HTML, "Word heading\nBody bold text.", "# Word heading\nBody **bold** text.");
});

test("NO-246", "paste from a web page: a nested list keeps its nesting", async (ui) => {
  await pastedText(ui, `<ul><li>a</li><li>b<ul><li>b1</li><li>b2</li></ul></li><li>c</li></ul>`, "a\nb\nb1\nb2\nc", "- a\n- b\n\t- b1\n\t- b2\n- c");
});

test("NO-246", "paste from a web page: a remote image keeps its address and alt text", async (ui) => {
  await pastedText(ui, `<p>Before</p><img src="https://example.org/picture.png" alt="A picture"><p>After</p>`, "Before\nAfter", "Before\n![A picture](https://example.org/picture.png)\nAfter");
});

// CCS/1 RULE: NO-253 REMOTE-IMAGE-CARD cases: a web picture is a card, never a broken image, and nothing reaches the site until "Download into note".
// picture.notible-test.invalid is answered inside the sandbox build (sandbox::test_remote_image): /ok.png is a 1x1 PNG, anything else a 404.
test("NO-253", "a pasted web picture shows as a card, fetches nothing, and downloads into the note only when clicked", async (ui) => {
  const requests = [];
  const onRequest = (request) => { if (request.url().includes("notible-test.invalid")) requests.push(request.url()); };
  ui.page.on("request", onRequest);
  try {
    const ok = "![A picture](https://picture.notible-test.invalid/ok.png)";
    const gone = "![Gone](https://picture.notible-test.invalid/missing.png)";
    await pastedText(ui, `<p>Before</p><img src="https://picture.notible-test.invalid/ok.png" alt="A picture"><p>Middle</p><img src="https://picture.notible-test.invalid/missing.png" alt="Gone"><p>After</p>`, "Before\nMiddle\nAfter", `Before\n${ok}\nMiddle\n${gone}\nAfter`);
    const shown = await ui.editor.evaluate((root) => ({
      remote: Array.from(root.querySelectorAll("img.core-md-remote-image")).map((img) => ({ src: img.getAttribute("src"), shown: img.getBoundingClientRect().width > 0 })),
      otherImages: root.querySelectorAll("img:not(.core-md-remote-image)").length,
      cards: Array.from(root.querySelectorAll(".core-md-remote-card")).map((card) => ({ text: card.innerText, visible: card.getBoundingClientRect().height > 0 })),
    }));
    assert.deepEqual(shown.remote, [{ src: null, shown: false }, { src: null, shown: false }], "a web picture's <img> has no src and is not drawn");
    assert.equal(shown.otherImages, 0);
    assert.equal(shown.cards.length, 2);
    assert.ok(shown.cards.every((card) => card.visible), "the cards are visible");
    assert.match(shown.cards[0].text, /A picture[\s\S]*picture\.notible-test\.invalid[\s\S]*Download into note/u);
    // The card is chrome: typing next to it saves the same Markdown.
    await ui.editor.click();
    await ui.key("Control+End");
    await ui.type("!");
    const typed = `Before\n${ok}\nMiddle\n${gone}\nAfter!`;
    await waitStored(ui, ui.title, typed);
    // The real command refuses an address it must not fetch.
    const refused = await ui.page.evaluate(() => window.__TAURI_INTERNALS__.invoke("download_note_image", { url: "https://127.0.0.1/x.png" }).then(() => "fetched", (error) => String(error)));
    assert.match(refused, /not an IP address/u);
    // A failed download says so, re-arms the button and leaves the note as it was.
    const goneButton = ui.editor.locator(".core-md-remote-card", { hasText: "Gone" }).locator(".core-md-remote-download");
    await goneButton.click();
    await ui.page.locator(".core-notice", { hasText: "Could not download the picture" }).waitFor({ timeout: 4000 });
    await ui.page.waitForFunction(() => Array.from(document.querySelectorAll(".core-md-remote-download")).every((button) => !button.disabled));
    assert.equal(await storedText(ui, ui.title), typed, "a failed download leaves the note as it was");
    // A download: the note now points at a media/ copy, shown as a picture.
    await ui.editor.locator(".core-md-remote-card", { hasText: "A picture" }).locator(".core-md-remote-download").click();
    await ui.page.waitForFunction(() => document.querySelectorAll(".core-editor-content .core-md-remote-card").length === 1, undefined, { timeout: 8000 });
    // The save follows the 700 ms autosave delay.
    let stored = "";
    for (const deadline = Date.now() + 8000; Date.now() < deadline && !stored.includes("](media/"); await ui.page.waitForTimeout(200)) stored = await storedText(ui, ui.title);
    assert.match(stored, /^Before\n!\[A picture\]\(media\/[0-9a-f-]{36}\.png\)\nMiddle\n!\[Gone\]\(https:\/\/picture\.notible-test\.invalid\/missing\.png\)\nAfter!$/u, stored);
    // Sandbox media is outside the asset protocol scope, so check the reference and the file rather than the pixels.
    const file = /media\/([0-9a-f-]{36}\.png)/u.exec(stored)[1];
    const src = await ui.editor.locator("img.core-md-image:not(.core-md-remote-image)").getAttribute("src");
    assert.ok(decodeURIComponent(src).endsWith(`media/${file}`), src);
    const saved = await readFile(path.join(path.dirname(ui.dbPath), "media", file));
    assert.equal(saved.subarray(1, 4).toString(), "PNG", "the downloaded picture is saved in media/");
    // One undo step takes the download back to the web address.
    await ui.editor.click();
    await ui.key("Control+z");
    await waitStored(ui, ui.title, typed);
    assert.deepEqual(requests, [], "the webview never requested the picture");
  } finally {
    ui.page.off("request", onRequest);
  }
});

test("NO-246", "paste from Google Docs: heading, list and bold survive", async (ui) => {
  const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c"><h2 dir="ltr" style="line-height:1.38;margin-top:18pt"><span style="font-size:16pt;font-weight:400">Docs heading</span></h2><ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:disc;"><p dir="ltr" role="presentation"><span style="font-weight:400">Docs item</span></p></li></ul><p dir="ltr"><span style="font-weight:700">Bold</span><span style="font-weight:400"> words</span></p></b>`;
  await pastedText(ui, html, "Docs heading\nDocs item\nBold words", "## Docs heading\n- Docs item\n**Bold** words");
});

test("NO-246", "paste from VS Code: code stays a fenced block with its indentation", async (ui) => {
  const html = `<meta charset='utf-8'><div style="color: #cccccc;background-color: #1f1f1f;font-family: Consolas, 'Courier New', monospace;font-weight: normal;font-size: 14px;line-height: 19px;white-space: pre;"><div><span style="color: #569cd6;">function</span><span style="color: #cccccc;"> </span><span style="color: #dcdcaa;">f</span><span style="color: #cccccc;">() {</span></div><div><span style="color: #cccccc;">  </span><span style="color: #c586c0;">return</span><span style="color: #cccccc;"> </span><span style="color: #b5cea8;">1</span><span style="color: #cccccc;">;</span></div><div><span style="color: #cccccc;">}</span></div></div>`;
  await pasteHtml(ui, html, "function f() {\n  return 1;\n}");
  await ui.page.locator(".core-dirty.is-saved").waitFor({ timeout: 8000 });
  const text = await storedText(ui, ui.title);
  assert.match(text, /^```[a-z]*\nfunction f\(\) \{\n {2}return 1;\n\}\n```$/u);
});

test("NO-246", "paste from Excel: cells become a table", async (ui) => {
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><!--StartFragment--><table border=0 cellpadding=0 cellspacing=0><tr height=20><td height=20 class=xl65>Name</td><td class=xl65>Count</td></tr><tr height=20><td height=20>Apples</td><td align=right>3</td></tr><!--EndFragment--></table></body></html>`;
  await pastedText(ui, html, "Name\tCount\r\nApples\t3\r\n", "| Name | Count |\n| --- | --- |\n| Apples | 3 |");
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
  // NO-306: Auto-expand folds the previous note's path, so a note created inside
  // another one may be folded away. Unfold its ancestors by hand, as a user would.
  const revealRow = async (title) => {
    if (await row(title).isVisible().catch(() => false)) return;
    const ancestors = await page.evaluate(async (title) => {
      const all = await window.__TAURI_INTERNALS__.invoke("list_objects", {});
      const titles = [];
      let current = all.find((object) => object.title === title && !object.trashed_at);
      while (current?.parent_id) {
        current = all.find((object) => object.id === current.parent_id);
        if (current) titles.unshift(current.title);
      }
      return titles;
    }, title);
    for (const ancestor of ancestors) {
      const treeRow = page.locator(".core-object-tree-row").filter({ has: row(ancestor) }).first();
      if (await treeRow.locator(".core-tree-toggle .is-expanded").count() === 0) await treeRow.locator(".core-tree-toggle").click();
    }
    await row(title).waitFor();
  };
  const openSlash = async (label) => {
    await key("Slash");
    await menu.waitFor();
    await type(label);
    await frame();
  };
  return {
    page, editor, menu, key, type, insert, option, openSlash, frame, revealRow, dbPath: path.join(sandboxDir, "data", "notible.db"),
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
      await revealRow(title);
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
  // Measure typing before the shared note accumulates undo and sync history.
  selected.sort((a, b) => Number(b.card === "NO-247") - Number(a.card === "NO-247"));
  if (!selected.length) throw new Error(`No editor cases for ${filter}`);
  const instance = JSON.parse(sandbox("start", name, ...(filter === "NO-374" ? ["--size", "1024x700"] : [])));
  let browser;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(5000);
    const ui = editorDriver(page, instance.dir);
    const anchor = "Editor behaviour anchor";
    await seedJournals(page, [anchor, "Tide table", "Juniper Orchard", "Maple Orchard"]);
    const prepare = scratchNote(page, anchor);
    ui.prepare = async title => {
      // A search result can leave the sidebar filtered after opening it.
      const search = page.locator(".core-search input");
      if (await search.isVisible() && await search.inputValue()) {
        await search.fill("");
        await search.press("Escape");
      }
      await prepare(title);
      ui.title = title;
    };
    const failures = [];
    let knownFailures = 0;
    for (const [index, entry] of selected.entries()) {
      const label = `[${entry.card}] ${entry.label}`;
      await ui.prepare(`Editor case ${index + 1}`);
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
