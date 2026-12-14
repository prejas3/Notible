/**
 * Builds Settings search's index from the Settings screens themselves (NO-263).
 *
 * Every row a person sees in Settings is a `<label>` (with its `<small>` hint),
 * a `<strong>` action title (with its `<p>`), an `<h3>` group heading or a
 * folded `<summary>`. This reads those out of each `settingsSection === "…"`
 * block of CoreOnlyApp.tsx and out of the panel components a block renders
 * (CoreLanguagesPanel, McpCleanupPanel → McpClientSetup, CoreUpdateSection,
 * PluginHotkeySettings, GrantedFolderSettings…), following their imports. A new
 * setting is therefore searchable as soon as it is on screen: run
 * `npm run settings:index`, and `npm test` fails while the file is stale.
 *
 * Synonyms people type that are not on screen ("zoom", "dźwięk") live in
 * src/core/app/settings-keywords.ts, keyed by the row's label.
 *
 *   node scripts/settings-index.mjs          write src/core/app/settings-index.generated.json
 *   node scripts/settings-index.mjs --check  exit 1 when the file is out of date
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const APP = resolve(root, "src/core/app/CoreOnlyApp.tsx");
export const OUTPUT = resolve(root, "src/core/app/settings-index.generated.json");

const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;
const TOKEN = new RegExp([
  String.raw`<h3[^>]*>\{t\(${STRING}`,                                             // 1 group
  String.raw`<summary[^>]*>\{t\(${STRING}`,                                        // 2 folded group
  String.raw`<label(?:\s+htmlFor="([^"]+)")?[^>]*>\{t\(${STRING}\)\}</label>`,       // 3 anchor, 4 label
  String.raw`<strong>\{(?:[^{}]*?&& )?t\(${STRING}\)`,                              // 5 action title
  String.raw`<([A-Z][A-Za-z0-9]+)[\s/>]`,                                          // 6 component
].join("|"), "gu");
const HINT = new RegExp(String.raw`^[\s\S]{0,260}?<(?:small|p)[^>]*>\{t\(${STRING}`, "u");

/** On screen, but not something anyone looks for: a state word, a fold toggle, a missing-feature note. */
const SKIP = new Set(["Never", "Show all", "Not available here", "Available", "Installed"]);
const PLUGIN_DRAWN = new Set(["PluginSettingsBlocks", "PluginSettingsSurface", "PluginSettingsForm", "PluginDomMount"]);
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/gu, "\n");
const unescape = (text) => text.replace(/\\(.)/gu, "$1");
/** "Linked folders ({count})" → "Linked folders": a placeholder is not something anyone types. */
const plain = (text) => unescape(text).replace(/\s*\([^()]*\{[^}]+\}[^()]*\)/gu, "").replace(/\{[^}]+\}/gu, "").trim();

/** Component name → its source text, from the `import { … } from "./X.tsx"` lines of a file. */
function components(file, text) {
  const found = new Map();
  for (const match of text.matchAll(/^import\s+\{([^}]+)\}\s+from\s+"(\.\/[^"]+\.tsx)";/gmu)) {
    const target = resolve(dirname(file), match[2]);
    for (const name of match[1].split(",").map((part) => part.trim().split(/\s+as\s+/u).pop()).filter(Boolean)) {
      found.set(name, target);
    }
  }
  return found;
}

/** The body of `export function Name(` in a file, up to the next top-level function. */
function body(file, name) {
  const text = read(file);
  const start = text.search(new RegExp(String.raw`^export (?:default )?function ${name}\(`, "mu"));
  if (start < 0) return null;
  const rest = text.slice(start + 1);
  const next = rest.search(/^(?:export )?(?:default )?function \w+\(/mu);
  return { text: next < 0 ? text.slice(start) : text.slice(start, start + 1 + next), imports: components(file, text), file };
}

function extract(block, section, imports, rows, seen, depth) {
  let group = "";
  for (const match of block.matchAll(TOKEN)) {
    const after = block.slice(match.index + match[0].length);
    if (match[1] !== undefined) { group = plain(match[1]); rows.push({ section, group: "", label: group, hint: "" }); continue; }
    if (match[2] !== undefined) { const label = plain(match[2]); if (label) rows.push({ section, group, label, hint: "" }); continue; }
    if (match[4] !== undefined || match[5] !== undefined) {
      const label = plain(match[4] ?? match[5]);
      const hint = HINT.exec(after.split(/<label|<strong>|<h3/u)[0])?.[1];
      if (label) rows.push({ section, group, label, hint: hint ? plain(hint) : "", ...(match[3] ? { anchor: match[3] } : {}) });
      continue;
    }
    const name = match[6];
    const file = imports.get(name);
    // Plugin-drawn panels are indexed from their registrations at run time, not from Core source.
    if (!file || PLUGIN_DRAWN.has(name) || depth > 2 || seen.has(`${section}:${name}`)) continue;
    seen.add(`${section}:${name}`);
    const found = body(file, name);
    if (found) extract(found.text, section, found.imports, rows, seen, depth + 1);
  }
}

export function buildIndex() {
  const text = read(APP);
  const start = text.indexOf("{section === \"settings\" && <section");
  if (start < 0) throw new Error("the Settings screen was not found in CoreOnlyApp.tsx");
  const end = text.indexOf("\n        </section>}", start);
  const shell = text.slice(start, end < 0 ? undefined : end);
  const imports = components(APP, text);
  const markers = [...shell.matchAll(/settingsSection === "([a-z-]+)" &&/gu)];
  const rows = [];
  const seen = new Set();
  markers.forEach((marker, index) => {
    const block = shell.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? shell.length);
    extract(block, marker[1], imports, rows, seen, 0);
  });
  // One row per section and label: the same words twice in a section are one thing to find.
  const unique = new Map();
  for (const row of rows) {
    const key = `${row.section}\u0000${row.label}`;
    if (!unique.has(key)) unique.set(key, row);
    else if (!unique.get(key).hint && row.hint) unique.set(key, { ...unique.get(key), hint: row.hint });
  }
  return [...unique.values()].filter((row) => !SKIP.has(row.label));
}

export const serialise = (rows) => `${JSON.stringify(rows, null, 2)}\n`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const next = serialise(buildIndex());
  if (process.argv.includes("--check")) {
    let current = "";
    try { current = read(OUTPUT); } catch { /* missing */ }
    if (current !== next) {
      console.error("settings-index: src/core/app/settings-index.generated.json is out of date. Run `npm run settings:index`.");
      process.exit(1);
    }
    console.log(`settings-index: up to date (${JSON.parse(next).length} rows)`);
  } else {
    writeFileSync(OUTPUT, next);
    console.log(`settings-index: wrote ${JSON.parse(next).length} rows`);
  }
}
