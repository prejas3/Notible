// NO-306. Use a fresh debug build and playwright-core on NODE_PATH.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

(async () => {
  const name = `codex-tree-${process.pid}`;
  const sandbox = (action, ...args) => execFileSync(process.execPath,
    [join(__dirname, "../sandbox.cjs"), action, name, ...args], { encoding: "utf8" });
  let browser;
  try {
    const info = JSON.parse(sandbox("start", "--size", "1024x700"));
    assert.ok(info.port >= 9301);
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const invoke = (command, args) => page.evaluate(([cmd, data]) =>
      window.__TAURI_INTERNALS__.invoke(cmd, data), [command, args]);
    const make = (type, title, parentId) => create({ page, invoke }, { type, title, parentId });
    const tree = page.locator(".core-sidebar-tree-scroll");
    await tree.waitFor();
    const pinned = await make("folder", "Pinned");
    await make("note", "Keep visible", pinned.id);
    for (const project of ["Alpha", "Beta", "Gamma"]) {
      const root = await make("project", project);
      const folder = await make("folder", project + " files", root.id);
      await make("note", project + " brief", folder.id);
    }
    for (let i = 0; i < 25; i++) await make("note", "Spacer " + i);
    await page.reload();
    const toggle = (label) => tree.getByRole("button", { name: label, exact: true }).click();
    const check = async (...groups) => {
      await tree.waitFor();
      const names = await tree.locator(".core-tree-toggle[aria-label^='Collapse ']").evaluateAll(
        (buttons) => buttons.map((button) => button.ariaLabel.slice(9)));
      assert.deepEqual(names.sort(), ["Pinned", ...groups].sort());
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("notible-core-expanded"))), [pinned.id]);
    };
    const visit = async (project) => {
      await openObject({ page }, project + " brief");
      await page.waitForFunction((title) => document.querySelector(".core-title-input")?.value === title, project + " brief");
      await page.locator(".core-search input").press("Escape");
      await tree.waitFor();
    };
    await toggle("Expand Pinned");
    for (const project of ["Alpha", "Beta", "Gamma"]) {
      assert.ok(await tree.evaluate((pane) => {
        pane.scrollTop = pane.scrollHeight;
        return pane.scrollTop > 0;
      }), "start away from the destination");
      await visit(project);
      await check(project, project + " files");
      assert.ok(await tree.locator(".core-object-row.is-selected").evaluate((row) => {
        const box = row.getBoundingClientRect();
        const pane = row.closest(".core-sidebar-tree-scroll").getBoundingClientRect();
        return box.top >= pane.top - 0.5 && box.bottom <= pane.bottom + 0.5;
      }), "selected row is visible");
      if (process.env.NAV_SHOTS) await page.screenshot({ path: join(process.env.NAV_SHOTS, project + ".png") });
    }
    await toggle("Collapse Gamma");
    await check();
    await page.evaluate(() => localStorage.setItem("notible-core-sidebar-tree-mode", "manual"));
    await page.reload();
    await visit("Alpha");
    await check();
    await toggle("Expand Beta");
    await visit("Gamma");
    await tree.getByRole("button", { name: "Collapse Beta", exact: true }).waitFor();
    await toggle("Collapse Beta");
    await check();
    console.log("PASS", name, "auto path replacement, scroll, explicit collapse, persistence and manual mode");
  } finally {
    await browser?.close().catch(() => {});
    sandbox("stop");
  }
})();
