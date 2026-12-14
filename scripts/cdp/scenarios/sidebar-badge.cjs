// NO-265. Run after sandbox:build with playwright-core in NODE_PATH.
// SB_SHOTS selects the output directory for both themes.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const NAME = "codex-sidebar-badge-" + process.pid;
const shots = process.env.SB_SHOTS;
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });

async function setup(page, invoke) {
  const dir = path.join(repo, "plugins", "notible-habits");
  sandboxCli("pick", NAME, dir.split(path.sep).join("/"));
  const manifest = readFileSync(path.join(dir, "plugin.json"), "utf8");
  await page.evaluate(async (raw) => {
    const call = window.__TAURI_INTERNALS__.invoke;
    const picked = await call("pick_folder");
    const m = JSON.parse(raw);
    await call("upsert_plugin_registry", { pluginId: m.id, version: m.version, source: "local-file", installPath: picked, manifest: JSON.stringify(m), verified: false });
    await call("grant_plugin_trust", { pluginId: m.id, version: m.version });
    await call("set_plugin_registry_state", { pluginId: m.id, version: m.version, pluginState: "active" });
  }, manifest);
  await page.reload();
  const deadline = Date.now() + 30000;
  while (!(await invoke("list_types")).some(type => type.name === "habit")) {
    if (Date.now() > deadline) throw new Error("Habits did not register");
    await page.waitForTimeout(100);
  }
  for (const title of ["Write daily", "Stretch"]) {
    await create({ page, invoke }, { type: "habit", title, props: { schedule: { kind: "daily" }, days: [] } });
  }
}

(async () => {
  const info = JSON.parse(sandboxCli("start", NAME, "--size", "1280x800"));
  console.log(NAME);
  let browser;
  try {
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke));
    const invoke = (command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
    await setup(page, invoke);
    const toggle = page.locator(".core-sidebar-widgets-toggle");
    const badge = toggle.locator(".core-sidebar-widget-badge");
    async function expectDue(n) {
      const name = "Sidebar widgets" + (n ? ", " + n + " due" : "");
      await page.getByRole("button", { name, exact: true }).waitFor();
      assert.equal(await badge.count(), n ? 1 : 0);
      if (n) assert.equal(await badge.innerText(), String(n));
      console.log("PASS", name);
    }
    for (const theme of ["day", "night"]) {
      await page.evaluate(value => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await expectDue(2);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      if (shots) await page.screenshot({ path: path.join(shots, "badge-" + theme + ".png") });
    }
    await toggle.click();
    const boxes = page.locator(".nhab-today input");
    await boxes.first().check();
    await expectDue(1);
    await boxes.last().check();
    await expectDue(0);
    await boxes.first().uncheck();
    await expectDue(1);
  } finally {
    await browser?.close().catch(() => {});
    sandboxCli("stop", NAME, "--pid", String(info.pid));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
