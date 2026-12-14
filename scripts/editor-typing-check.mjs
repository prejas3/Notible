// NO-247 BLOCK-CACHE + TRAILING-BLANK: the live editor's cached serialiser
// gives exactly what a full serialise gives, after any kind of DOM change, and
// an untouched note with an extra empty line at its end saves unchanged.
// Runs in jsdom (editor-modules.mjs).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEditorModules, repoRoot } from "./editor-modules.mjs";

const { renderCoreMarkdown, markdownFromCoreHtml, trackBlockMarkdown, markdownOffsetAt, documentWithEditorLayout, documentFromText } = await loadEditorModules({
  "src/core/app/CoreMarkdownEditor.tsx": ["renderCoreMarkdown", "markdownFromCoreHtml", "trackBlockMarkdown", "markdownOffsetAt", "documentWithEditorLayout"],
  "src/core/app/coreDocument.ts": ["documentFromText"],
});

const corpusDir = join(repoRoot, "tests/markdown-corpus/flat");
const corpus = readdirSync(corpusDir).filter((file) => file.endsWith(".md")).map((file) => readFileSync(join(corpusDir, file), "utf8").replace(/\r\n/gu, "\n").trimEnd());
const note = [
  ...corpus,
  "![picture](media/0123456789abcdef0123456789abcdef.png)",
  "Text beside the picture",
  "- one\n\t- two\n1. first\n2. second",
].join("\n");

// Deterministic pseudo-random sequence, so a failure reproduces.
let seed = 247;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (items) => items[Math.floor(random() * items.length)];

// A clone, not innerHTML: re-parsing would merge adjacent text nodes.
const fresh = (root) => markdownFromCoreHtml(root.cloneNode(true));

const edits = {
  typeInText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    if (!texts.length) return;
    const text = pick(texts);
    const at = Math.floor(random() * (text.data.length + 1));
    text.insertData(at, pick(["z", " ", "**", "\t", "x y"]));
  },
  deleteText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.data.length) texts.push(walker.currentNode);
    if (texts.length) pick(texts).deleteData(0, 1);
  },
  newParagraph(root) {
    const paragraph = document.createElement("p");
    paragraph.textContent = pick(["new line", "", "​", "# not a heading"]);
    const blocks = Array.from(root.children);
    if (blocks.length) pick(blocks).after(paragraph); else root.append(paragraph);
  },
  removeBlock(root) {
    const blocks = Array.from(root.children);
    if (blocks.length > 2) pick(blocks).remove();
  },
  moveBlock(root) {
    const blocks = Array.from(root.children);
    if (blocks.length > 2) pick(blocks).before(pick(blocks));
  },
  indentItem(root) {
    const items = Array.from(root.querySelectorAll("li"));
    if (items.length) pick(items).setAttribute("data-indent", String(Math.floor(random() * 3)));
  },
  toggleTask(root) {
    const items = Array.from(root.querySelectorAll("li"));
    if (items.length) { const item = pick(items); item.dataset.task = "true"; item.dataset.checked = String(random() > 0.5); }
  },
  wrapBold(root) {
    const paragraphs = Array.from(root.querySelectorAll("p"));
    const paragraph = paragraphs.length ? pick(paragraphs) : null;
    if (!paragraph?.firstChild) return;
    const strong = document.createElement("strong");
    paragraph.firstChild.before(strong);
    strong.append(strong.nextSibling);
  },
  codeLanguage(root) {
    const blocks = Array.from(root.querySelectorAll("pre"));
    if (blocks.length) pick(blocks).dataset.lang = pick(["", "ts", "python"]);
  },
  bareText(root) {
    root.append(document.createTextNode(pick(["typed under root", "  "])));
  },
  rebuild(root) {
    root.innerHTML = renderCoreMarkdown(fresh(root));
  },
};

const failures = [];
const root = document.createElement("div");
document.body.append(root);
root.innerHTML = renderCoreMarkdown(note);
const stop = trackBlockMarkdown(root);
assert.equal(markdownFromCoreHtml(root), fresh(root), "first read");
for (let step = 0; step < 3000 && failures.length < 5; step += 1) {
  const name = pick(Object.keys(edits));
  edits[name](root);
  // Some reads happen after the browser delivered the records to the observer
  // callback, some before: both must invalidate.
  if (random() > 0.5) await Promise.resolve();
  const cached = markdownFromCoreHtml(root);
  const expected = fresh(root);
  if (cached !== expected) failures.push(`step ${step} (${name}): cached serialise differs from a full one`);
  // Offsets read the same cached lines.
  const blocks = Array.from(root.children);
  if (blocks.length) {
    const block = pick(blocks);
    const copy = root.cloneNode(true);
    const index = Array.from(root.childNodes).indexOf(block);
    if (markdownOffsetAt(root, block, 0) !== markdownOffsetAt(copy, copy.childNodes[index], 0)) failures.push(`step ${step} (${name}): cached offset differs`);
  }
}
stop();
root.remove();

// TRAILING-BLANK: the editor's helper line under a last code block or table is not saved.
for (const markdown of ["Intro\n```ts\nconst a = 1;\n```", "| A | B |\n| --- | --- |\n| x | y |", "Ends in text"]) {
  const persisted = documentFromText(markdown);
  const editor = document.createElement("div");
  editor.innerHTML = renderCoreMarkdown(markdown);
  const helper = document.createElement("p");
  helper.textContent = "​";
  editor.append(helper);
  const saved = documentWithEditorLayout(editor, markdownFromCoreHtml(editor), true, persisted);
  if (saved !== persisted) failures.push(`trailing helper line saved for ${JSON.stringify(markdown)}`);
}
// Blank lines that were stored stay stored.
{
  const markdown = "Text\n\n​";
  const persisted = documentFromText("Text\n​\n​");
  const editor = document.createElement("div");
  editor.innerHTML = renderCoreMarkdown("Text\n​\n​");
  const saved = documentWithEditorLayout(editor, markdownFromCoreHtml(editor), true, persisted);
  if (saved !== persisted) failures.push(`stored trailing blank lines changed (${markdown.length})`);
}

if (failures.length) {
  console.error(failures.join("\n"));
  console.error("editor-typing-check FAILED");
  process.exit(1);
}
console.log("editor-typing-check: 3000 random edits serialise the same cached and in full; trailing helper line not saved");
