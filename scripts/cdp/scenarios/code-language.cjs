// NO-111. Run against a freshly built disposable sandbox with playwright-core.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");

const name = `code-language-${process.pid}`;
const sandbox = (...args) => execFileSync(process.execPath, [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const samples = [
  ["sql", "-- report\nWITH active AS (SELECT id FROM users) SELECT * FROM active;"],
  ["json", '{"enabled": true, "ids": [1, 2]}'],
  ["yaml", "service:\n  name: notible\n  enabled: true"],
  ["javascript", "const greet = (name) => console.log(name);"],
  ["typescript", "const id: number = 42;"],
  ["python", 'def greet(name):\n    print("Hello", name)'],
  ["bash", '#!/usr/bin/env bash\necho "Hello"'],
  ["css", ".card:hover { color: rebeccapurple; }"],
  ["html", '<main class="card">Hello</main>'],
  ["text", "Update the notes before Friday."],
];

async function run() {
  const instance = JSON.parse(sandbox("start", name));
  let browser;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(8_000);
    const editor = page.locator(".core-editor-content[contenteditable=true]");
    const block = editor.locator("pre.core-code-block");
    const code = block.locator("code");
    const label = block.locator(".core-code-lang");
    const title = page.locator(".core-title-input");
    const row = (name) => page.locator(".core-object-row", { hasText: name }).first();

    async function freshBlock(name) {
      await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
      await page.getByRole("button", { name: "New note" }).first().click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
      await title.fill(name);
      await row(name).waitFor();
      await title.press("Enter");
      await page.keyboard.type("/code");
      const option = page.locator(".core-slash-menu [role=option]", { hasText: "Code block" }).first();
      await option.click();
      await code.click();
    }

    const paste = (text) => editor.evaluate((root, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
    }, text);
    async function type(text) {
      for (const [index, line] of text.split("\n").entries()) {
        if (index) await page.keyboard.press("Enter");
        await page.keyboard.type(line);
      }
    }
    async function checkLanguage(language, fence = language) {
      await editor.locator(`pre[data-lang="${fence}"] > .core-code-toolbar > .core-code-lang`).waitFor();
      assert.equal(await label.textContent(), language);
      await page.waitForFunction(({ highlight }) => {
        const code = document.querySelector(".core-editor-content pre > code");
        const hasRanges = ["keyword", "literal", "comment"].some((kind) =>
          Array.from(CSS.highlights.get(`core-code-${kind}`) ?? []).some((range) => code.contains(range.startContainer)));
        return hasRanges === highlight;
      }, { highlight: language !== "text" });
    }

    for (const [language, sample] of samples) {
      for (const [mode, input] of [["Paste", paste], ["Type", type]]) {
        await freshBlock(`${mode} ${language}`);
        await input(sample);
        if (mode === "Type" && language === "text") await page.waitForTimeout(800);
        await checkLanguage(language, language === "text" ? "" : language);
        assert.equal((await code.textContent()).replaceAll("\u200b", "").trim(), sample);
        await page.keyboard.press("Control+z");
        try {
          await checkLanguage("text", "");
        } catch (error) {
          throw new Error(`${mode} ${language} undo left: ${await editor.innerText()}`, { cause: error });
        }
        assert.equal((await code.textContent()).replaceAll("\u200b", "").trim(), "");
        await page.keyboard.press("Control+y");
        await checkLanguage(language, language === "text" ? "" : language);
        console.log(`PASS ${mode} ${language}, undo and redo`);
      }
    }

    for (const language of ["text", "javascript"]) {
      const name = `Pinned ${language}`;
      await freshBlock(name);
      await label.click();
      await page.getByRole("menuitemradio", { name: language, exact: true }).click();
      await code.click();
      await paste('{"still": true}');
      await checkLanguage(language);
      await page.locator(".core-dirty.is-saved").waitFor();
      await freshBlock(`Reopen ${language}`);
      await row(name).click();
      await checkLanguage(language);
      assert.equal((await code.textContent()).replaceAll("\u200b", ""), '{"still": true}');
      console.log(`PASS manual ${language} survives paste and reopening`);
    }
  } finally {
    await browser?.close().catch(() => {});
    sandbox("stop", name);
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
