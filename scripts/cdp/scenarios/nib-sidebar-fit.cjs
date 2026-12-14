// Scenario (NO-207): Nib's answer panel fits the sidebar footer.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/nib-sidebar-fit.cjs
//   NIB_FROM=folder  install plugins/notible-nib (or NIB_DIR) from its folder instead of the market
//   NIB_SHOTS=<dir>  save one screenshot per size and theme (UI cleanliness gate)
//
// For 1024x700 and 1920x1080 (real window size via `sandbox start --size`),
// light and dark: installs Nib, opens a note, asks "how do I link notes" and
// checks that the panel, every element in it and every line of answer text
// end at or before the sidebar's right edge, and that nothing in the panel
// scrolls sideways. Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const pluginDir = process.env.NIB_DIR || path.join(repo, "plugins/notible-nib");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const CREATE = { name: "Create a note, folder or project", exact: true };
const SIZES = (process.env.NIB_SIZES || "1024x700,1920x1080").split(",");
const THEMES = [["light", null], ["dark", "night"]];

async function home(page) {
  await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
  await page.locator(".core-list-heading-link").first().click();
}

async function installFromMarket(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator("button[title='Enabled, catalogue, market']").click();
  await page.getByRole("tab", { name: "Market", exact: true }).click();
  const row = page.locator(".core-plugin-index-open", { hasText: "Nib" }).first();
  await row.waitFor({ timeout: 60000 });
  await row.click();
  await page.locator(".core-matrix-detail-part button.core-button-primary").filter({ hasText: /Install/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Install", exact: true }).click();
  // At 1024 wide the detail replaces the list, so wait on the registry, not the row.
  // (waitForFunction would take the returned Promise itself as truthy.)
  const deadline = Date.now() + 90000;
  while (!(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("list_plugin_registry").then((rows) => rows.some((row) => row.plugin_id === "notible.nib" && row.state === "active"))))) {
    if (Date.now() > deadline) throw new Error("Nib did not install from the market within 90 s");
    await page.waitForTimeout(1000);
  }
}

async function installFromFolder(page, name) {
  sandboxCli("pick", name, pluginDir.split(path.sep).join("/"));
  const manifest = readFileSync(path.join(pluginDir, "plugin.json"), "utf8");
  await page.evaluate(async (manifest) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const picked = await invoke("pick_folder");
    const parsed = JSON.parse(manifest);
    await invoke("upsert_plugin_registry", { pluginId: parsed.id, version: parsed.version, source: "local-file", installPath: picked, manifest: JSON.stringify(parsed), verified: false });
    await invoke("grant_plugin_trust", { pluginId: parsed.id, version: parsed.version });
    await invoke("set_plugin_registry_state", { pluginId: parsed.id, version: parsed.version, pluginState: "active" });
  }, manifest);
}

// Everything visible in the panel, measured against the sidebar's right edge.
const measure = () => {
  const sidebar = document.querySelector(".core-sidebar").getBoundingClientRect();
  const panel = document.querySelector(".nib-panel");
  const limit = sidebar.right + 0.5;
  const over = [];
  const describe = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}`;
  for (const el of [panel, ...panel.querySelectorAll("*")]) {
    const rect = el.getBoundingClientRect();
    // Visually hidden screen-reader text (1px, clipped) is not drawn.
    if (rect.width <= 1 || getComputedStyle(el).visibility === "hidden") continue;
    if (rect.right > limit) over.push(`${describe(el)} right ${Math.round(rect.right)}`);
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll|hidden/.test(getComputedStyle(el).overflowX)) over.push(`${describe(el)} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
  }
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  let lines = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      lines += 1;
      if (rect.right > limit) over.push(`text "${node.textContent.trim().slice(0, 40)}" right ${Math.round(rect.right)}`);
    }
  }
  const box = panel.getBoundingClientRect();
  return { sidebarRight: Math.round(sidebar.right), panel: [Math.round(box.left), Math.round(box.right), Math.round(box.top), Math.round(box.bottom)], innerHeight, lines, over: over.slice(0, 12), overCount: over.length };
};

(async () => {
  for (const size of SIZES) {
    const name = `claude-nib-fit-${size}`;
    const info = JSON.parse(sandboxCli("start", name, "--size", size));
    const browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    try {
      await home(page);
      if (process.env.NIB_FROM === "folder") await installFromFolder(page, name); else await installFromMarket(page);
      for (const [theme, stored] of THEMES) {
        await page.evaluate((stored) => { if (stored) localStorage.setItem("notible-core-theme", stored); else localStorage.removeItem("notible-core-theme"); }, stored);
        await page.reload();
        await home(page);
        // Open a note, as in the report.
        await page.keyboard.press("Control+n");
        await page.locator(".core-title-input").first().waitFor({ timeout: 20000 });
        await page.locator(".core-title-input").first().fill("Podcast idea");
        // Since NO-261 widgets are a footer panel, and with only Nib installed there are none to open.
        await page.locator(".nib-wake, .nib-panel").first().waitFor({ timeout: 30000 });
        if (await page.locator(".nib-panel").count() === 0) await page.locator(".nib-wake").click();
        const input = page.locator("#nib-question");
        await input.fill("how do I link notes");
        await input.press("Enter");
        await page.locator(".nib-body-scroll", { hasText: "Help ·" }).waitFor({ timeout: 20000 });
        await page.waitForTimeout(400);
        const version = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("list_plugin_registry").then((rows) => rows.find((row) => row.plugin_id === "notible.nib")?.version));
        const result = await page.evaluate(measure);
        check(result.overCount === 0 && result.lines > 5, `${size} ${theme} (Nib ${version}): the answer fits the sidebar (sidebar right ${result.sidebarRight}, panel ${result.panel.join(",")}, ${result.lines} text lines)`, result.over.join("\n     "));
        check(result.panel[2] >= 0 && result.panel[3] <= result.innerHeight, `${size} ${theme}: the panel stays inside the window vertically`);
        if (process.env.NIB_SHOTS) await page.screenshot({ path: path.join(process.env.NIB_SHOTS, `nib-${size}-${theme}.png`) });
        await page.keyboard.press("Escape");
      }
    } catch (error) {
      if (process.env.NIB_SHOTS) await page.screenshot({ path: path.join(process.env.NIB_SHOTS, `crash-${size}.png`) }).catch(() => {});
      console.log("registry:", JSON.stringify(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("list_plugin_registry")).catch((e) => String(e))).slice(0, 600));
      check(false, `${size}: scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/nib-sidebar-fit\.cjs:\d+/g) || []).join(" ")} ${(error.message.match(/waiting for [^\n]*/) || [""])[0]}`);
    } finally {
      await browser.close().catch(() => {});
      sandboxCli("stop", name);
    }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
