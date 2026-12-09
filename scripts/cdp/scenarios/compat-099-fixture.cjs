// 0.99.0 (4d705b9) documentFromText stored one paragraph per Markdown line.
const legacyMarkdown = [
  "# Nagłówek", "## Drugi", "### Trzeci", "",
  "Zażółć gęślą jaźń. snake_case_id and 2*3*4.",
  "See https://example.org/a_b_c and ![image](https://example.org/image.png).",
  "", "- Punkt ![nested](https://example.org/nested.png)", "- [x] Gotowe",
  "", "| Name | Qty |", "| --- | --- |", "| Milk | 1 |",
  "", "```js", "const value = 'a_b';", "```",
  "", "```mermaid", "graph TD", "A --> B", "```",
  "", "> Cytat", "", "Koniec", "", "",
].join("\n");

function document099(markdown) {
  return JSON.stringify({ type: "doc", content: markdown.split("\n").map((text) => text
    ? { type: "paragraph", content: [{ type: "text", text }] }
    : { type: "paragraph" }) });
}

const legacyLayoutMarkdown = "\u200b\u200b\\*\\*raw\\*\\*\n\u200b\nAfter";
const currentLayoutDocument = JSON.stringify({ type: "doc", content: [
  { type: "paragraph", attrs: { notibleLayout: "literal" }, content: [{ type: "text", text: "**raw**" }] },
  { type: "paragraph", attrs: { notibleLayout: "empty" } },
  { type: "paragraph", content: [{ type: "text", text: "After" }] },
] });

module.exports = { legacyMarkdown, document099, legacyLayoutMarkdown, currentLayoutDocument };
