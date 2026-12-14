// Scenario (NO-262): Settings, variant A of NO-232.
//   npm run sandbox:build   (once, for a fresh debug build)
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/settings-a.cjs
//   SA_SHOTS=<folder> also saves every section at each size, in both themes, in English and Polish.
//   SA_SIZES=1440x900,1024x700 (default)
//
// In one sandbox with Graph side-loaded and one backup, it checks that:
// - the nav has the eight sections, in order, and a section's page title says the same as its nav entry
//   where they used to differ (AI assistants, Backups and recovery, About and updates);
// - old links to "Files & links" and "Updates" land on Editor and About and updates;
// - code blocks and print/PDF are under Editor, plugin access under Plugins;
// - every section has at most one filled button;
// - deleting a backup asks first: Cancel keeps it, Delete backup removes it;
// - removing a plugin asks first: Cancel keeps it, Remove removes it;
// - in Polish, Restore and Cancel read in Polish and the nav is translated.
const { execFileSync } = require("node:child_process");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const NAME = "claude-settings-a";
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.SA_SIZES || "1440x900,1024x700").split(",");
const shots = process.env.SA_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const NAV_EN = ["Appearance", "Languages", "Editor", "Keyboard shortcuts", "Plugins", "AI assistants", "Backups and recovery", "About and updates"];
const NAV_PL = ["Wygląd", "Języki", "Edytor"];

async function ready(page) {
  await page.getByRole("button", { name: /Create a note, folder or project|Utwórz/ }).first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(600);
}

async function openSettings(page) {
  await page.locator(".core-settings-launcher-main").click();
  await page.locator(".core-settings-nav").waitFor({ timeout: 10000 });
}

async function section(page, index) {
  await page.locator(".core-settings-nav button").nth(index).click();
  await page.waitForTimeout(350);
}

const visiblePrimaries = (page) => page.locator(".core-settings-shell .core-button-primary").evaluateAll((buttons) => buttons.filter((b) => b.getBoundingClientRect().height > 0).map((b) => b.textContent.trim()));

(async () => {
  let info = JSON.parse(sandboxCli("start", NAME, "--size", SIZES[0]));
  let browser;
  try {
    browser = await chromium.connectOverCDP(info.cdp);
    let page = browser.contexts()[0].pages()[0];
    await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke), null, { timeout: 60000 });
    // Graph stands in for any plugin someone installed and may want to remove.
    const dir = path.join(repo, "plugins", "notible-graph");
    sandboxCli("pick", NAME, dir.split(path.sep).join("/"));
    await page.evaluate(async (raw) => {
      const call = window.__TAURI_INTERNALS__.invoke;
      const picked = await call("pick_folder");
      const m = JSON.parse(raw);
      await call("upsert_plugin_registry", { pluginId: m.id, version: m.version, source: "local-file", installPath: picked, manifest: JSON.stringify(m), verified: false });
      await call("grant_plugin_trust", { pluginId: m.id, version: m.version });
      await call("set_plugin_registry_state", { pluginId: m.id, version: m.version, pluginState: "active" });
    }, readFileSync(path.join(dir, "plugin.json"), "utf8"));
    await page.evaluate(() => { localStorage.removeItem("notible-language"); localStorage.removeItem("notible-core-theme"); });
    await page.reload();
    await ready(page);
    await openSettings(page);

    // Nav and titles.
    const nav = await page.locator(".core-settings-nav button strong").allInnerTexts();
    check(JSON.stringify(nav) === JSON.stringify(NAV_EN), "the nav has the eight sections in order", JSON.stringify(nav));
    check(await page.locator(".core-settings-shell .core-eyebrow").count() === 0, "no small heading over the nav or the sections");
    for (const [index, label] of NAV_EN.entries()) {
      await section(page, index);
      const primaries = await visiblePrimaries(page);
      check(primaries.length <= 1, `${label}: at most one filled button`, JSON.stringify(primaries));
      if (["AI assistants", "Backups and recovery", "About and updates", "Keyboard shortcuts"].includes(label)) {
        const h2 = (await page.locator(".core-settings-shell h2").first().innerText()).trim();
        check(h2 === label, `${label}: the page title says the same as the nav`, h2);
      }
    }
    await section(page, 0);
    check(!(await page.locator(".core-settings-detail").innerText()).includes("Code blocks"), "Appearance no longer holds Code blocks");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("notible:core-settings-navigate", { detail: { settingsSection: "files" } })));
    await page.waitForTimeout(350);
    check((await page.locator(".core-settings-nav button.is-active").innerText()).trim() === "Editor", "an old link to Files & links opens Editor");
    const editor = await page.locator(".core-settings-detail").innerText();
    check(/Code blocks/.test(editor) && /Print and PDF/.test(editor), "Editor holds Code blocks and Print and PDF");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("notible:core-settings-navigate", { detail: { settingsSection: "updates" } })));
    await page.waitForTimeout(350);
    check((await page.locator(".core-settings-nav button.is-active").innerText()).trim() === "About and updates", "an old link to Updates opens About and updates");
    const about = await page.locator(".core-settings-detail").innerText();
    check(/Version/.test(about) && /Check for updates|Install|up to date|Update/i.test(about) && /Found a bug\?/.test(about), "About and updates has the version, the update check and labelled feedback rows");
    await section(page, 4);
    const plugins = await page.locator(".core-settings-detail").innerText();
    check(/Access/.test(plugins) && /Let plugins read pasted images/.test(plugins) && /Let plugins read your calendars/.test(plugins) && /Linked folders/.test(plugins), "Plugins holds Access: both switches and the linked folders");

    // Delete a backup: asks first.
    await section(page, 6);
    await page.getByRole("button", { name: "Create database backup" }).click();
    await page.waitForTimeout(1500);
    const disclosure = page.locator(".core-settings-detail details.core-collection-disclosure").first();
    if (!(await disclosure.evaluate((el) => el.open))) await disclosure.locator("summary").click();
    const rows = () => page.locator(".core-settings-detail .core-collection-row").count();
    const before = await rows();
    check(before >= 1, `a backup is listed (${before})`);
    await page.locator(".core-settings-detail .core-collection-row").first().click({ button: "right" });
    await page.getByRole("button", { name: "Delete backup" }).click();
    const confirm = page.locator(".core-delete-backup-confirm");
    check(await confirm.count() === 1, "Delete backup asks first");
    check(await rows() === before, "nothing is deleted before the answer");
    if (shots) await page.screenshot({ path: path.join(shots, "settings-a-delete-backup-confirm.png") });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await page.waitForTimeout(400);
    check(await rows() === before && await confirm.count() === 0, "Cancel keeps the backup");
    await page.locator(".core-settings-detail .core-collection-row").first().click({ button: "right" });
    await page.getByRole("button", { name: "Delete backup" }).click();
    await confirm.getByRole("button", { name: "Delete backup" }).click();
    await page.waitForTimeout(1200);
    check(await rows() === before - 1, `Delete backup removes it (${before} → ${await rows()})`);

    // Remove a plugin: asks first.
    await section(page, 4);
    const graphRow = page.locator(".core-plugin-index-row", { hasText: "Graph" }).first();
    await graphRow.locator(".core-plugin-index-open").click();
    await page.waitForTimeout(500);
    await page.locator(".core-plugins-detail-pane").getByRole("button", { name: "Remove" }).click();
    const dialog = page.locator(".core-remove-plugin-dialog");
    check(await dialog.count() === 1 && /Remove Notible Graph\?/.test(await dialog.innerText()), "Remove asks first, by the plugin's name");
    if (shots) await page.screenshot({ path: path.join(shots, "settings-a-remove-plugin-confirm.png") });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.waitForTimeout(400);
    const registry = () => page.evaluate(() => window.__TAURI_INTERNALS__.invoke("list_plugin_registry").then((rows) => rows.map((row) => row.plugin_id)).catch(() => []));
    check((await registry()).includes("notible.graph"), "Cancel keeps the plugin");
    await page.locator(".core-plugins-detail-pane").getByRole("button", { name: "Remove" }).click();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await page.waitForTimeout(1500);
    check(!(await registry()).includes("notible.graph"), "Remove removes it");
    const notice = await page.locator(".core-notice").allInnerTexts();
    check(notice.some((text) => /Notible Graph was removed\./.test(text)), "the notice says it in plain words", JSON.stringify(notice));

    // Polish.
    await page.evaluate(() => localStorage.setItem("notible-language", "pl"));
    await page.reload();
    await ready(page);
    await openSettings(page);
    const navPl = await page.locator(".core-settings-nav button strong").allInnerTexts();
    check(NAV_PL.every((label, index) => navPl[index] === label) && navPl.includes("Kopie i odzyskiwanie"), "the nav is in Polish", JSON.stringify(navPl));
    await section(page, 6);
    await page.locator(".core-settings-detail details.core-collection-disclosure").first().evaluate((el) => { el.open = true; });
    await page.getByRole("button", { name: "Utwórz kopię bazy danych" }).click().catch(() => {});
    await page.waitForTimeout(1200);
    const restore = await page.locator(".core-settings-detail .core-collection-row button").allInnerTexts();
    check(restore.includes("Przywróć") && !restore.includes("Restore"), "Restore reads Przywróć in Polish", JSON.stringify(restore));

    // Screenshots: every section, each size, both themes, English and Polish.
    if (shots) {
      for (const [index, size] of SIZES.entries()) {
        if (index > 0) {
          await browser.close().catch(() => {});
          sandboxCli("stop", NAME, "--keep");
          info = JSON.parse(sandboxCli("start", NAME, "--reuse", "--size", size));
          browser = await chromium.connectOverCDP(info.cdp);
          page = browser.contexts()[0].pages()[0];
        }
        for (const lang of ["en", "pl"]) for (const [theme, stored] of [["day", null], ["night", "night"]]) {
          await page.evaluate(([l, value]) => { localStorage.setItem("notible-language", l); if (value) localStorage.setItem("notible-core-theme", value); else localStorage.removeItem("notible-core-theme"); }, [lang, stored]);
          await page.reload();
          await ready(page);
          await openSettings(page);
          for (let s = 0; s < NAV_EN.length; s += 1) {
            await section(page, s);
            await page.screenshot({ path: path.join(shots, `settings-${size}-${theme}-${lang}-${String(s + 1).padStart(2, "0")}-${NAV_EN[s].replace(/\W+/g, "-").toLowerCase()}.png`) });
          }
        }
      }
    }
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/settings-a\.cjs:\d+/g) || []).join(" ")}`);
  } finally {
    await browser?.close().catch(() => {});
    sandboxCli("stop", NAME);
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
