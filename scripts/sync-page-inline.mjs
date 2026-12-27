// SYNC-PAGE (NO-479): copy plugins/shared/sync-page.js and sync-panel.js (NO-460)
// into both Sync plugins between their markers, and the page's Polish into their
// locales/pl.json. The same way as sync-merge-inline.mjs, for the same reason:
// a relative import would break the dev loader and add a file to the package.
// Texts nobody uses any more leave pl.json, as plugin-locale-check.mjs asks.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const BLOCKS = ["sync-page", "sync-panel"];
const open = (name) => `// <${name}>\n`;
const TARGETS = ["plugins/notible-sync", "plugins/notible-sync-simple"];
const read = (path) => readFileSync(root + path, "utf8").replace(/\r\n/g, "\n");
// The same pattern as in plugin-locale-check.mjs, which runs its check on import.
const CALL = /(?:(?<![\w$.])|(?<=i18n\.))tr?\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$\\]*)`)\s*[,)]/g;

export function keysOf(source) {
  return [...new Set([...source.matchAll(CALL)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\\(["'\\])/g, "$1").replace(/\\n/g, "\n")))];
}
export const pageBlock = (name = "sync-page") => read(`plugins/shared/${name}.js`);

export function inlinedPage(text, name = "sync-page") {
  const start = text.indexOf(open(name));
  const end = text.indexOf(`// </${name}>`);
  if (start < 0 || end < start) throw new Error(`${name} markers missing`);
  return text.slice(start + open(name).length, end);
}
export function withPage(text, names = ["sync-page"]) {
  for (const name of names) {
    const start = text.indexOf(open(name)) + open(name).length;
    text = text.slice(0, start) + pageBlock(name) + text.slice(start + inlinedPage(text, name).length);
  }
  return text;
}
/** The plugin's strings with the page's added, less those `main` no longer uses. `also`: keys used elsewhere, such as the manifest's description. */
export function mergedStrings(strings, main, also = []) {
  const used = new Set([...keysOf(main), ...also]);
  const all = { ...strings, ...JSON.parse(read("plugins/shared/sync-page.pl.json")).strings };
  return Object.fromEntries(Object.entries(all).filter(([key]) => used.has(key)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Both first, then write: a missing marker leaves both plugins as they were.
  const results = TARGETS.map((target) => {
    const main = withPage(read(`${target}/main.js`), BLOCKS);
    const locale = JSON.parse(read(`${target}/locales/pl.json`));
    const { description } = JSON.parse(read(`${target}/plugin.json`));
    return [target, main, { ...locale, strings: mergedStrings(locale.strings, main, [description]) }];
  });
  for (const [target, main, locale] of results) {
    writeFileSync(`${root}${target}/main.js`, main);
    writeFileSync(`${root}${target}/locales/pl.json`, `${JSON.stringify(locale, null, 2)}\n`);
    console.log(`inlined into ${target}`);
  }
}
