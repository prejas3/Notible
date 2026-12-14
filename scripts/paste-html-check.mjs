// NO-246 PASTE-HTML: clipboard HTML from Word, web pages, Google Docs, Excel
// and VS Code converts to the Markdown the editor stores. Runs the editor's
// own markdownFromPastedHtml in jsdom (editor-modules.mjs); the same corpus
// also runs through the live paste handler in editor-behaviour.cjs.
import assert from "node:assert/strict";
import { loadEditorModules } from "./editor-modules.mjs";

const { markdownFromPastedHtml } = await loadEditorModules({
  "src/core/app/CoreMarkdownEditor.tsx": ["markdownFromPastedHtml"],
});

const wordItem = (level, marker, text, indent = "") =>
  `<p class=MsoListParagraphCxSpMiddle style='${indent}text-indent:-18.0pt;mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>${text}</p>`;
const word = (body) => `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><body><!--StartFragment-->${body}<!--EndFragment--></body></html>`;

const cases = {
  "Word: mso-list bullets become a nested list": [
    word(wordItem(1, "·", "First bullet") + wordItem(2, "o", "Nested bullet", "margin-left:72.0pt;") + wordItem(1, "·", "Second bullet")),
    "- First bullet\n\t- Nested bullet\n- Second bullet",
  ],
  "Word: a numbered list stays numbered, a nested bullet stays nested": [
    word(wordItem(1, "1.", "One") + wordItem(2, "o", "Under one") + wordItem(1, "2.", "Two")),
    "1. One\n\t- Under one\n2. Two",
  ],
  "Word: a paragraph between two lists keeps them apart": [
    word(wordItem(1, "·", "A") + "<p class=MsoNormal>Between</p>" + wordItem(1, "·", "B")),
    "- A\nBetween\n- B",
  ],
  "Word: a Heading 1 stays a heading": [
    word(`<h1><span lang=EN-GB>Word heading<o:p></o:p></span></h1><p class=MsoNormal>Body <b>bold</b> text.<o:p></o:p></p>`),
    "# Word heading\nBody **bold** text.",
  ],
  "web: a nested list keeps its nesting": [
    `<ul><li>a</li><li>b<ul><li>b1</li><li>b2</li></ul></li><li>c</li></ul>`,
    "- a\n- b\n\t- b1\n\t- b2\n- c",
  ],
  "web: a list directly inside a list is nested too": [
    `<ul><li>a</li><ul><li>a1<ul><li>a1x</li></ul></li></ul><li>b</li></ul>`,
    "- a\n\t- a1\n\t\t- a1x\n- b",
  ],
  "web: a numbered list with nested bullets keeps counting": [
    `<ol start="3"><li>three<ul><li>detail</li></ul></li><li>four</li></ol>`,
    "3. three\n\t- detail\n4. four",
  ],
  "web: a remote image keeps its address and alt text": [
    `<p>Before</p><img src="https://example.org/picture.png" alt="A picture"><p>After</p>`,
    "Before\n![A picture](https://example.org/picture.png)\nAfter",
  ],
  "web: an image address with spaces and brackets stays one target": [
    `<p><img src="https://example.org/a (1) b.png" alt="Shot [x]"></p>`,
    "![Shot \\[x\\]](https://example.org/a%20%281%29%20b.png)",
  ],
  "web: an inline image without an address is left out": [
    `<p>Text <b>bold</b> <img src="data:image/png;base64,AAAA" alt="x"></p>`,
    "Text **bold**",
  ],
  "Google Docs: heading, list and bold survive": [
    `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c"><h2 dir="ltr" style="line-height:1.38;margin-top:18pt"><span style="font-size:16pt;font-weight:400">Docs heading</span></h2><ul style="margin-top:0;margin-bottom:0;"><li dir="ltr" style="list-style-type:disc;"><p dir="ltr" role="presentation"><span style="font-weight:400">Docs item</span></p></li></ul><p dir="ltr"><span style="font-weight:700">Bold</span><span style="font-weight:400"> words</span></p></b>`,
    "## Docs heading\n- Docs item\n**Bold** words",
  ],
  "Google Docs: italic text and a nested list": [
    `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-9"><p dir="ltr"><span style="font-style:italic;font-weight:400">Lean</span><span style="font-weight:400"> words</span></p><ul><li dir="ltr" aria-level="1"><p><span>Top</span></p></li><ul><li dir="ltr" aria-level="2"><p><span>Inner</span></p></li></ul></ul></b>`,
    "*Lean* words\n- Top\n\t- Inner",
  ],
  "Excel: cells become a table": [
    `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><!--StartFragment--><table border=0 cellpadding=0 cellspacing=0><tr height=20><td height=20 class=xl65>Name</td><td class=xl65>Count</td></tr><tr height=20><td height=20>Apples</td><td align=right>3</td></tr><!--EndFragment--></table></body></html>`,
    "| Name | Count |\n| --- | --- |\n| Apples | 3 |",
  ],
  // No structure: the caller's plain-text path fences it as code.
  "VS Code: coloured source is left to the code path": [
    `<meta charset='utf-8'><div style="font-family: Consolas;white-space: pre;"><div><span style="color: #569cd6;">function</span><span> f() {</span></div><div><span>  return 1;</span></div><div><span>}</span></div></div>`,
    null,
  ],
};

const failures = [];
for (const [label, [html, expected]] of Object.entries(cases)) {
  try {
    assert.equal(markdownFromPastedHtml(html), expected);
  } catch (error) {
    failures.push(`${label}\n${error.message}`);
  }
}
if (failures.length) {
  console.error(failures.join("\n\n"));
  console.error(`\nPaste HTML check FAILED: ${failures.length} of ${Object.keys(cases).length}`);
  process.exit(1);
}
console.log(`Paste HTML check passed: ${Object.keys(cases).length} cases`);
