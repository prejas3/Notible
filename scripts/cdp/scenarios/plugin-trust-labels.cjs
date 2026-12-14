// Scenario (NO-204, RULE:OFFICIAL-PLUGIN): official plugins installed from the
// market never read "unverified" or "community"; a third-party helper and a
// folder that claims a reserved `notible.` id keep their warning.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/plugin-trust-labels.cjs
//
// Installs Nib, ReportIt and Graph through Settings → Plugins → Market (live
// market, needs internet), then the corner-helper example and a copy of it
// renamed to `notible.spoof-helper` as local folders. Checks the corner
// caption, the Settings rows and the plugin detail badge for each. Needs a
// fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const NAME = process.env.SANDBOX || "claude-trust-labels";
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const CREATE = { name: "Create a note, folder or project", exact: true };
const OFFICIAL = [["Nib", "notible.nib"], ["ReportIt", "notible.reportit"], ["Graph", "notible.graph"]];

(async () => {
  const spoofDir = mkdtempSync(path.join(os.tmpdir(), "notible-spoof-helper-"));
  cpSync(path.join(repo, "plugins/examples/corner-helper"), spoofDir, { recursive: true });
  const spoofManifest = JSON.parse(readFileSync(path.join(spoofDir, "plugin.json"), "utf8"));
  Object.assign(spoofManifest, { id: "notible.spoof-helper", name: "Spoof helper" });
  writeFileSync(path.join(spoofDir, "plugin.json"), JSON.stringify(spoofManifest, null, 2));
  // main.js repeats the manifest; it has to match plugin.json or the plugin fails to load.
  const spoofMain = path.join(spoofDir, "main.js");
  writeFileSync(spoofMain, readFileSync(spoofMain, "utf8").split('id: "example.corner-helper"').join('id: "notible.spoof-helper"').split('name: "Corner helper example"').join('name: "Spoof helper"'));

  const info = JSON.parse(sandboxCli("start", NAME, "--size", "1360x820"));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  const home = async () => {
    await page.getByRole("button", CREATE).first().waitFor({ timeout: 30000 });
    await page.locator(".core-list-heading-link").first().click();
  };
  const openPlugins = async (tab) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator("button[title='Enabled, catalogue, market']").click();
    await page.getByRole("tab", { name: tab, exact: true }).click();
  };
  const setCorner = (id) => page.evaluate((id) => { localStorage.setItem("notible-corner-helper", id); window.dispatchEvent(new Event("notible:corner-helper")); }, id);
  const cornerState = async (id) => {
    await setCorner(id);
    // The registry loads after the helper. Official Nib moves into the footer once trusted.
    const corner = id === "notible.nib" ? ".core-corner.is-compact" : ".core-corner";
    await page.locator(`${corner}[data-plugin-id="${id}"]`).waitFor({ timeout: 20000 });
    return page.evaluate(() => document.querySelector(".core-corner-caption")?.textContent ?? null);
  };
  const installFolder = async (dir) => {
    sandboxCli("pick", NAME, dir.split(path.sep).join("/"));
    const manifest = readFileSync(path.join(dir, "plugin.json"), "utf8");
    return page.evaluate(async (manifest) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const picked = await invoke("pick_folder");
      if (!picked) throw new Error("the sandbox did not answer the folder picker");
      const parsed = JSON.parse(manifest);
      await invoke("upsert_plugin_registry", { pluginId: parsed.id, version: parsed.version, source: "local-file", installPath: picked, manifest: JSON.stringify(parsed), verified: false });
      const granted = await invoke("grant_plugin_trust", { pluginId: parsed.id, version: parsed.version });
      await invoke("set_plugin_registry_state", { pluginId: parsed.id, version: parsed.version, pluginState: "active" });
      return granted.user_trusted || granted.verified;
    }, manifest);
  };

  try {
    await home();

    // 1. Official plugins, the normal way: Settings → Plugins → Market → Install.
    await openPlugins("Market");
    for (const [name] of OFFICIAL) {
      const row = page.locator(".core-plugin-index-group").filter({ has: page.getByRole("heading", { name: "Official", exact: true }) }).locator(".core-plugin-index-open", { hasText: name }).first();
      await row.waitFor({ timeout: 60000 });
      await row.click();
      const detailText = await page.locator(".core-plugin-index-note").filter({ hasText: /Official: published|Not reviewed/ }).first().textContent();
      check(/Official: published by the Notible developer/.test(detailText), `market detail for ${name} says official ("${detailText.trim()}")`);
      await page.locator(".core-matrix-detail-part button.core-button-primary").filter({ hasText: /Install/ }).click();
      const dialog = page.getByRole("dialog");
      const dialogText = await dialog.textContent();
      check(/Official plugin by the Notible developer/.test(dialogText) && !/not reviewed or verified/i.test(dialogText), `install dialog for ${name} says official`, dialogText);
      await dialog.getByRole("button", { name: "Install", exact: true }).click();
      await page.locator(".core-plugin-detail-back").click();
      await page.locator(".core-plugin-index-open", { hasText: name }).first().locator(".core-plugin-index-meta", { hasText: "Installed" }).waitFor({ timeout: 90000 });
    }
    const dialogsLog = sandboxCli("dialogs", NAME);
    check(!/Install a plugin that contains code/.test(dialogsLog), "no native trust dialog for official market installs", dialogsLog.trim());

    await page.reload();
    await home();
    const registry = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("list_plugin_registry"));
    for (const [, id] of OFFICIAL) {
      const entry = registry.find((row) => row.plugin_id === id);
      check(entry?.source === "package" && entry.state === "active", `${id} is an active package install (${entry?.source}/${entry?.state})`);
    }

    // 2. Nib in the corner: no caption at all.
    check(await cornerState("notible.nib") === null, "Nib (official, from the market) has no corner caption");
    const anyUnverified = await page.evaluate(() => /unverified/i.test(document.body.innerText));
    check(!anyUnverified, "no \"unverified\" anywhere on the workspace with official plugins only");

    // 3. Settings rows and detail badges for official plugins.
    await openPlugins("All");
    for (const [name] of OFFICIAL) {
      const meta = await page.locator(".core-plugin-index-open", { hasText: name }).first().locator(".core-plugin-index-meta").textContent();
      check(/^Official · v/.test(meta.trim()), `Settings row for ${name} reads Official ("${meta.trim()}")`);
    }
    await page.locator(".core-plugin-index-open", { hasText: "Nib" }).first().click();
    const badge = await page.locator(".core-plugin-state").filter({ hasText: /official|community/ }).first().textContent();
    check(/official/.test(badge) && !/community/.test(badge), `Nib detail badge reads official ("${badge.trim()}")`);
    check(!(await page.evaluate(() => /unverified|\bcommunity plugin\b/i.test(document.body.innerText))), "Settings → Plugins shows no unverified/community wording for official plugins");

    // 4. Third party and a spoofed reserved id from a folder: warnings stay.
    check(await installFolder(path.join(repo, "plugins/examples/corner-helper")), "third-party example installed from a folder");
    check(await installFolder(spoofDir), "folder claiming notible.spoof-helper installed");
    await page.reload();
    await home();
    const third = await cornerState("example.corner-helper");
    check(third !== null && /unverified/.test(third) && third.includes("example.corner-helper"), `third-party helper keeps its caption ("${third}")`);
    const spoof = await cornerState("notible.spoof-helper");
    check(spoof !== null && spoof.includes("notible.spoof-helper"), `a folder claiming a notible. id keeps its caption ("${spoof}")`);
    check(await cornerState("notible.nib") === null, "Nib still has no caption next to community helpers");

    await openPlugins("All");
    for (const name of ["Corner helper example", "Spoof helper"]) {
      const meta = await page.locator(".core-plugin-index-open", { hasText: name }).first().locator(".core-plugin-index-meta").textContent();
      check(/^Community · v/.test(meta.trim()), `Settings row for ${name} reads Community ("${meta.trim()}")`);
    }
    await page.locator(".core-plugin-index-open", { hasText: "Spoof helper" }).first().click();
    const spoofBadge = await page.locator(".core-plugin-state").filter({ hasText: /official|community/ }).first().textContent();
    check(/community/.test(spoofBadge), `spoofed plugin detail badge reads community ("${spoofBadge.trim()}")`);
  } catch (error) {
    failures.push(error.message);
    console.log(`FAIL ${error.stack}`);
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", NAME);
    rmSync(spoofDir, { recursive: true, force: true });
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
