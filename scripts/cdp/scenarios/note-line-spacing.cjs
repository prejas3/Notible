const { seedJournals, openNote, scratchNote } = require("./long-notes-fixture.cjs");
// Run against a fresh sandbox build with playwright-core on NODE_PATH.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const name = `codex-line-spacing-${process.pid}`;
const sandbox = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const ids = ["123456", "234567", "345678"];
const plain = ids.join("\n");

async function run() {
  const instance = JSON.parse(sandbox("start", name));
  let browser;
  let page;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    page = browser.contexts()[0].pages()[0];
    const editor = page.locator("[contenteditable=true]").first();
    const title = page.locator(".core-title-input");
    const row = (value) => page.locator(".core-object-row", { hasText: value }).first();

    async function newNote(value) {
      await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
      await page.getByRole("button", { name: "New note" }).first().click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
      await title.fill(value);
      await row(value).waitFor();
      await editor.click();
    }

    async function waitForNote(value) {
      await page.waitForFunction((value) => document.querySelector(".core-title-input")?.value === value, value);
    }

    async function paste(text, html = "") {
      await editor.evaluate((root, { text, html }) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        if (html) clipboardData.setData("text/html", html);
        root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
      }, { text, html });
    }

    async function lines() {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      return editor.evaluate((root) => {
        const positions = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const match of node.data.matchAll(/\d{6}/g)) {
            const range = document.createRange();
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            positions.push({ id: match[0], top: range.getBoundingClientRect().top });
          }
        }
        return {
          ids: positions.map(({ id }) => id),
          gaps: positions.slice(1).map(({ top }, index) => top - positions[index].top),
          html: root.innerHTML,
        };
      });
    }

    const results = [];
    const anchor = "Lantern atlas";
    await seedJournals(page, [anchor, "Glass harbour", "Violet quay"]);
    const prepare = scratchNote(page, anchor);
    async function measureReopened(value) {
      await openNote(page, anchor);
      await openNote(page, value);
      results.push([`reopened ${value}`, await lines()]);
    }
    await prepare("Typed IDs");
    for (const [index, id] of ids.entries()) {
      if (index) await page.keyboard.press("Enter");
      await page.keyboard.type(id);
    }
    results.push(["typed", await lines()]);

    await measureReopened("Typed IDs");
    await prepare("Shift Enter IDs");
    for (const [index, id] of ids.entries()) {
      if (index) await page.keyboard.press("Shift+Enter");
      await page.keyboard.type(id);
    }
    results.push(["Shift Enter", await lines()]);

    await measureReopened("Shift Enter IDs");
    await prepare("Shift Enter Across Paragraphs");
    await paste(`${ids[0]}A\nB${ids[1]}\n${ids[2]}`);
    await editor.evaluate((root) => {
      const [first, second] = root.children;
      window.getSelection().setBaseAndExtent(second.firstChild, 1, first.firstChild, first.textContent.length - 1);
    });
    await page.keyboard.press("Shift+Enter");
    results.push(["Shift Enter across paragraphs", await lines()]);

    await measureReopened("Shift Enter Across Paragraphs");
    await prepare("Composition IDs");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: ids[0].slice(0, -1), selectionStart: 5, selectionEnd: 5 });
    await cdp.send("Input.insertText", { text: ids[0] });
    const compositionCaret = await editor.evaluate((root) => {
      const { anchorNode, anchorOffset } = window.getSelection();
      const paragraph = anchorNode?.parentElement;
      return {
        text: anchorNode?.textContent,
        offset: anchorOffset,
        inParagraph: paragraph?.tagName === "P" && paragraph.parentElement === root,
      };
    });
    for (const id of ids.slice(1)) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(id);
    }
    results.push(["composition", await lines()]);

    await measureReopened("Composition IDs");
    await prepare("Individual IDs");
    for (const [index, id] of ids.entries()) {
      if (index) await page.keyboard.press("Enter");
      await paste(id);
    }
    results.push(["individual pastes", await lines()]);

    await measureReopened("Individual IDs");
    await prepare("Plain IDs");
    await paste(plain);
    results.push(["plain", await lines()]);

    await measureReopened("Plain IDs");
    await prepare("HTML IDs");
    const html = `<p><strong>${ids[0]}</strong></p><p>${ids[1]}</p><p>${ids[2]}</p>`;
    await paste(plain, html);
    results.push(["HTML", await lines()]);
    await page.keyboard.press("Enter");
    await paste(plain);
    results.push(["mixed", await lines()]);

    await measureReopened("HTML IDs");

    const devicePixelRatio = await page.evaluate(() => window.devicePixelRatio);
    console.log(JSON.stringify({ results, compositionCaret, devicePixelRatio }));
    const empty = "Empty destination";
    await newNote(empty);
    for (const [label, leave] of [
      ["Alt Left", async () => { await page.keyboard.press("Alt+ArrowLeft"); await waitForNote(empty); await title.click(); }],
      ["Switch by Click", async () => { await row(empty).click(); }],
      ["Click Title", async () => { await title.click(); await row(empty).click(); }],
    ]) {
      const source = `Source ${label}`;
      await prepare(source);
      await openNote(page, empty);
      await openNote(page, source);
      await editor.click();
      await cdp.send("Input.imeSetComposition", { text: ids[0], selectionStart: 6, selectionEnd: 6 });
      await leave();
      await waitForNote(empty);
      assert.equal(await editor.textContent(), "", `${label}: destination stays empty`);
      await row(source).click();
      await waitForNote(source);
      assert.equal(await editor.textContent(), ids[0], `${label}: composition stays in its source note`);
    }

    const [gap] = results.find(([label]) => label === "reopened Plain IDs")[1].gaps;
    assert.ok(gap > 0, "Rendered Markdown must place IDs on separate lines");
    // Subtracting fractional DOMRect coordinates can leave tiny rounding errors.
    const tolerancePx = 0.01;
    for (const [label, { ids: actualIds, gaps }] of results) {
      const expected = label === "mixed" || label === "reopened HTML IDs" ? [...ids, ...ids] : ids;
      assert.deepEqual(actualIds, expected, label);
      assert.equal(gaps.length, expected.length - 1, label);
      for (const [index, actual] of gaps.entries()) {
        assert.ok(Math.abs(actual - gap) <= tolerancePx,
          `${label}: gap ${index + 1} was ${actual}px, expected ${gap}px ± ${tolerancePx}px`);
      }
    }
    assert.deepEqual(compositionCaret, { text: ids[0], offset: ids[0].length, inParagraph: true });

    await newNote("Composition Undo");
    await cdp.send("Input.imeSetComposition", { text: "1", selectionStart: 1, selectionEnd: 1 });
    // Outlast the normal typing undo debounce while the composition is active.
    await new Promise((resolve) => setTimeout(resolve, 750));
    await cdp.send("Input.insertText", { text: ids[0] });
    await page.keyboard.press("Control+z");
    assert.equal(await editor.textContent(), "", "One undo removes the entire composition");
    await page.keyboard.press("Control+y");
    await editor.getByText(ids[0], { exact: true }).waitFor();
  } catch (error) {
    if (page) {
      const screenshot = path.join(os.tmpdir(), `${name}.png`);
      await page.screenshot({ path: screenshot });
      console.error(`Failure screenshot: ${screenshot}`);
    }
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      sandbox("stop", name, "--pid", String(instance.pid));
    }
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
