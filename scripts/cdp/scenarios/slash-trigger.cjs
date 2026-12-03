// Run against a fresh sandbox build with playwright-core on NODE_PATH.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const name = `codex-slash-trigger-${process.pid}`;
const sandbox = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });

async function run() {
  const instance = JSON.parse(sandbox("start", name));
  let browser;
  try {
    browser = await chromium.connectOverCDP(instance.cdp);
    const page = browser.contexts()[0].pages()[0];
    const cdp = await page.context().newCDPSession(page);
    const editor = page.locator("[contenteditable=true]").first();
    const menu = page.locator(".core-slash-menu");

    async function newNote(title) {
      await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).click();
      await page.getByRole("button", { name: "New note" }).first().click();
      await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "");
      await page.locator(".core-title-input").fill(title);
      await page.locator(".core-object-row", { hasText: title }).first().waitFor();
      await editor.click();
    }

    async function paste(text) {
      await editor.evaluate((root, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", text);
        root.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
      }, text);
    }

    const cases = [
      ["empty note", async () => {}],
      ["start of first line", async () => {
        await page.keyboard.type("Existing text");
        await page.keyboard.press("Home");
      }],
      ["after a space", () => page.keyboard.type("word ")],
      ["after leading spaces", async () => {
        await page.keyboard.type("Existing text");
        await page.keyboard.press("Home");
        await page.keyboard.type("   ");
      }],
      ["after a no-break space", () => page.keyboard.insertText("word\u00a0")],
      ["between no-break spaces and text", async () => {
        await page.keyboard.insertText("word\u00a0\u00a0tail");
        await page.keyboard.press("Home");
        for (let index = 0; index < 6; index++) await page.keyboard.press("ArrowRight");
      }],
      ["after Enter", async () => {
        await page.keyboard.type("First line");
        await page.keyboard.press("Enter");
      }],
      ["after paste", () => paste("First paragraph ")],
      ["after a pasted blank separator", async () => {
        await paste("First paragraph\n\nSecond paragraph");
        await page.evaluate(() => new Promise(requestAnimationFrame));
        await page.keyboard.press("Home");
      }],
      ["after consecutive blank lines", async () => {
        await page.keyboard.type("First line");
        for (let index = 0; index < 3; index++) await page.keyboard.press("Enter");
        await page.keyboard.type("Last line");
        await page.keyboard.press("Home");
      }],
      ["long note", async () => {
        await paste(Array.from({ length: 400 }, (_, i) => `Paragraph ${i} with text to serialize.`).join("\n\n"));
        await page.keyboard.press("Enter");
      }],
      // Polish (Programmers) maps the Slash key to "/" without modifiers.
      // CDP supplies that mapping and cannot switch the native Windows layout.
      ["Polish Programmers key mapping", () => page.keyboard.insertText("Zażółć gęślą jaźń ")],
    ];

    const failures = [];
    for (const rate of [1, 4]) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      let unfilteredCommands;
      for (const [index, [label, prepare]] of cases.entries()) {
        await newNote(`Slash ${rate} ${index}`);
        await prepare();
        const started = performance.now();
        await page.keyboard.press("Slash");
        try {
          await menu.waitFor({ state: "visible", timeout: 2500 });
          const elapsed = Math.round(performance.now() - started);
          const commands = await menu.getByRole("option").allTextContents();
          unfilteredCommands ??= commands;
          assert.deepEqual(commands, unfilteredCommands, "First slash should open the unfiltered menu");
          console.log(`PASS ${rate}x ${label}: ${elapsed} ms`);
        } catch (error) {
          failures.push(`${rate}x ${label}`);
          console.error(`FAIL ${rate}x ${label}: ${error.message}`, await editor.evaluate((root) => {
            const selection = window.getSelection();
            return { htmlTail: root.innerHTML.slice(-300), caretText: selection.anchorNode?.textContent?.slice(-100), offset: selection.anchorOffset };
          }));
          await page.screenshot({ path: path.join(os.tmpdir(), `${name}-${rate}-${index}.png`) });
        }
        await page.keyboard.press("Escape");
      }
    }
    assert.deepEqual(failures, [], "Slash must show the menu on the first press");
  } finally {
    try {
      await browser?.close();
    } finally {
      sandbox("stop", name, "--pid", String(instance.pid));
    }
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
