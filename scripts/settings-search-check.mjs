/**
 * Settings search finds every setting (NO-263).
 *
 * - The index is built from the Settings screens (scripts/settings-index.mjs);
 *   this fails while settings-index.generated.json is stale, so a new setting
 *   cannot ship unsearchable.
 * - Every Settings section has rows; every synonym in settings-keywords.ts
 *   belongs to a row that exists.
 * - The words people use (the NO-232 audit's list and a few more) find their
 *   setting first or near the top, in English and in Polish.
 * - A plugin's schema settings are indexed field by field.
 *
 * node --experimental-strip-types scripts/settings-search-check.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, OUTPUT, serialise } from "./settings-index.mjs";
import { SECTION_KEYWORDS, SETTING_KEYWORDS } from "../src/core/app/settings-keywords.ts";
import { buildCoreRows, buildPluginRows, searchSettings } from "../src/core/app/settings-search.ts";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const app = readFileSync(resolve(root, "src/core/app/CoreOnlyApp.tsx"), "utf8");

const fresh = buildIndex();
let current = "";
try { current = readFileSync(OUTPUT, "utf8").replace(/\r\n/gu, "\n"); } catch { /* missing */ }
assert.equal(current, serialise(fresh), "settings-index.generated.json is out of date: run `npm run settings:index`");

const unionMatch = /type CoreSettingsSection = ([^;]+);/u.exec(app);
assert.ok(unionMatch, "CoreSettingsSection union not found");
const sections = [...unionMatch[1].matchAll(/"([a-z-]+)"/gu)].map((match) => match[1]);
// Sync is drawn by the sync plugin; its rows come from the plugin at run time.
const missing = sections.filter((section) => section !== "sync" && !fresh.some((row) => row.section === section));
assert.deepEqual(missing, [], `these Settings sections have no searchable rows: ${missing.join(", ")}`);
assert.ok(fresh.length >= 50, `only ${fresh.length} settings were read from the screens; the extractor is probably broken`);

const labels = new Set(fresh.map((row) => row.label));
const staleKeys = Object.keys(SETTING_KEYWORDS).filter((label) => !labels.has(label));
assert.deepEqual(staleKeys, [], `settings-keywords.ts has synonyms for rows that no longer exist: ${staleKeys.join(", ")}`);
const staleSections = Object.keys(SECTION_KEYWORDS).filter((section) => !sections.includes(section));
assert.deepEqual(staleSections, [], `settings-keywords.ts names sections that no longer exist: ${staleSections.join(", ")}`);
for (const [key, words] of [...Object.entries(SETTING_KEYWORDS), ...Object.entries(SECTION_KEYWORDS)]) {
  assert.equal(words, words.toLowerCase(), `${key}: synonyms are matched lower-cased, so write them that way`);
}

const NAV = {
  appearance: "Appearance", languages: "Languages", editor: "Editor", hotkeys: "Keyboard shortcuts", plugins: "Plugins",
  sync: "Sync", "ai-cleanup": "AI assistants", recovery: "Backups and recovery", about: "About and updates",
};
const pl = JSON.parse(readFileSync(resolve(root, "locales/pl.json"), "utf8")).strings.app;
const english = (key) => key;
const polish = (key) => (typeof pl[key] === "string" ? pl[key] : key);
const sync = {
  pluginId: "notible.sync", name: "Notible Sync", section: "sync", sectionLabel: "Sync", translate: english,
  settings: [{ id: "sync", title: "Account & sync" }],
};
const typewriter = {
  pluginId: "notible.typewriter", name: "Typewriter", section: "plugins", sectionLabel: "Plugins", translate: english,
  settings: [{ id: "tw", title: "Typewriter", schema: { sections: [{ title: "Page", fields: [{ key: "a4", label: "Show the A4 page line", description: "A thin line where an A4 page ends." }] }] } }],
};

function expectFirst(t, query, label, within = 3, plugins = []) {
  const rows = [...buildCoreRows(fresh, t, (section) => NAV[section] ?? section), ...buildPluginRows(plugins)];
  const hits = searchSettings(rows, query);
  const position = hits.findIndex((row) => row.label === t(label));
  assert.ok(position >= 0 && position < within, `"${query}" should find "${t(label)}" in its first ${within} results; got ${JSON.stringify(hits.slice(0, 5).map((row) => row.label))}`);
}

// The audit's words (NO-232) and the obvious next ones, in English…
for (const [query, label] of [
  ["sound", "Notification sound"], ["zoom", "Interface size"], ["startup", "Launch at startup"], ["code font", "Code font size"],
  ["dark", "Theme"], ["pdf", "Print and PDF"], ["margin", "PDF page margin"], ["spelling", "Check spelling"],
  ["backup", "Backups and recovery"], ["trash", "Trash"], ["update", "Check for updates"], ["mcp", "AI assistants"],
  ["shortcuts", "Keyboard shortcuts"], ["calendar", "Let plugins read your calendars"], ["images", "Let plugins read pasted images"],
  ["linked folders", "Linked folders"], ["nib", "Corner helper"], ["language", "Languages"], ["bug", "Found a bug?"],
]) expectFirst(english, query, label);
// …and in Polish, with and without Polish letters.
for (const [query, label] of [
  ["dźwięk", "Notification sound"], ["dzwiek", "Notification sound"], ["powiększenie", "Interface size"], ["rozmiar interfejsu", "Interface size"],
  ["motyw", "Theme"], ["kopia", "Database backup"], ["kosz", "Trash"], ["pisownia", "Check spelling"], ["skróty", "Keyboard shortcuts"],
  ["aktualizacje", "Check for updates"], ["uruchamianie", "Launch at startup"], ["czcionka kodu", "Code font size"], ["kalendarz", "Let plugins read your calendars"],
]) expectFirst(polish, query, label, 4);
// Plugin settings: a custom panel by its name, a schema field by its label.
expectFirst(english, "sync", "Sync", 2, [sync, typewriter]);
expectFirst(english, "synchronizacja", "Sync", 2, [sync, typewriter]);
expectFirst(english, "a4", "Show the A4 page line", 1, [sync, typewriter]);
expectFirst(english, "typewriter", "Typewriter", 2, [sync, typewriter]);

console.log(`Settings search checks passed: ${sections.length} sections, ${fresh.length} settings from the screens, EN + PL terms, plugin rows.`);
