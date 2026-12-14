// NO-305. Run with playwright-core on NODE_PATH and a fresh sandbox build.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

async function check(size) {
  const name = `codex-nav-${process.pid}-${size}`;
  const sandbox = (action, ...args) => execFileSync(process.execPath,
    [join(__dirname, "../sandbox.cjs"), action, name, ...args], { encoding: "utf8" });
  let browser;
  try {
    const info = JSON.parse(sandbox("start", "--size", size));
    assert.ok(info.port >= 9301);
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(12000);
    const invoke = (command, args) => page.evaluate(([cmd, data]) =>
      window.__TAURI_INTERNALS__.invoke(cmd, data), [command, args]);
    await page.locator(".core-sidebar").waitFor({ state: "attached" });
    const titles = ["Studio", "Launch", "Research", "Interview"];
    let parentId = null;
    for (const [i, type] of ["space", "project", "folder", "note"].entries()) {
      parentId = (await create({ page, invoke }, { type, title: titles[i], parentId })).id;
    }
    const back = page.getByRole("button", { name: "Back to parent", exact: true });
    const path = page.locator(".core-breadcrumb");
    const landed = (title) => page.waitForFunction((expected) =>
      document.querySelector(".core-title-input")?.value === expected, title);
    for (const [theme, mode] of [["paper", "light"], ["night", "dark"]]) {
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(`html[data-notible-mode="${mode}"]`).waitFor();
      await openObject({ page }, "Interview");
      for (let i = 3; i >= 0; i--) {
        await landed(titles[i]);
        const expected = ["All notes", ...titles.slice(0, i === 0 ? 0 : Math.min(i + 1, 3))];
        assert.deepEqual(await path.locator("button").allTextContents(), expected);
        for (const link of await path.locator("button").all()) await link.click({ trial: true });
        if (process.env.NAV_SHOTS) await page.screenshot({
          path: join(process.env.NAV_SHOTS, `${size}-${mode}-${titles[i]}.png`),
        });
        if (i) await back.click();
        else assert.equal(await back.count(), 0);
      }
      await openObject({ page }, "Launch");
      await landed("Launch");
      await path.getByRole("button", { name: "Studio" }).click();
      await landed("Studio");
      await path.getByRole("button", { name: "All notes" }).click();
      await page.locator(".core-title-input").waitFor({ state: "hidden" });
      console.log("PASS", name, mode, await page.evaluate(() => innerWidth));
    }
  } finally {
    await browser?.close().catch(() => {});
    sandbox("stop");
  }
}

(async () => {
  for (const size of ["1024x700", "1920x1080"]) await check(size);
})();
