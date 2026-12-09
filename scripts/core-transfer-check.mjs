/**
 * Exporting and importing one object with its children.
 *
 * This lives in Core, not in a plugin, for the same reason "Print / Save as
 * PDF" does (0.49.0): it needs files, and the plugin API has no file access —
 * `filesystem.read`/`filesystem.write` were removed at 1.0 precisely because
 * they were declared with no API behind them.
 */
import assert from "node:assert/strict";
import { collectObjectTree, exportObjectTreeJson, importObjectTreeJson } from "../src/core/app/coreTransfer.ts";
import { objectToMarkdown, parseMarkdownTransfer, validateMarkdownWorkProps } from "../src/core/app/coreMarkdownTransfer.ts";

const objects = [
  { id: "p", title: "Projekt", type: "project", parent_id: null, props: "{}", content: "" },
  { id: "a", title: "A", type: "note", parent_id: "p", props: "{}", content: "" },
  { id: "b", title: "B", type: "note", parent_id: "a", props: "{}", content: "" },
  { id: "z", title: "Obcy", type: "note", parent_id: null, props: "{}", content: "" },
];

// Parents before children, and nothing from outside the subtree.
assert.deepEqual(collectObjectTree("p", objects).map((object) => object.id), ["p", "a", "b"]);
assert.deepEqual(collectObjectTree("missing", objects), []);

const json = exportObjectTreeJson("p", objects);
assert.equal(JSON.parse(json).format, "notible-core-export");
assert.equal(JSON.parse(json).objects.length, 3);

// Import rebuilds the tree under the chosen parent, re-pointing parent_id at
// the NEW ids — otherwise children would attach to the originals and the copy
// would silently graft itself onto the source.
const created = [];
const api = { create: async (input) => { const id = `new-${created.length}`; created.push({ ...input, id }); return { id }; } };
assert.equal(await importObjectTreeJson(json, "target", api), 3);
// `parentId`, not `parent_id`: the real objects.create takes camelCase, and a
// snake_case key would type-check against a loose object and then quietly
// create every imported record at the top level.
assert.equal(created[0].parentId, "target");
assert.equal(created[1].parentId, created[0].id);
assert.equal(created[2].parentId, created[1].id);
assert.ok(!("parent_id" in created[0]), "objects.create takes parentId, never parent_id");
assert.equal(created[0].title, "Projekt");

// A file exported by the old plugin must still import.
assert.equal(await importObjectTreeJson(JSON.stringify({ format: "notible-plugin-export", objects: [objects[1]] }), null, api), 1);

// Garbage must not reach the database, and must not crash the app.
await assert.rejects(() => importObjectTreeJson("{}", "target", api), /format/i);
await assert.rejects(() => importObjectTreeJson("not json", "target", api), /JSON|format/i);
await assert.rejects(() => importObjectTreeJson(JSON.stringify({ format: "notible-core-export" }), "target", api), /format|objects/i);

const markdown = objectToMarkdown({ type: "task", title: "Release task", props: JSON.stringify({ status: "merged", due: "2026-12-05", priority: "high", _private: true }),
  content: JSON.stringify({ type: "doc", content: [{ type: "taskList", content: [
    { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "Reviewed" }] }] },
    { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Publish" }] }] },
  ] }] }),
});
assert.match(markdown, /^---\nnotible: 1\n/);
assert.doesNotMatch(markdown, /_private/);
assert.deepEqual(parseMarkdownTransfer(markdown.replaceAll("\n", "\r\n"), "file"), {
  type: "task", title: "Release task", body: "- [x] Reviewed\n- [ ] Publish\n", props: { status: "merged", due: "2026-12-05", priority: "high" },
});
assert.deepEqual(parseMarkdownTransfer("# Note\n\n- [ ] Keep this", "file"), {
  type: "note", title: "Note", body: "- [ ] Keep this", props: {},
});
assert.equal(parseMarkdownTransfer("---\nlayout: default\n---\n# External", "file").body, "---\nlayout: default\n---\n# External");
const { documentFromText, parseFlatDocument, spliceFlatDocument } = await import("../src/core/app/coreDocument.ts");
const legacyContent = documentFromText("\n## Zażółć\n\n- first\n- second\n\n");
const legacyMarkdown = objectToMarkdown({ type: "note", title: "0.99 note", props: "{}", content: legacyContent });
assert.equal(documentFromText(parseMarkdownTransfer(legacyMarkdown, "file").body), legacyContent);
const explorerBody = "First paragraph.\n\n## Heading\n\n- first\n- second\n\n";
const explorerContent = JSON.stringify({ content: explorerBody.split("\n").map((text) => text
  ? { content: [{ text, type: "text" }], type: "paragraph" }
  : { type: "paragraph" }), type: "doc" });
assert.equal(objectToMarkdown({ type: "note", title: "Explorer", props: "{}", content: explorerContent }),
  `# Explorer\n\n${explorerBody}`, "Explorer's flat JSON key order does not change Markdown spacing");
const flatExplorer = parseFlatDocument(explorerContent);
assert.ok(flatExplorer);
assert.equal(spliceFlatDocument(flatExplorer, 4, 6, ["- first", "- second!"]),
  explorerContent.replace("- second", "- second!"), "editing one line of a list retains the original JSON shape");
assert.equal(parseFlatDocument(JSON.stringify({ type: "doc", content: [
  { type: "paragraph", content: [{ type: "text", text: "two\nlines" }] },
] })), undefined, "one stored node must represent at most one Markdown source line");
const structuredContent = JSON.stringify({ type: "doc", content: [
  { type: "paragraph", content: [{ type: "text", text: "First paragraph." }] },
  { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Heading" }] },
  { type: "paragraph", content: [{ type: "text", text: "Second paragraph." }] },
] });
assert.equal(objectToMarkdown({ type: "note", title: "Structured", props: "{}", content: structuredContent }),
  "# Structured\n\nFirst paragraph.\n\n## Heading\n\nSecond paragraph.\n");
const literalBody = "\u200b\u200b\\*\\*raw\\*\\*";
const markerContent = documentFromText(literalBody);
const markerExport = objectToMarkdown({ type: "note", title: "Literal", props: "{}", content: markerContent });
assert.equal(markerExport, "# Literal\n\n\\*\\*raw\\*\\*");
assert.equal(documentFromText(parseMarkdownTransfer(markerExport, "file").body, true), documentFromText(literalBody, true));
const mixedLayout = JSON.parse(documentFromText(`${literalBody}\n\u200b`, true, markerContent));
assert.equal(mixedLayout.content[0].content[0].text, literalBody);
assert.deepEqual(mixedLayout.content[1], { type: "paragraph", attrs: { notibleLayout: "empty" } });
const schema = JSON.stringify({ fields: { status: { options: ["merged"] }, priority: { options: ["high"] } } });
assert.deepEqual(validateMarkdownWorkProps({ status: " MERGED ", priority: "unknown", due: "2026-12-05" }, schema), { status: "merged", due: "2026-12-05" });
assert.deepEqual(validateMarkdownWorkProps({ status: "alien", priority: " HIGH " }, schema), { priority: "high" });

console.log("core-transfer-check: ok (tree order, re-parenting, legacy format, malformed input rejected)");
