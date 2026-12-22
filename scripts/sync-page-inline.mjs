// SYNC-PAGE (NO-479): copy plugins/shared/sync-page.js into both Sync plugins
// between their "// <sync-page>" markers, and its Polish into their
// locales/pl.json. The same way as sync-merge-inline.mjs, for the same reason:
// a relative import would break the dev loader and add a file to the package.
// Texts nobody uses any more leave pl.json, as plugin-locale-check.mjs asks.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const OPEN = "// <sync-page>\n";
const CLOSE = "// </sync-page>";
const TARGETS = ["plugins/notible-sync", "plugins/notible-sync-simple"];
const read = (path) => readFileSync(root + path, "utf8").replace(/\r\n/g, "\n");
// The same pattern as in plugin-locale-check.mjs, which runs its check on import.
const CALL = /(?:(?<![\w$.])|(?<=i18n\.))tr?\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$\\]*)`)\s*[,)]/g;

export function keysOf(source) {
  return [...new Set([...source.matchAll(CALL)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\\(["'\\])/g, "$1").replace(/\\n/g, "\n")))];
}
export const pageBlock = () => read("plugins/shared/sync-page.js");

export function inlinedPage(text) {
  const start = text.indexOf(OPEN);
  const end = text.indexOf(CLOSE);
  if (start < 0 || end < start) throw new Error("sync-page markers missing");
  return text.slice(start + OPEN.length, end);
}
export function withPage(text) {
  const start = text.indexOf(OPEN) + OPEN.length;
  return text.slice(0, start) + pageBlock() + text.slice(start + inlinedPage(text).length);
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
    const main = withPage(read(`${target}/main.js`));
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
