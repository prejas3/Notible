const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const name = `codex-markdown-paste-${process.pid}`;
const sandbox = (...args) => execFileSync(process.execPath, [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const markdown = [
  "# import guide", "## class setup", "- Parent", "  - Nested", "- [x] Done",
  "| Key | Value |", "| --- | --- |", "| A | B |", "",
  "```js", "const n = 1;", "  - keep code indentation", "```", "> Quote",
  "[Link](https://example.com)",
].join("\n");
const editorHtml = (text) => '<div style="font-family: Consolas; white-space: pre">' +
  text.split("\n").map((line) => '<div><b style="color: blue">' +
    line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</b></div>").join("") + "</div>";

async function run() {
  const instance = JSON.parse(sandbox("start", name));
  let browser;
  let page;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    const context = browser.contexts()[0];
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    page = context.pages()[0];
    const editor = page.locator("[contenteditable=true]").first();

    async function newNote(title) {
      await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
      await page.getByRole("button", { name: "New note" }).first().click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
      await page.locator(".core-title-input").fill(title);
      await page.locator(".core-object-row", { hasText: title }).first().waitFor();
      await editor.click();
    }

    async function paste(text, html) {
      await page.evaluate(async ({ text, html }) => {
        window.pasteEvent = null;
        window.addEventListener("paste", (event) => {
          window.pasteEvent = { trusted: event.isTrusted, types: Array.from(event.clipboardData.types) };
        }, { once: true });
        const items = { "text/plain": new Blob([text], { type: "text/plain" }) };
        if (html) items["text/html"] = new Blob([html], { type: "text/html" });
        await navigator.clipboard.write([new ClipboardItem(items)]);
      }, { text, html });
      await page.keyboard.press("Control+v");
      await page.waitForFunction(() => window.pasteEvent !== null);
      const event = await page.evaluate(() => window.pasteEvent);
      assert.equal(event.trusted, true);
      assert.deepEqual(event.types.sort(), html ? ["text/html", "text/plain"] : ["text/plain"]);
    }

    const outline = () => editor.evaluate((root) => {
      const copy = root.cloneNode(true);
      for (const link of copy.querySelectorAll(".is-editing")) link.classList.remove("is-editing");
      return Array.from(copy.children).map((child) => child.tagName === "PRE" ? child.querySelector("code").outerHTML : child.outerHTML);
    });
    const setRange = (from, to = from) => editor.evaluate(async (root, { from, to }) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const range = document.createRange();
      const text = root.querySelector("p").firstChild;
      range.setStart(text, from);
      range.setEnd(text, to);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }, { from, to });

    await newNote("Paste source");
    await paste(markdown);
    await editor.locator("h1").waitFor();
    assert.equal(await editor.locator("h1").textContent(), "import guide");
    assert.equal(await editor.locator("h2").textContent(), "class setup");
    assert.equal(await editor.locator('li[data-indent="1"]').textContent(), "Nested");
    assert.equal(await editor.locator('li[data-task="true"]').getAttribute("data-checked"), "true");
    assert.equal(await editor.locator("td").last().textContent(), "B");
    assert.equal(await editor.locator("pre code").textContent(), "const n = 1;\n  - keep code indentation");
    assert.equal(await editor.locator("blockquote").textContent(), "Quote");
    assert.equal(await editor.locator('.core-md-link[data-url="https://example.com"]').textContent(), "[Link](https://example.com)");
    const source = await outline();

    // Capture the Blob produced by the real export command without opening a
    // save dialog in WebView2 or writing a file outside the disposable app.
    await page.evaluate(() => {
      const create = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        if (blob.type === "text/markdown") window.exportedMarkdown = blob.text();
        return create.call(this, blob);
      };
      document.addEventListener("click", (event) => {
        if (event.target instanceof HTMLAnchorElement && event.target.download.endsWith(".md")) event.preventDefault();
      }, true);
    });
    // NO-256: a note's Download sits in its ⋯; the row menu's stays a button.
    if (await page.getByRole("button", { name: "Note actions", exact: true }).isVisible()) await page.getByRole("button", { name: "Note actions", exact: true }).click();
    const download = page.getByRole("menuitem", { name: "Download as Markdown (.md)", exact: true }).or(page.getByRole("button", { name: "Download as Markdown (.md)", exact: true }));
    if (await download.isVisible()) await download.click();
    else {
      await page.locator(".core-object-row", { hasText: "Paste source" }).first().click({ button: "right" });
      await page.getByText("Export and print", { exact: true }).click();
      await download.click();
    }
    await page.waitForFunction(() => !!window.exportedMarkdown);
    const exported = await page.evaluate(() => window.exportedMarkdown);
    assert.ok(exported.startsWith("# Paste source\n\n# import guide"));

    await newNote("Paste destination");
    await paste(exported, editorHtml(exported));
    assert.deepEqual(await outline(), ["<h1>Paste source</h1>", ...source]);
    await page.keyboard.press("Control+z");
    assert.equal((await editor.innerText()).trim(), "");

    await paste("# import guide\n## class setup");
    assert.deepEqual(await outline(), ["<h1>import guide</h1>", "<h2>class setup</h2>"]);
    await page.keyboard.press("Control+z");
    assert.equal((await editor.innerText()).trim(), "");

    for (const [sample, headings, items] of [
      ["# Setup\nRun the install, then import the data.\n## Usage\n- Click export\n- Open the list",
        ["Setup", "Usage"], ["Click export", "Open the list"]],
      ["## Steps\n1. import the CSV\n2. Check totals;\n3. Done",
        ["Steps"], ["import the CSV", "Check totals;", "Done"]],
      ["# Release notes\nWe export a new class of reports.\n# Next\nMore to come.",
        ["Release notes", "Next"], []],
      ["•\tFirst item\n•\tSecond item", [], ["First item", "Second item"]],
      ["# Steps\n- Parent\n  - import the data\n  - Click export",
        ["Steps"], ["Parent", "import the data", "Click export"]],
    ]) {
      await paste(sample);
      assert.deepEqual(await editor.locator("h1, h2").allTextContents(), headings, sample);
      assert.deepEqual(await editor.locator("li").allTextContents(), items, sample);
      assert.equal(await editor.locator("pre, table").count(), 0, sample);
      await page.keyboard.press("Control+z");
      assert.equal((await editor.innerText()).trim(), "");
    }

    for (const html of [undefined, editorHtml(markdown)]) {
      await page.keyboard.insertText("Left remove Right");
      const original = await outline();
      for (const [from, to, suffix] of [[5, 5, "remove Right"], [5, 12, "Right"]]) {
        await setRange(from, to);
        await paste(markdown.replaceAll("\n", "\r\n"), html);
        const result = await outline();
        assert.equal(result[0].trim(), "<p>Left </p>");
        assert.deepEqual(result.slice(1, -1), source);
        assert.equal(result.at(-1), `<p>${suffix}</p>`);
        await page.keyboard.press("Control+z");
        assert.deepEqual(await outline(), original);
      }
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Backspace");
    }

    await paste("const answer = 42;\nconsole.log(answer);", '<pre><span style="color: blue">const answer = 42;</span><br>console.log(answer);</pre>');
    assert.equal(await editor.locator("pre code").textContent(), "const answer = 42;\nconsole.log(answer);");
    await page.keyboard.press("Control+z");
    assert.equal((await editor.innerText()).trim(), "");

    for (const snippet of [
      "/**\n * Adds numbers.\n * @param a first\n */\nexport function add(a, b) {\n  return a + b;\n}",
      "- const a = 1;\n+ const a = 2;",
      "# setup\nimport os\nimport sys",
    ]) {
      await paste(snippet, editorHtml(snippet));
      assert.equal(await editor.locator("pre code").textContent(), snippet);
      await page.keyboard.press("Control+z");
      assert.equal((await editor.innerText()).trim(), "");
    }

    await paste("Report\nBold word and link here\n1. First",
      '<h1>Report</h1><p><strong>Bold</strong> word and <a href="https://example.com/report">link here</a></p><ol><li><em>First</em></li></ol>');
    assert.equal(await editor.locator("h1").textContent(), "Report");
    assert.equal(await editor.locator("strong").textContent(), "Bold");
    assert.equal(await editor.locator('.core-md-link[data-url="https://example.com/report"]').count(), 1);
    assert.equal(await editor.locator("ol li em").textContent(), "First");
    await page.keyboard.press("Control+z");
    assert.equal((await editor.innerText()).trim(), "");

    for (const firstCell of ["1. ", " -   "]) {
      const tsv = `${firstCell}\t100\n2.\t200`;
      const html = `<table><tr><td>${firstCell}</td><td>100</td></tr><tr><td>2.</td><td>200</td></tr></table>`;
      for (const clipboardHtml of [html, undefined]) {
        await paste(tsv, clipboardHtml);
        assert.deepEqual((await editor.locator("table :is(th, td)").allTextContents()).map((value) => value.trim()),
          [firstCell.trim(), "100", "2.", "200"]);
        await page.keyboard.press("Control+z");
        assert.equal((await editor.innerText()).trim(), "");
      }
    }

    await paste("+ cheap\n- slow");
    assert.equal(await editor.locator("p").first().textContent(), "+ cheap");
    assert.equal(await editor.locator("li").textContent(), "slow");
    await page.keyboard.press("Control+z");
    assert.equal((await editor.innerText()).trim(), "");

    await page.keyboard.insertText("Left Right");
    await setRange(5);
    await paste("- 5 items");
    assert.deepEqual(await outline(), ["<p>Left - 5 itemsRight</p>"]);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");

    await paste("Bold", "<p><strong>Bold</strong></p>");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await paste("Line one\nLine two");
    assert.deepEqual(await outline(), ["<p><strong>Bold</strong></p>", "<p>Line one</p>", "<p>Line two</p>"]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await outline(), ["<p><strong>Bold</strong></p>"]);

    const url = "https://example.com/quote";
    for (const count of [2, 3, 5]) {
      const lines = ["alpha", "bravo", "charlie", "delta", "echo"].slice(0, count);
      await newNote(`Quote with ${count} lines`);
      await paste(lines.map((line) => `> ${line}`).join("\n"));
      const original = await outline();
      const body = lines.join("");
      for (const [lineIndex, line] of lines.entries()) {
        for (const offset of [0, Math.floor(line.length / 2), line.length]) {
          const insertion = lines.slice(0, lineIndex).join("").length + offset;
          const setQuoteCaret = () => editor.locator("blockquote").evaluate((quote, { lineIndex, offset }) => {
            const text = Array.from(quote.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE)[lineIndex];
            getSelection().collapse(text, offset);
          }, { lineIndex, offset });
          for (const [plain, html, inserted] of [
            ["XYZ", undefined, "XYZ"],
            ["XYZ\nUVW", undefined, "XYZUVW"],
            ["XYZ", "<p><strong>XYZ</strong></p>", "XYZ"],
            [url, undefined, `[${url}](${url})`],
          ]) {
            const label = `${count} lines, line ${lineIndex + 1}, offset ${offset}, clipboard ${html ?? plain}`;
            await setQuoteCaret();
            await paste(plain, html);
            const caret = await editor.evaluate(async (root) => {
              await new Promise(requestAnimationFrame);
              const selection = getSelection();
              const range = document.createRange();
              range.selectNodeContents(root);
              range.setEnd(selection.anchorNode, selection.anchorOffset);
              return range.toString().length;
            });
            assert.equal(await editor.textContent(), body.slice(0, insertion) + inserted + body.slice(insertion), label);
            assert.equal(caret, insertion + inserted.length, label);
            await page.keyboard.press("Control+z");
            await page.evaluate(() => new Promise(requestAnimationFrame));
            assert.deepEqual(await outline(), original, label);
          }
          await setQuoteCaret();
          if (offset > 0) await page.keyboard.press("Space");
          await page.keyboard.press("Slash");
          await page.getByRole("listbox", { name: "Writing commands" }).waitFor({ timeout: 2500 });
          await page.keyboard.press("Escape");
          await page.keyboard.press("Control+z");
          await page.evaluate(() => new Promise(requestAnimationFrame));
          assert.deepEqual(await outline(), original, `Slash in ${count}-line quote at ${lineIndex}:${offset}`);
        }
      }
    }

    await newNote("Structure round trip");
    await page.keyboard.insertText("```");
    await page.keyboard.press("Enter");
    await editor.locator("pre code").waitFor();
    await page.keyboard.insertText("const n = 1;");
    assert.match(await editor.locator("pre code").textContent(), /const n = 1;/);

    await page.keyboard.press("Control+a");
    await paste("\\```\n- [ ] Keep this task\nUse `inline code`.\n| Key | Value |\n| --- | --- |\n| A | B |");
    const lastCell = editor.locator("td").last();
    await lastCell.waitFor();
    await lastCell.evaluate((cell) => getSelection().collapse(cell.firstChild, cell.firstChild.length));
    await page.keyboard.insertText("|C");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.insertText("second line");
    assert.equal(await lastCell.locator("br").count(), 1);
    await paste("## After the table\n- Follow up");
    await editor.locator("h2", { hasText: "After the table" }).waitFor();
    const assertStructure = async () => {
      assert.equal(await editor.locator("p").first().textContent(), "```");
      assert.equal(await editor.locator("li[data-task] .core-md-task-box").count(), 1);
      assert.equal(await editor.locator("p code").textContent(), "inline code");
      assert.equal(await editor.locator("td").count(), 2);
      assert.equal(await lastCell.textContent(), "B|Csecond line");
      assert.equal(await lastCell.locator("br").count(), 1);
      assert.equal(await editor.locator("table + h2").textContent(), "After the table");
    };
    await assertStructure();
    await page.locator(".core-object-row", { hasText: "Paste source" }).first().click();
    await page.locator(".core-object-row", { hasText: "Structure round trip" }).first().click();
    await editor.locator("table + h2").waitFor();
    await assertStructure();

    await page.locator(".core-object-row", { hasText: "Paste source" }).first().click();
    await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Paste source");
    assert.deepEqual(await outline(), source);
    await page.screenshot({ path: path.join(os.tmpdir(), `${name}.png`) });
    console.log(`PASS ${name}: trusted clipboard, blocks, export, selection, undo, code, rich HTML, Enter, multi-line quote caret and slash menu`);
  } catch (error) {
    await page?.screenshot({ path: path.join(os.tmpdir(), `${name}-failure.png`) }).catch(() => {});
    throw error;
  } finally {
    try { await browser?.close(); } finally { sandbox("stop", name, "--pid", String(instance.pid)); }
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
