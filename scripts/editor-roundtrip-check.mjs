// NO-244 EDITOR-ROUNDTRIP: every Markdown construct the editor supports comes
// back unchanged through renderCoreMarkdown -> DOM -> markdownFromCoreHtml,
// and an untouched note saves its stored bytes unchanged
// (documentWithEditorLayout). Runs in jsdom; the editor module is bundled with
// esbuild and the desktop-only imports are stubbed.
import assert from "node:assert/strict";
import { loadEditorModules } from "./editor-modules.mjs";

const editor = await loadEditorModules({
  "src/core/app/CoreMarkdownEditor.tsx": ["renderCoreMarkdown", "markdownFromCoreHtml", "documentWithEditorLayout"],
  "src/core/app/coreDocument.ts": ["documentFromText", "textFromDocument"],
});

const { renderCoreMarkdown, markdownFromCoreHtml, documentWithEditorLayout, documentFromText, textFromDocument } = editor;

// NO-347: use the actual MCP conversion, then inspect the editor's DOM.
{
  const { documentFromMcpText, tiptapToText } = await import("../mcp-server/lib.js");
  const source = ["---", "reportit: template", "---", "  ## Trail", "- [[Meadow]]", "  - Child",
    "    - Leaf", "- [[River]]", "| A | B |", "| --- | --- |", "| C | D |", "```txt", "  - code", "```"].join("\n");
  const stored = documentFromMcpText(source);
  const host = document.createElement("div");
  host.innerHTML = renderCoreMarkdown(textFromDocument(stored));
  assert.equal(host.querySelector("h2")?.textContent, "Trail");
  assert.deepEqual([...host.querySelectorAll("li")].map(li => li.dataset.indent), [undefined, "1", "2", undefined]);
  assert.equal(host.querySelectorAll("li .core-md-wikilink").length, 2);
  assert.equal(host.querySelector("td")?.textContent, "C");
  assert.equal(host.querySelector("pre code")?.textContent, "  - code");
  assert.equal(tiptapToText(documentWithEditorLayout(host, source, true, stored)), source);
}

function roundTrip(markdown, options = {}) {
  const host = document.createElement("div");
  host.innerHTML = renderCoreMarkdown(markdown, options);
  return markdownFromCoreHtml(host);
}

// Each construct alone, then all of them in one note. The live editor's
// Markdown has no blank separator lines (the DOM does not hold them; saving
// keeps the stored ones through source ranges, checked below), so these are
// written in that form and must come back identical.
const constructs = {
  "paragraph": "Plain words",
  "headings": "# One\n## Two\n### Three\n#### Four\n##### Five\n###### Six",
  "inline marks": "**bold** *italic* __under__ ~~strike~~ ==mark== `code` ==green:pen==",
  "bullet list": "- one\n- two\n- three",
  "nested list": "- parent\n\t- child\n\t\t- grandchild\n- next",
  "numbered list": "1. one\n2. two\n3. three",
  "checklist": "- [ ] open\n- [x] done",
  "numbered from 3 (after another list kind)": "3. three\n4. four",
  "quote": "> quoted line\n> second line",
  "code fence with language": "```ts\nconst a = 1;\n\nconst b = 2;\n```",
  "code fence without language": "```\nplain code\n```",
  "table": "| A | B |\n| --- | --- |\n| x | y |",
  "table with escaped pipe": "| A | B |\n| --- | --- |\n| x \\| y | `z` |",
  "image": "![alt text](notible-media://abc.png)",
  "link": "See [docs](https://example.org/a_b_c) now",
  "bare url": "Visit https://example.org/x_y_z today",
  "wikilink": "Go to [[Other note]] and [[Target|Alias]]",
  "footnote": "Claim[^1]\n[^1]: The source.",
  "divider": "Above\n---\nBelow",
  "columns": "::: columns\nLeft side\nRight side\n:::",
  "literal markdown punctuation": "Not \\*italic\\* here",
};
const failures = [];
for (const [label, markdown] of Object.entries(constructs)) {
  const back = roundTrip(markdown);
  if (back !== markdown) failures.push(`${label}: ${JSON.stringify(markdown)} -> ${JSON.stringify(back)}`);
}
const everything = Object.values(constructs).join("\n");
const everythingBack = roundTrip(everything);
if (everythingBack !== everything) failures.push(`all constructs in one note changed (${everything.length} -> ${everythingBack.length} chars)`);

// Typewriter's prose profile: dialogue dashes stay text, not bullets.
const dialogue = "- Who's there?\n- Nobody.";
const dialogueBack = roundTrip(dialogue, { dashList: false });
if (dialogueBack !== dialogue) failures.push(`Typewriter dash lines: ${JSON.stringify(dialogue)} -> ${JSON.stringify(dialogueBack)}`);

// Blank-separated text settles after one pass and stays settled.
for (const markdown of ["First\n\nSecond", Object.values(constructs).join("\n\n")]) {
  const once = roundTrip(markdown);
  if (roundTrip(once) !== once) failures.push(`round trip is not stable for ${JSON.stringify(markdown.slice(0, 40))}`);
}

// An untouched note saves its stored document byte for byte, empty and literal lines included.
for (const [label, markdown] of Object.entries({ ...constructs, everything, "empty lines": "One\n\n\n\nTwo", "literal line": "\\# not a heading" })) {
  const stored = documentFromText(markdown);
  const host = document.createElement("div");
  host.innerHTML = renderCoreMarkdown(textFromDocument(stored));
  const saved = documentWithEditorLayout(host, textFromDocument(stored), true, stored);
  if (saved !== stored) failures.push(`save of untouched ${label} changed its bytes`);
}

// Editing one block keeps every other stored line, blank ones included.
{
  const stored = documentFromText("First\n\nSecond\n\n\nThird\n\n- a\n- b");
  const host = document.createElement("div");
  host.innerHTML = renderCoreMarkdown(textFromDocument(stored));
  const second = Array.from(host.querySelectorAll("p")).find((p) => p.textContent === "Second");
  second.textContent = "Second edited";
  const saved = documentWithEditorLayout(host, markdownFromCoreHtml(host), true, stored);
  const text = textFromDocument(saved);
  if (text !== "First\n\nSecond edited\n\n\nThird\n\n- a\n- b") failures.push(`one-block edit changed other lines: ${JSON.stringify(text)}`);
}

assert.deepEqual(failures, [], `Editor round trip changed text:\n${failures.join("\n")}`);
console.log(`editor-roundtrip-check: ${Object.keys(constructs).length + 2} round trips and untouched saves OK`);
