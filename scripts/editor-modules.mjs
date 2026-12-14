// Loads the editor's Markdown modules in Node for checks: installs a jsdom
// window as the globals, bundles the given exports with esbuild and stubs
// the desktop-only imports. Used by editor-roundtrip-check (NO-244) and
// markdown-corpus-check (NO-245).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

export const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const stubs = {
  "@tauri-apps/api/core": "export const invoke = async () => { throw new Error('no desktop'); }; export const convertFileSrc = (path) => 'asset://' + path; export const isTauri = () => false;",
  "@tauri-apps/plugin-opener": "export const openUrl = async () => {};",
  "lucide-react": "const icon = () => null; export default new Proxy({}, { get: () => icon }); export const ChevronDown = icon, Ellipsis = icon, Heading2 = icon, Link2 = icon, MoveDiagonal2 = icon, Trash2 = icon;",
};

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  for (const key of ["window", "document", "Node", "Text", "Element", "HTMLElement", "HTMLParagraphElement", "HTMLTableRowElement", "HTMLTableElement", "HTMLImageElement", "HTMLAnchorElement", "HTMLPreElement", "DOMParser", "MutationObserver", "DocumentFragment", "NodeFilter", "Range", "getComputedStyle", "localStorage", "CustomEvent", "Event", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia"]) {
    if (dom.window[key] !== undefined) Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  }
  globalThis.navigator ??= dom.window.navigator;
}

/** `exports` maps a repo-relative module path to the names it should export. */
export async function loadEditorModules(exports) {
  installDom();
  const out = mkdtempSync(join(tmpdir(), "notible-editor-modules-"));
  try {
    const entry = join(out, "entry.ts");
    writeFileSync(entry, Object.entries(exports).map(([path, names]) =>
      `export { ${names.join(", ")} } from ${JSON.stringify(resolve(repoRoot, path).replace(/\\/gu, "/"))};`).join("\n"));
    await build({
      entryPoints: [entry],
      bundle: true,
      format: "esm",
      platform: "neutral",
      mainFields: ["module", "main"],
      outfile: join(out, "editor.mjs"),
      logLevel: "error",
      jsx: "automatic",
      loader: { ".css": "empty", ".svg": "text" },
      define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
      plugins: [{
        name: "stubs",
        setup(context) {
          context.onResolve({ filter: /^lucide-react$/ }, (args) => ({ path: args.path, namespace: "stub" }));
          context.onResolve({ filter: /^@tauri-apps\// }, (args) => ({ path: args.path, namespace: "stub" }));
          context.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path] ?? "export default {}; export const invoke = async () => { throw new Error('no desktop'); }; export const listen = async () => () => {};", loader: "js" }));
        },
      }],
    });
    return await import(pathToFileURL(join(out, "editor.mjs")).href);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
