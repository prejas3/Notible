// Scenario (NO-263): Settings search finds every setting, plugin settings included.
//   npm run sandbox:build   (once, for a fresh debug build)
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/settings-search.cjs
//   SS_SHOTS=<folder> also saves the screens it checks (1440×900 and 1024×700, both themes, EN and PL).
//
// In one sandbox with Notible Sync side-loaded, it checks that:
// - Settings has a search field; "sound", "zoom" and "code font" find their setting first, Enter or a
//   click opens its section and marks the setting, and the search clears;
// - a folded setting (Linked folders) opens unfolded;
// - a built-in plugin's settings ("properties") are found, open that plugin, and its settings come first
//   with "About this plugin" folded;
// - "sync" finds Settings → Sync, one level down, which draws the Sync plugin's own panel; the Sync
//   plugin's details point there;
// - nothing matching says so; Escape clears the search;
// - in Polish, "dźwięk" and "kopia" find their settings, in the Settings search and the sidebar search.
const { execFileSync } = require("node:child_process");
const { readFileSync, mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const NAME = "claude-settings-search";
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.SS_SIZES || "1440x900,1024x700").split(",");
const shots = process.env.SS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

async function ready(page) {
  await page.locator(".core-settings-launcher-main").waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
}
async function openSettings(page) {
  await page.locator(".core-settings-launcher-main").click();
  await page.locator(".core-settings-search input").waitFor({ timeout: 10000 });
}
async function search(page, text) {
  const input = page.locator(".core-settings-search input");
  await input.fill("");
  await input.type(text, { delay: 15 });
  await page.waitForTimeout(250);
  return page.locator(".core-settings-result").evaluateAll((rows) => rows.map((row) => ({ label: row.querySelector("strong")?.textContent.trim(), where: row.querySelector("small")?.textContent.trim() })));
}
const active = (page) => page.locator(".core-settings-nav button.is-active").innerText().then((text) => text.trim()).catch(() => "");
const found = (page) => page.locator(".is-found").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent.trim().slice(0, 60), inView: r.top >= 0 && r.bottom <= innerHeight }; }));

(async () => {
  let info = JSON.parse(sandboxCli("start", NAME, "--size", SIZES[0]));
  let browser;
  try {
    browser = await chromium.connectOverCDP(info.cdp);
    let page = browser.contexts()[0].pages()[0];
    await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke), null, { timeout: 60000 });
    const dir = path.join(repo, "plugins", "notible-sync");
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

    // Core settings: found first, opened and marked.
    let hits = await search(page, "sound");
    check(hits[0]?.label === "Notification sound" && /Appearance/.test(hits[0]?.where), "\"sound\" finds Notification sound first, in Appearance", JSON.stringify(hits.slice(0, 3)));
    check((await page.locator(".core-settings-results h2").innerText()).includes("Results for “sound”"), "the results say what was searched");
    if (shots) await page.screenshot({ path: path.join(shots, "search-sound.png") });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(700);
    check(await active(page) === "Appearance", "Enter opens the first result's section");
    check((await found(page)).some((box) => /Notification sound/.test(box.text) && box.inView), "the setting is marked and in view", JSON.stringify(await found(page)));
    check(await page.locator(".core-settings-search input").inputValue() === "", "opening a result clears the search");
    hits = await search(page, "zoom");
    check(hits[0]?.label === "Interface size", "\"zoom\" finds Interface size first", JSON.stringify(hits.slice(0, 3)));
    hits = await search(page, "code font");
    check(hits[0]?.label === "Code font size", "\"code font\" finds Code font size first", JSON.stringify(hits.slice(0, 3)));
    await page.locator(".core-settings-result").first().click();
    await page.waitForTimeout(800);
    check(await active(page) === "Editor" && (await found(page)).some((box) => /Code font size/.test(box.text) && box.inView), "a click opens Editor at Code font size", JSON.stringify(await found(page)));
    if (shots) await page.screenshot({ path: path.join(shots, "found-code-font.png") });
    hits = await search(page, "linked folders");
    check(hits[0]?.label === "Linked folders", "\"linked folders\" finds the folded Linked folders", JSON.stringify(hits.slice(0, 3)));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    check(await page.locator("details.core-granted-folders").evaluate((el) => el.open).catch(() => false), "a folded setting opens unfolded");

    // A built-in plugin's settings.
    hits = await search(page, "properties");
    const viewsRow = hits.findIndex((row) => row.label === "Properties settings");
    check(viewsRow >= 0 && /Plugins ›/.test(hits[viewsRow].where), "\"properties\" finds Properties settings, under Plugins › its plugin", JSON.stringify(hits.slice(0, 5)));
    await page.locator(".core-settings-result", { hasText: "Properties settings" }).first().click();
    await page.waitForTimeout(1200);
    const pane = await page.locator(".core-plugins-detail-pane").evaluate((el) => {
      const block = el.querySelector(".core-plugin-settings-block");
      const fold = el.querySelector("details.core-plugin-about-fold");
      return { block: block?.querySelector("strong")?.textContent, foldClosed: fold ? !fold.open : null, settingsFirst: Boolean(block && fold && (block.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING)) };
    }).catch((error) => ({ error: error.message }));
    check(pane.block === "Properties settings" && pane.settingsFirst && pane.foldClosed === true, "the plugin opens with its settings first and About this plugin folded", JSON.stringify(pane));
    if (shots) await page.screenshot({ path: path.join(shots, "plugin-settings-first.png") });

    // Sync: one level down.
    check(await page.locator(".core-settings-nav button", { hasText: /^Sync$/ }).count() === 1, "Settings has a Sync entry while a sync plugin runs");
    hits = await search(page, "sync");
    check(hits[0]?.label === "Sync", "\"sync\" finds Sync first", JSON.stringify(hits.slice(0, 4)));
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1200);
    const syncPage = await page.locator(".core-sync-settings").evaluate((el) => ({ text: el.innerText, mounted: el.querySelector(".core-plugin-settings-block")?.children.length ?? 0 })).catch(() => ({ text: "", mounted: 0 }));
    check(await active(page) === "Sync" && /From the .*Sync plugin/.test(syncPage.text) && syncPage.mounted >= 2, "Sync opens one level down with the plugin's own panel", JSON.stringify({ active: await active(page), mounted: syncPage.mounted }));
    if (shots) await page.screenshot({ path: path.join(shots, "sync-page.png") });
    await page.locator(".core-sync-settings .core-inline-link").first().click();
    await page.waitForTimeout(1000);
    const syncDetail = await page.locator(".core-plugins-detail-pane").innerText().catch(() => "");
    check(/Its settings have their own page\./.test(syncDetail), "Sync's plugin details point to the Sync page instead of drawing its panel twice");
    await page.locator(".core-plugins-detail-pane .core-inline-link", { hasText: "Open Sync settings" }).click();
    await page.waitForTimeout(600);
    check(await active(page) === "Sync", "Open Sync settings goes back to Sync");

    // Nothing, Escape.
    hits = await search(page, "zebra xylophone");
    check(hits.length === 0 && /Nothing in Settings matches/.test(await page.locator(".core-settings-results").innerText()), "nothing matching says so");
    await page.locator(".core-settings-search input").press("Escape");
    await page.waitForTimeout(250);
    check(await page.locator(".core-settings-search input").inputValue() === "" && await page.locator(".core-settings-results").count() === 0, "Escape clears the search and brings the section back");

    // Polish.
    await page.evaluate(() => localStorage.setItem("notible-language", "pl"));
    await page.reload();
    await ready(page);
    await openSettings(page);
    hits = await search(page, "dźwięk");
    check(hits[0]?.label === "Dźwięk powiadomień", "PL: \"dźwięk\" finds Dźwięk powiadomień first", JSON.stringify(hits.slice(0, 3)));
    hits = await search(page, "dzwiek");
    check(hits[0]?.label === "Dźwięk powiadomień", "PL: without Polish letters too");
    hits = await search(page, "kopia");
    check(hits.some((row) => row.label === "Kopia bazy danych"), "PL: \"kopia\" finds Kopia bazy danych", JSON.stringify(hits.slice(0, 4)));
    hits = await search(page, "synchronizacja");
    check(hits[0]?.label === "Synchronizacja", "PL: \"synchronizacja\" finds the Sync page first", JSON.stringify(hits.slice(0, 3)));
    if (shots) await page.screenshot({ path: path.join(shots, "search-pl.png") });
    await page.locator(".core-settings-search input").fill("");
    // The sidebar search uses the same index.
    await page.locator(".core-search-action").click();
    await page.waitForTimeout(300);
    await page.keyboard.type("dźwięk", { delay: 20 });
    await page.waitForTimeout(600);
    const sidebar = await page.locator(".core-search-setting strong").allInnerTexts();
    check(sidebar[0] === "Dźwięk powiadomień", "PL: the sidebar search finds the same setting", JSON.stringify(sidebar));
    await page.keyboard.press("Escape");

    // Screenshots of the results at each size, theme and language.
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
          await search(page, lang === "pl" ? "synchronizacja" : "sync");
          await page.screenshot({ path: path.join(shots, `search-${size}-${theme}-${lang}.png`) });
          await page.keyboard.press("Enter");
          await page.waitForTimeout(1000);
          await page.screenshot({ path: path.join(shots, `sync-${size}-${theme}-${lang}.png`) });
        }
      }
    }
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/settings-search\.cjs:\d+/g) || []).join(" ")}`);
  } finally {
    await browser?.close().catch(() => {});
    sandboxCli("stop", NAME);
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
