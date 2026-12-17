// NO-397 MARKDOWN-EXPORT: the Markdown exporter over a fictional 26-chapter
// survey document, read back through Core's own Markdown import, editor and
// export. `node plugins/notible-reportit/export-check.mjs` (repo root).
// surveyNotes() is also the sandbox fixture, so both use the same document.
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { pathToFileURL } from "node:url";

const words = ["Harbour", "Ridge", "Meadow", "Coastal", "River", "Summit", "Valley", "Delta", "Forest", "Lagoon", "Basin", "Cliff", "Dune"];
export const IMAGE = "media/0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e.png";
const chain = "flowchart TD\n" + Array.from({ length: 14 }, (_, i) =>
  (i ? "s" + (i - 1) + " --> " : "") + "s" + i + '["Station ' + (i + 1) + ' · Inspect sensor"]').join("\n");

/** Fictional notes, in outline order. Chapters 5–7 sit under chapter 4. */
export function surveyNotes() {
  return Array.from({ length: 26 }, (_, i) => {
    const place = words[i % words.length];
    let body = "Check readings at the " + place.toLowerCase() + " station and record the time.\n\n" +
      "## Summary\n\n- Temperature\n- Wind direction\n- Cloud cover\n\n" +
      "- [x] Gauge calibrated\n- [ ] Battery replaced\n\n" +
      "| Station | Reading | Note |\n| --- | ---: | --- |\n| " + place + " | 12." + i + " | clear \\| calm |\n\n" +
      "> Keep the logbook dry.\n\nUse `SET_LD_TO_PLANNED`, **bold**, *calm* and ==marked== text, see [map](https://example.org/map?station=" + i + ").";
    if (i === 0) body = "Follow the stations in sequence and log each reading.\n\n```mermaid\n" + chain + "\n```";
    if (i === 1) body += "\n\n```sql\n" + Array.from({ length: 130 }, (_, j) => "SELECT " + j + " AS sample, wind FROM readings;").join("\n") + "\n```";
    if (i === 2) body += "\n\n```xml\n" + Array.from({ length: 130 }, (_, j) => '<station index="' + j + '">Clear</station>').join("\n") + "\n```";
    if (i === 3) body += "\n\n![Gauge at the " + place.toLowerCase() + " station](" + IMAGE + ")\n\n1. Open the housing\n2. Read the dial";
    if (i === 4) body += "\n\n#3 is not a heading, 2. is not a list and * is not a bullet.\n\nLiteral \\*stars\\*, \\[brackets\\](x) and \\==marks== stay literal.";
    return {
      id: "survey" + i, type: "note", content: body,
      title: (i ? "Field survey for the " + place + " stations" + (i >= words.length ? ", second round" : "") : "Daily observation route"),
      props: JSON.stringify({ Owner: "Field team", Interval: i % 2 ? "Weekly" : "Daily" }),
    };
  });
}

/** The ReportIt document over those notes, with a profile hiding SQL. */
export function surveyDocument(notes) {
  const item = (note) => ({ uid: "u-" + note.id, noteId: note.id, label: note.title, children: [] });
  const items = notes.map(item);
  items[3].children = items.splice(4, 3);
  return {
    title: "Weather station handbook", subtitle: "Field guide", version: "R3", date: "2029-03-16",
    items, properties: ["Owner"],
    legacyHistory: [{ version: "R1", date: "2029-01-04", author: "Iris", comment: "First survey" },
      { version: "R3", date: "2029-03-16", author: "Iris", comment: "Added the chain" }],
    order: ["cover", "contents", "history", "body"],
    profiles: { client: { name: "Client", allow: [], rules: [{ type: "block", block: "code", lang: "sql" }] } },
    profile: "client",
  };
}

async function run() {
  const plugin = await import(new URL("./main.js", import.meta.url).href);
  const { loadEditorModules } = await import(new URL("../../scripts/editor-modules.mjs", import.meta.url).href);
  const core = await loadEditorModules({
    "src/core/app/CoreMarkdownEditor.tsx": ["renderCoreMarkdown", "markdownFromCoreHtml", "documentWithEditorLayout"],
    "src/core/app/coreDocument.ts": ["documentFromText", "textFromDocument"],
    "src/core/app/coreMarkdownTransfer.ts": ["objectToMarkdown", "parseMarkdownTransfer"],
  });

  const notes = surveyNotes();
  const doc = surveyDocument(notes);
  const { model, diagnostics, blocked } = plugin.builderModel(doc, notes, []);
  assert.ok(!blocked && model, "fixture builds: " + JSON.stringify(diagnostics));
  assert.equal(model.sections.length, 26);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==";
  const { markdown: md, assets } = plugin.markdownFromModel(model, new Map([[IMAGE, png]]));

  // Structure: title, cover block, contents, history, numbered chapters.
  const lines = md.split("\n");
  assert.equal(lines[0], "# Weather station handbook");
  assert.match(md, /^> Field guide · R3\n>\n> 2029-03-16$/m);
  const headings = lines.filter((line) => /^#{1,6} /.test(line));
  assert.deepEqual(headings.slice(0, 3), ["# Weather station handbook", "## Contents", "## Change history"]);
  assert.ok(headings.includes("## 1 Daily observation route"), "numbered chapter heading");
  assert.ok(headings.includes("### 4.1 Field survey for the River stations"), "nested chapter one level down");
  assert.ok(lines.indexOf("## Change history") < lines.indexOf("## 1 Daily observation route"), "parts keep their order");
  assert.match(md, /^\| R3 \| 2029-03-16 \| Iris \| Added the chain \|$/m);

  // Contents: every link points at a heading anchor, as GitHub numbers repeats.
  const slug = plugin.markdownSlugger();
  const anchors = new Set(headings.map((h) => slug(h.replace(/^#+ /, "").replace(/\\(.)/g, "$1"))));
  const contents = md.slice(md.indexOf("## Contents"), md.indexOf("## Change history")).match(/\]\(#[^)]*\)/g);
  assert.equal(contents.length, 27, "26 chapters and the history");
  for (const link of contents) assert.ok(anchors.has(link.slice(3, -1)), "dangling contents link " + link);
  assert.match(md, /^  - \[4\.1 Field survey for the River stations\]\(#41-field-survey-for-the-river-stations\)$/m);

  // Content: properties, profile, diagram, code, lists, tables, marks, escapes.
  assert.match(md, /^\*\*Owner:\*\* Field team$/m);
  assert.doesNotMatch(md, /Interval/, "only chosen properties");
  assert.doesNotMatch(md, /SELECT/, "the Client profile hides SQL");
  assert.match(md, /^```mermaid\nflowchart TD\n/m);
  assert.match(md, /^```xml\n<station index="0">Clear<\/station>$/m);
  assert.match(md, /^- \[x\] Gauge calibrated\n- \[ \] Battery replaced$/m);
  assert.match(md, /^\| Ridge \| 12\.1 \| clear \\\| calm \|$/m);
  assert.match(md, /^\| --- \| ---: \| --- \|$/m);
  assert.match(md, /Use `SET_LD_TO_PLANNED`, \*\*bold\*\*, \*calm\* and ==marked== text, see \[map\]\(https:\/\/example\.org\/map\?station=1\)\./);
  assert.match(md, /^#3 is not a heading, 2\. is not a list and \* is not a bullet\.$/m);
  assert.match(md, /^Literal \\\*stars\\\*, \\\[brackets\\\]\(x\) and \\==marks\\== stay literal\.$/m, "escapes only where text would format");
  assert.match(md, /^#### Summary$/m, "a note's own heading sits below its chapter");
  assert.match(md, /^> Keep the logbook dry\.$/m);
  assert.match(md, /^1\. Open the housing\n2\. Read the dial$/m);
  assert.match(md, /^!\[Gauge at the coastal station\]\(assets\/0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e\.png\)$/m);
  assert.deepEqual(assets.map((a) => a.path), ["assets/0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e.png"]);
  assert.doesNotMatch(md, /\n{3,}/, "no runs of blank lines");
  console.log(`Markdown export: ${lines.length} lines, ${headings.length} headings, 27 contents links resolve, profile respected`);

  // Without the picture's bytes, the placeholder the PDF prints.
  assert.match(plugin.markdownFromModel(model, new Map()).markdown, /^\*\[image unavailable: Gauge at the coastal station\]\*$/m);

  // Notible reads it back: title from the first line, body stable through
  // import, the editor and export.
  const transfer = core.parseMarkdownTransfer(md, "fallback");
  assert.equal(transfer.title, "Weather station handbook");
  const stored = core.documentFromText(transfer.body, true);
  assert.equal(core.objectToMarkdown({ type: "note", title: transfer.title, content: stored, props: "{}" }), md, "Core export of the imported note");
  const host = document.createElement("div");
  host.innerHTML = core.renderCoreMarkdown(core.textFromDocument(stored));
  assert.equal(core.documentWithEditorLayout(host, core.markdownFromCoreHtml(host), true, stored), stored, "editor saves it unchanged");
  assert.ok(host.querySelectorAll("table").length >= 26, "tables render in the editor");
  assert.ok(host.querySelector("h2") && host.querySelector("blockquote"), "headings and quotes render");
  assert.ok(host.textContent.includes("and * is not a bullet") && host.textContent.includes("SET_LD_TO_PLANNED"), "no escapes where none are needed");
  console.log("Round trip: Core import -> editor -> export returns the same Markdown");

  // One file: .md without pictures, .zip with the .md and assets/ with them.
  const plain = plugin.markdownExportFile(model, new Map(), "Weather: handbook");
  assert.equal(plain.filename, "Weather_ handbook.md");
  assert.equal(Buffer.from(plain.base64, "base64").toString("utf8"), plain.markdown);
  const packed = plugin.markdownExportFile(model, new Map([[IMAGE, png]]), "Weather station handbook");
  assert.equal(packed.filename, "Weather station handbook.zip");
  function unpack(base64) {
  const zip = Buffer.from(base64, "base64");
  const entries = [];
  for (let at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at >= 0; at = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
    const size = zip.readUInt32LE(at + 20), nameLength = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = local + 30 + zip.readUInt16LE(local + 26);
    const data = zip.subarray(start, start + size);
    assert.equal(zip.readUInt32LE(at + 16), crc32(data), "crc of " + name);
    entries.push([name, data]);
  }
  return entries;
  }
  const mixed=["task","issue","typewriter.scene","custom.visit"].map((type,i)=>({
    id:"mixed"+i,type,title:"Station "+i,content:"Reading "+i+"\n\n1. Outer\n   - Inner",
    props:{status:"Ready",due:"2029-03-16"},
  }));
  const mixedDoc={...surveyDocument(mixed),properties:["status","due"]};
  const mixedModel=plugin.builderModel(mixedDoc,mixed,[]).model;
  const mixedMd=plugin.markdownFromModel(mixedModel).markdown;
  const mixedXml=new Map(unpack((await plugin.wordExportFile(mixedModel)).base64)).get("word/document.xml").toString();
  for(const text of ["Ready","2029-03-16",...mixed.map(n=>n.title),...mixed.map((_,i)=>"Reading "+i)]){
    assert.ok(mixedMd.includes(text),text);
    assert.ok(mixedXml.includes(text),text);
  }
  assert.match(mixedXml,/w:numPr/);
  const word = await plugin.wordExportFile(model,new Map([[IMAGE,png]]));
  const parts = new Map(unpack(word.base64));
  const {JSDOM} = await import("jsdom");
  for(const [path,data] of parts) if(!path.endsWith(".png")) {
    const dom=new JSDOM(data.toString(),{contentType:"application/xml"});
    dom.window.close();
  }
  for(const path of ["[Content_Types].xml","_rels/.rels","word/_rels/document.xml.rels","word/media/image1.png","word/numbering.xml"]) assert.ok(parts.has(path),path);
  const docXml=parts.get("word/document.xml").toString();
  assert.doesNotMatch(docXml,/SELECT 129/);
  for(const token of ["TOC","Heading1","Heading2","w:tbl","w:drawing","w:hyperlink","☑","Source","w:footerReference"]) assert.ok(docXml.includes(token),token);
  assert.match(parts.get("word/settings.xml").toString(),/updateFields/);
  // Word 2013+ mode, and the contents lists chapters only: a note's own headings use NoteHeading styles.
  assert.match(parts.get("word/settings.xml").toString(),/compatibilityMode" w:uri="http:\/\/schemas.microsoft.com\/office\/word" w:val="15"/);
  assert.match(docXml,/<w:pStyle w:val="NoteHeading\d"\/><\/w:pPr><w:r><w:t xml:space="preserve">Summary</);
  assert.doesNotMatch(docXml,/<w:pStyle w:val="Heading\d"\/><\/w:pPr><w:r><w:t xml:space="preserve">Summary</);
  assert.match(parts.get("word/styles.xml").toString(),/w:styleId="NoteHeading1"><w:name w:val="Note heading 1"\/>.*?<w:outlineLvl w:val="9"\/>/);
  assert.match(parts.get("word/footer.xml").toString(),/PAGE/);
  const entries = unpack(packed.base64);
  assert.deepEqual(entries.map(([name]) => name), ["Weather station handbook.md", "assets/0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e.png"]);
  assert.equal(entries[0][1].toString("utf8"), packed.markdown);
  assert.equal(entries[1][1].toString("base64"), png.split(",")[1]);
  console.log("Export file: plain .md, or .zip with assets/ (CRCs match)");

  // Quick report models carry no parts: cover, contents, body by default.
  const quick = plugin.reportModel({ title: "Quick", sections: [{ title: "A | B", blocks: plugin.renderMarkdown("Text"), properties: [{ label: "Status", value: "Open" }], type: "Task" }] });
  const q = plugin.markdownFromModel(quick).markdown;
  assert.match(q, /^## A \| B\n\n\*Task\* · \*\*Status:\*\* Open\n\nText\n$/m);
  assert.match(q, /^- \[A \| B\]\(#a--b\)$/m);
  quick.coverEnabled = false;
  assert.doesNotMatch(plugin.markdownFromModel(quick).markdown, /^>/m);
  console.log("export-check: ok");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
