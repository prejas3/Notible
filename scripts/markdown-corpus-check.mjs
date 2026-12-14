// NO-245 MARKDOWN-CORPUS: one golden corpus (tests/markdown-corpus) keeps the
// Markdown converters in step. This script checks the JavaScript paths:
// Core's coreDocument (read, save), export and import (coreMarkdownTransfer),
// the editor (render -> serialise -> save, in jsdom) and the MCP server
// (mcp-server/lib.js, over core-document.js built from Core since NO-251). The Rust paths (db.rs markdown_to_tiptap and
// markdown_from_legacy_doc) read the same files in `cargo test`
// (markdown_corpus_* in db.rs).
//
// flat/<name>.md        Markdown as exported, imported and shown to MCP.
// flat/<name>.doc.json  the stored flat document for it (generated, reviewed).
// flat/<name>.html      the editor's HTML for it (generated, reviewed).
// stored/<name>.json    a document an older version or another editor stored.
// stored/<name>.md      the Markdown every reader must show for it.
//
// `--write` regenerates the .doc.json and .html goldens from Core; review the
// diff before committing it.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadEditorModules, repoRoot } from "./editor-modules.mjs";

const write = process.argv.includes("--write");
const corpus = join(repoRoot, "tests/markdown-corpus");
const core = await loadEditorModules({
  "src/core/app/CoreMarkdownEditor.tsx": ["renderCoreMarkdown", "markdownFromCoreHtml", "documentWithEditorLayout"],
  "src/core/app/coreDocument.ts": ["documentFromText", "textFromDocument", "parseFlatDocument"],
  "src/core/app/coreMarkdownTransfer.ts": ["objectToMarkdown", "parseMarkdownTransfer"],
});
const mcp = await import(pathToFileURL(join(repoRoot, "mcp-server/lib.js")).href);

const read = (path) => readFileSync(path, "utf8");
const names = (dir, ext) => readdirSync(join(corpus, dir)).filter((file) => file.endsWith(ext)).map((file) => file.slice(0, -ext.length)).sort();
const failures = [];
const expectSame = (label, actual, expected) => {
  if (actual !== expected) failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
};
const noteFile = (content) => ({ type: "note", title: "Corpus", content, props: "{}" });
// The editor text with its layout markers taken off, as export writes it.
const shown = (stored) => core.textFromDocument(stored).replace(/^\u200b{1,2}/gmu, "");
const editorHtml = (stored) => core.renderCoreMarkdown(core.textFromDocument(stored));
function savedUntouched(stored) {
  const host = document.createElement("div");
  host.innerHTML = editorHtml(stored);
  return core.documentWithEditorLayout(host, core.markdownFromCoreHtml(host), true, stored);
}

const flat = names("flat", ".md");
for (const name of flat) {
  const md = read(join(corpus, "flat", `${name}.md`));
  assert.ok(!md.includes("\r"), `${name}.md has CR line endings: check .gitattributes`);
  const docPath = join(corpus, "flat", `${name}.doc.json`);
  const htmlPath = join(corpus, "flat", `${name}.html`);
  const imported = core.documentFromText(core.parseMarkdownTransfer(`# Corpus\n\n${md}`, "x").body, true);
  if (write || !existsSync(docPath)) writeFileSync(docPath, imported + "\n");
  const doc = read(docPath).trimEnd();
  if (write || !existsSync(htmlPath)) writeFileSync(htmlPath, editorHtml(doc) + "\n");
  const html = read(htmlPath).trimEnd();

  // Core
  expectSame(`flat/${name}: Core import (.md -> stored)`, imported, doc);
  expectSame(`flat/${name}: Core export (stored -> .md)`, core.objectToMarkdown(noteFile(doc)), `# Corpus\n\n${md}`);
  expectSame(`flat/${name}: Core read (editor text, markers off)`, shown(doc), md);
  // Editor
  expectSame(`flat/${name}: editor HTML`, editorHtml(doc), html);
  expectSame(`flat/${name}: editor save of the untouched note`, savedUntouched(doc), doc);
  // MCP server (lib.js wrappers over core-document.js)
  expectSame(`flat/${name}: MCP read (stored -> .md)`, mcp.tiptapToText(doc), md);
  expectSame(`flat/${name}: MCP write of new text (.md -> stored)`, mcp.documentFromMcpText(md), doc);
  expectSame(`flat/${name}: MCP write of unchanged text`, mcp.documentFromMcpText(md, doc), doc);
}

const stored = names("stored", ".json");
for (const name of stored) {
  const doc = read(join(corpus, "stored", `${name}.json`)).trimEnd();
  const md = read(join(corpus, "stored", `${name}.md`));
  expectSame(`stored/${name}: Core read (editor text, markers off)`, shown(doc), md);
  expectSame(`stored/${name}: MCP read`, mcp.tiptapToText(doc), md);
  expectSame(`stored/${name}: MCP write of unchanged text`, mcp.documentFromMcpText(mcp.tiptapToText(doc), doc), doc);
  if (core.parseFlatDocument(doc)) {
    // Flat documents with older layout markers: export shows them as plain
    // Markdown, and the editor saves them byte for byte when untouched.
    expectSame(`stored/${name}: Core export`, core.objectToMarkdown(noteFile(doc)), `# Corpus\n\n${md}`);
    expectSame(`stored/${name}: editor save of the untouched note`, savedUntouched(doc), doc);
  }
}

assert.ok(flat.length >= 20 && stored.length >= 5, "markdown corpus is missing cases");
assert.deepEqual(failures, [], `Markdown converters disagree with the corpus:\n${failures.join("\n")}`);
console.log(`markdown-corpus-check: ${flat.length} flat and ${stored.length} stored cases agree across Core, editor, export/import and MCP${write ? " (goldens written)" : ""}`);
