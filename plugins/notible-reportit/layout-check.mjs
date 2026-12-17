import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { journal } from "../../scripts/cdp/scenarios/long-notes-fixture.cjs";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({ channel: process.env.CHANNEL || "msedge", args: ["--enable-precise-memory-info"] });
try {
  const page = await browser.newPage();
  await page.route("https://report.invalid/", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  const source = readFileSync(new URL("./main.js", import.meta.url), "utf8");
  async function snapshot(js, continuous, notes) {
    await page.goto("https://report.invalid/");
    return page.evaluate(async ({ js, continuous, notes }) => {
      const module = new Blob([js, "\nexport { styles, renderReport };"], { type: "text/javascript" });
      const api = window.api = await import(URL.createObjectURL(module));
      document.head.append(Object.assign(document.createElement("style"), { textContent: api.styles }));
      const sections = notes.map((text, i) => ({
        title: ["One", "Two", "Three"][i], blocks: api.renderMarkdown(text),
      }));
      const model = api.reportModel({ sections, continuous });
      const doc = await api.renderReport(model, new Map(), document.body);
      document.body.append(doc);
      return { model, html: doc.outerHTML, pages: doc.children.length,
        positions: [...doc.querySelectorAll("*")].map(node => node.getBoundingClientRect().toJSON()) };
    }, { js, continuous, notes });
  }
  const ordinary = (js, continuous) => snapshot(js, continuous,
    Array(3).fill("Some **text**.\n\n| A | B |\n| --- | --- |\n| x | y |"));
  const previous = process.argv[2] ? readFileSync(process.argv[2], "utf8") : source;
  const baseline = await ordinary(previous);
  assert.equal(baseline.pages, 5);
  assert.deepEqual(await ordinary(source, false), baseline);
  assert.deepEqual(await ordinary(source), baseline);
  const titles = ["One", "Two", "Three"];
  const journals = titles.map((title, i) => journal(title, titles[(i + 1) % titles.length]));
  const long = await snapshot(source, true, journals);
  assert.deepEqual(long.model.sections.map(section =>
    section.blocks.find(block => block.kind === "table")?.rows.length), [48, 48, 48]);
  for (let i = 0; i < 48; i++) {
    assert.equal(long.html.split(">Cove " + i + "<").length - 1, 3, "Rendered row " + i);
  }
  const code = "```\n" + Array.from({ length: 300 }, (_, i) => "Line " + i).join("\n") + "\n```";
  const intro = ["Intro paragraph.\n\n### Sub\n\n" + code];
  const expected = await snapshot(previous, false, intro);
  const actual = await snapshot(source, false, intro);
  assert.equal(actual.pages, expected.pages);
  assert.deepEqual(actual.positions, expected.positions);
  assert.equal(actual.html, expected.html);
  assert.ok(await page.evaluate(() => document.querySelector('[data-kind="case"] h3 + pre')?.textContent.startsWith("Line 0")),
    "The first sheet must include code immediately below the subsection heading");
  await snapshot(source, true, ["Short note.", code]);
  assert.ok(await page.evaluate(() => {
    const first = document.querySelector('[data-kind="case"]');
    return first.querySelector("#rp-section-1 + pre")?.textContent.startsWith("Line 0");
  }), "Continuous flow must start the second note and its code on the first sheet");
  const sampled = source.replace("pages.push(page);",
    "pages.push(page); window.peak = Math.max(window.peak || 0, performance.memory.usedJSHeapSize);");
  assert.equal((await ordinary(sampled, true)).pages, 3);
  console.log("Ordinary report model, markup and geometry OK");

  await page.evaluate(async () => {
    const { reportModel, renderReport, renderMarkdown } = window.api;
    const words = n => Array.from({ length: n }, (_, i) => "word" + i).join(" ");
    const render = async (texts, continuous) => {
      const sections = texts.map((text, i) => ({ title: "Section " + i, blocks: renderMarkdown(text) }));
      const doc = await renderReport(reportModel({ sections, continuous }), new Map(), document.body);
      document.body.replaceChildren(doc);
      return doc;
    };
    const comment = "A short revision with several changes. ".repeat(18);
    const header = "| Version | Date | Author | Comment |\n| --- | --- | --- | --- |\n";
    const wide = await render([header + "| R2.8 | 18.04.28 | Iris Vale | " + comment + " |\n| R3 | 19.04.28 | Iris | " + "X".repeat(300) + " |"], true);
    for (const cell of wide.querySelectorAll(".rp-table :is(td,th)")) {
      if (cell.scrollWidth > cell.clientWidth + 1) throw Error("Cell overflow");
      const text = cell.firstChild;
      if (text?.nodeType !== Node.TEXT_NODE) continue;
      for (const match of text.data.matchAll(/\S+/g)) {
        if (match[0].length > 24) continue;
        const range = document.createRange();
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        if (range.getClientRects().length > 1) throw Error("Broken word " + match[0]);
      }
    }
    if (!wide.querySelector(".rp-token") || [...wide.querySelectorAll(".rp-table")].some(table =>
      table.getBoundingClientRect().right > table.parentElement.getBoundingClientRect().right + 1)) throw Error("Table overflow");
    const para = words(120);
    for (const [texts, continuous] of [
      [Array(30).fill(para), true],
      [Array(12).fill(para + "\n\n### Detail\n\n" + words(210)), true],
      [Array(12).fill(para + "\n\n### Detail\n\n" + words(210)), false],
    ]) {
      const doc = await render(texts, continuous);
      for (const body of doc.querySelectorAll('[data-kind="case"] .rp-page-content')) {
        if (!body.lastElementChild || body.lastElementChild.matches(".rp-section-head,h1,h2,h3,h4,h5,h6")) {
          throw Error("Empty page or stranded heading");
        }
      }
    }
    const value = words(3000) + " **bold " + words(200) + "** tail";
    const table = await render(["| Field | Value |\n| --- | --- |\n| key | " + value + " |"], false);
    const cells = [...table.querySelectorAll("tbody td:nth-child(2)")].map(td => td.textContent);
    if (cells.length < 2 || cells.join("") !== value.replaceAll("**", "") || !table.querySelector("td strong"))
      throw Error("Split cell lost content or emphasis");
    if (cells.some((text, i) => i && /\S$/.test(cells[i - 1]) && /^\S/.test(text)))
      throw Error("Mid-word cell break");
    const list = await render(["1. First\n2. " + words(3000) + "\n3. Last"], false);
    const items = [...list.querySelectorAll("ol[start='2'] > li")];
    if (items.length < 2 || items.map(li => li.textContent).join("") !== words(3000) ||
        items.some((li, i) => (getComputedStyle(li).listStyleType === "none") !== (i > 0)) ||
        list.querySelector("ol[start='3'] > li")?.textContent !== "Last")
      throw Error("Split list marker or numbering");
  });
  console.log("Heading placement, cell boundaries and list continuations OK");
  await ordinary(sampled, true);

  await page.addScriptTag({ path: fileURLToPath(new URL("../../node_modules/mermaid/dist/mermaid.min.js", import.meta.url)) });
  await page.evaluate(async () => {
    mermaid.initialize({ startOnLoad: false });
    const { model } = window.api.documentModel({ id: "doc", title: "Test", content: "- [[id:c]] {diagram}" }, [
      { id: "c", title: "Chain", props: { steps: ["id:a", "id:b"] } },
      { id: "a", title: 'Rain"] --> X', type: "job" }, { id: "b", title: "End", type: "job" },
    ]);
    const source = window.api.diagramSourcesIn(model.sections[0].blocks)[0];
    const { svg } = await mermaid.render("rpChainTest", source);
    if ((svg.match(/class="node default/g) ?? []).length !== 2) throw Error("Mermaid nodes");
  });
  await page.evaluate(async () => {
    const {reportModel,renderReport,renderMarkdown} = window.api;
    const source = "flowchart TD\na --> b";
    const blocks = [...renderMarkdown("Follow the route."),{kind:"code",lang:"mermaid",text:source}];
    const model = reportModel({sections:[{title:"Route",properties:[{label:"Owner",value:"Survey"}],blocks}]});
    model.parts=["body"];
    const chain = "flowchart TD\n"+Array.from({length:14},(_,i)=>
      (i ? "s"+(i-1)+" --> " : "")+"s"+i+'["Station '+(i+1)+' · Inspect sensor"]').join("\n");
    const {svg:chart} = await mermaid.render("weatherRoute",chain);
    const route = await renderReport(model,new Map([["diagram:"+source,window.api.asXml(chart)]]),document.body);
    if (route.children.length!==1 || !route.querySelector(".rp-diagram")) throw Error("14 stations detached from intro");
    const paired = "flowchart TD\n"+Array.from({length:14},(_,i)=>
      's'+i+'["SURVEY_STATION_READING_'+String(i+1).padStart(2,"0")+'"]'+
      (i ? '\ns'+(i-1)+' -->|Success| s'+i+'\ns'+(i-1)+' -->|Failure| s'+i : '')).join("\n");
    const {svg:labelled} = await mermaid.render("pairedRoute",paired);
    const folded = await renderReport(model,new Map([["diagram:"+source,window.api.asXml(labelled)]]),document.body);
    const pair = folded.querySelector(".rp-diagram-columns");
    if (folded.children.length!==1 || !pair) throw Error("Paired chain did not fold with intro");
    const picture = pair.querySelector("img");
    const cut = Number(picture.dataset.cut);
    const xml = new DOMParser().parseFromString(window.api.asXml(labelled),"image/svg+xml").documentElement;
    const ys = selector => [...xml.querySelectorAll(selector)].map(g=>Number(g.getAttribute("transform").split(",")[1].replace(")",""))-xml.viewBox.baseVal.y).sort((a,b)=>a-b);
    const labels = ys("g.edgeLabel[transform]");
    if (labels.length!==26 || labels[11]+16>=cut || labels[12]-16<=cut) throw Error("Fold crosses labels: "+cut+" near "+labels.slice(10,14));
    if (!pair.querySelector(".rp-continues")) throw Error("Missing continuation");
    for (const height of [990,2600]) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 '+height+'"><rect width="200" height="100"/></svg>';
      const doc = await renderReport(model,new Map([["diagram:"+source,svg]]),document.body);
      document.body.replaceChildren(doc);
      const img = doc.firstChild.querySelector(".rp-diagram");
      if (!img || img.height<height*.6) throw Error("Diagram detached or too small");
      if (height===990 && (doc.children.length!==1 || img.height>=height)) throw Error("Expected in-page scaling");
      if (height===2600 && doc.querySelectorAll(".rp-diagram-slice").length<2) throw Error("Expected continued diagram");
    }
    // A chain that moves to a fresh sheet with its heading folds there instead of being cut.
    for (const lines of [8,16,24,32]) {
      const filler = {title:"Before",properties:[],blocks:renderMarkdown(Array.from({length:lines},(_,i)=>"Reading "+(i+1)+" was logged on time.").join("\n\n"))};
      const late = reportModel({continuous:true,sections:[filler,{title:"Route",properties:[{label:"Owner",value:"Survey"}],blocks}]});
      late.parts=["body"];
      const doc = await renderReport(late,new Map([["diagram:"+source,window.api.asXml(chart)]]),document.body);
      if (doc.querySelectorAll(".rp-diagram-slice:not(.rp-diagram-columns > *)").length) throw Error("Chain cut across sheets after "+lines+" lines");
      const sheet = [...doc.children].find(n=>n.querySelector(".rp-diagram"));
      if (!sheet?.textContent.includes("Follow the route.")) throw Error("Chain detached from intro after "+lines+" lines");
    }
  });
  const documentStats = await page.evaluate(async () => {
    const { documentModel, renderReport } = window.api;
    document.body.replaceChildren();
    const minimal = documentModel({ id: "minimal", title: "Short", content: '---\nreportit: document\nparts: ["body"]\n---\n- Main' }, []);
    const single = await renderReport(minimal.model, new Map(), document.body);
    if (single.children.length !== 1 || single.querySelector(".rp-cover,.rp-toc-title") ||
        single.querySelector(".rp-section-title")?.textContent !== "1 Main") throw Error("Omitted parts");
    const images = new Map(), canvas = document.createElement("canvas");
    const notes = Array.from({ length: 277 }, (_, i) => {
      const src = "media/00000000-0000-0000-0000-" + String(i).padStart(12, "0") + ".png";
      if (i < 74) images.set(src, canvas.toDataURL());
      const code = i === 50 ? "\n\n```\n" + "1.2 raw code\n".repeat(220) + "```" : "";
      return { id: String(i), title: "Star " + i, type: "star",
        content: "Visible " + i + (i === 10 ? " spectrum".repeat(5000) : "") +
          (i < 74 ? "\n\n![star](" + src + ")" : "") + code };
    });
    const root = { id: "doc", title: "Atlas", content: "---\nreportit: document\ntemplate: Grid\nparts: [\"cover\",\"history\",\"contents\",\"body\"]\nhistory: " +
      JSON.stringify(Array.from({ length: 20 }, (_, version) => ({ version: "R" + version, date: "18.04.28", author: "Iris Vale", comment: "Edit " + "Revision details ".repeat(9) }))) +
      "\n---\n" + notes.map(n => "- [[id:" + n.id + "]]").join("\n") };
    notes.push({ id: "grid", title: "Grid", content: '---\nreportit: template\nlayouts: {"star":{"type":"keyValue","rows":[{"label":"Star","from":"title"},{"label":"Data","from":"body"}]}}\n---' });
    const start = performance.now();
    const { model, diagnostics } = documentModel(root, notes);
    const doc = await renderReport(model, images, document.body);
    const printHost = document.createElement("div");
    printHost.id = "rp-print-host";
    printHost.append(doc);
    document.body.append(printHost);
    const ms = Math.round(performance.now() - start);
    const history = doc.querySelector("#rp-section-277 + table");
    if (!history || history.rows[1].cells[1].scrollWidth > history.rows[1].cells[1].clientWidth) throw Error("History width");
    for (const cell of [...history.rows[0].cells, history.rows[1].cells[1]]) {
      const range = document.createRange();
      range.selectNodeContents(cell);
      if (range.getClientRects().length !== 1) throw Error("History wrapped " + cell.textContent);
    }
    const entries = [...doc.querySelectorAll(".rp-toc-entry")];
    if (diagnostics.length || entries.length !== 278 || entries[0].firstChild.textContent !== "Change history" ||
        entries[0].hash !== "#rp-section-277" || entries.some(a => {
      const target = doc.querySelector(a.hash);
      return a.firstChild.textContent !== target.querySelector("h2").textContent ||
        +a.lastChild.textContent !== [...doc.children].indexOf(target.closest(".rp-page")) + 1;
    })) throw Error("Document contents");
    if (doc.querySelectorAll("img").length !== 74 || doc.querySelectorAll("pre").length < 2 ||
        doc.textContent.split("spectrum").length !== 5001 || doc.textContent.split("1.2 raw code").length !== 221 ||
        doc.textContent.split("Edit").length !== 21) throw Error("Document rich content");
    for (const body of doc.querySelectorAll(".rp-page-content")) {
      if (body.scrollWidth > body.clientWidth + 1 || body.scrollHeight > body.clientHeight + 1) throw Error("Document overflow");
    }
    return { ms, pages: doc.children.length, heapMiB: Math.round(window.peak / 1048576) };
  });
  const documentPdf = await page.pdf({ preferCSSPageSize: true });
  assert.equal(documentPdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length, documentStats.pages);
  console.log("277 document placements, 74 images, history and PDF OK", documentStats);
  await page.evaluate(async () => {
    const { builderModel, renderReport } = window.api;
    const comment = "Reviewed the orchard map and updated the irrigation schedule. ".repeat(3);
    const rows = Array.from({length: 20}, (_, i) =>
      `| V${10+i}.1-rc | 2026-12-11 | Katarzyna Wiśniewska-Zielińska | ${comment} |`);
    const renderHistory = async lines => {
      const note = { id: "log", type: "note", title: "Changes",
        content: ["| Version | Date | Author | Comment |", "| --- | --- | --- | --- |", ...lines].join("\n") };
      const { model } = builderModel({ title: "Orchard", historyId: note.id, items: [] }, [note]);
      const doc = await renderReport(model, new Map(), document.body);
      document.getElementById("rp-print-host").replaceChildren(doc);
      for (const body of doc.querySelectorAll(".rp-page-content")) {
        if (body.scrollWidth > body.clientWidth + 1 || body.scrollHeight > body.clientHeight + 1)
          throw Error("History page overflow");
      }
      for (const cell of doc.querySelectorAll("td,th"))
        if (cell.scrollWidth > cell.clientWidth + 1) throw Error("History cell overflow");
      return doc;
    };
    await renderHistory(["| " + "X".repeat(300) + " | 2026-12-11 | Iris | Draft |"]);
    const doc = await renderHistory(rows);
    if (doc.querySelectorAll("tbody tr").length !== rows.length) throw Error("Lost history rows");
    for (const cell of doc.querySelectorAll("tr > :nth-child(-n+3)")) {
      const range = document.createRange();
      range.selectNodeContents(cell);
      if (range.getClientRects().length !== 1) throw Error("Split history value: " + cell.textContent);
    }
  });
  const historyPdf = await page.pdf({ preferCSSPageSize: true });
  const historyPath = join(tmpdir(), "reportit-history-" + crypto.randomUUID() + ".pdf");
  writeFileSync(historyPath, historyPdf, { flag: "wx" });
  try {
    const tool = process.env.PDFTOTEXT || (process.platform === "win32" ? "C:/Program Files/Git/mingw64/bin/pdftotext.exe" : "pdftotext");
    const text = execFileSync(tool, ["-layout", "-enc", "UTF-8", historyPath, "-"], { encoding: "utf8" });
    assert.equal(text.match(/V\d+\.1-rc[ \t]+2026-12-11[ \t]+Katarzyna Wiśniewska-Zielińska/gu)?.length, 20);
  } finally { unlinkSync(historyPath); }
  console.log("Hyphenated history values and oversized token OK");
  const result = await page.evaluate(async () => {
    const { reportModel, renderReport, parseInline } = window.api;
    document.body.replaceChildren();
    const host = document.createElement("div");
    host.id = "rp-print-host";
    document.body.append(host);
    // Fixture-only column proportions. The second variant uses right-aligned values.
    document.head.append(Object.assign(document.createElement("style"), { textContent: `
      .rp-table th:first-child { width: 20%; }
      .rp-table:has(th[style]) th:first-child { width: 16%; }
      .rp-table td { white-space: pre-line; }
    ` }));
    const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
    const images = new Map();
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    const detail = range(45, i => "Paragraph " + i + ". " + "A neutral description of a sample job. ".repeat(6)).join("\n\n");
    const code = range(180, i => "print('Sample " + i + "')").join("\n");
    const table = (id, count) => ({
      kind: "table", head: [parseInline("Field"), parseInline("Value")],
      align: ["left", id % 2 ? "right" : "left"],
      rows: range(count, i => [parseInline("Key " + i), id === 10 && i === 2
        ? [{ kind: "strong", text: detail }] : parseInline("Example value " + id + "." + i)]),
    });
    const sections = range(277, i => {
      const blocks = [table(i, 4 + i % 2)];
      if (i % 93 === 0) blocks.unshift({ kind: "heading", level: 3, inline: parseInline("Group " + i) });
      if (i < 74) {
        ctx.fillStyle = "hsl(" + i * 4 + " 25% 80%)";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const src = "image-" + i;
        images.set(src, canvas.toDataURL());
        blocks.push({ kind: "image", src });
      }
      if (i === 50 || i === 100) blocks.push({ kind: "code", text: code });
      if (i === 200) blocks.push({ kind: "list", ordered: true, items: range(150, j => ({ inline: parseInline("Item " + j) })) });
      if (i === 276) blocks.push(table("history", 21));
      return { title: "Job " + i, blocks };
    });
    const start = performance.now();
    const model = reportModel({ sections, continuous: true, footer: { pageNumbers: true } });
    const doc = await renderReport(model, images, document.body);
    host.append(doc);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const previewMs = Math.round(performance.now() - start);
    const all = selector => [...doc.querySelectorAll(selector)];
    const check = (ok, message) => { if (!ok) throw Error(message); };
    const toc = all(".rp-toc-entry");
    const tocPages = all('[data-kind="contents"]').length;
    check(tocPages > 1 && toc.length === sections.length && toc.every((a, i) =>
      doc.querySelector(a.hash)?.querySelector("h2")?.textContent === sections[i].title), "contents");
    check(all("img").length === 74 && all("img").every(img => img.naturalWidth === 480), "images");
    check(all("td strong").map(n => n.textContent).join("") === detail, "cell");
    check(all("pre").map(n => n.textContent).join("") === code.repeat(2), "code");
    check(all("li").length === 150 && all("li").every((li, i) =>
      li.textContent === "Item " + i && li.parentNode.start === i + 1), "list");
    check(all("tbody td:nth-child(2)").map(td => td.textContent).join("") ===
      sections.flatMap(s => s.blocks.filter(b => b.kind === "table").flatMap(b =>
        b.rows.map(row => row[1][0].text))).join(""), "table values");
    for (const body of all(".rp-page-content")) {
      const bounds = body.getBoundingClientRect();
      for (const row of body.querySelectorAll("tr, pre, li, img")) {
        const rect = row.getBoundingClientRect();
        check(rect.bottom <= bounds.bottom + 1 && rect.right <= bounds.right + 1, "overflow");
      }
    }
    return { pages: doc.children.length, tocPages, previewMs,
      images: all("img").length, peakSampledHeapMiB: Math.round(window.peak / 1048576) };
  });
  const start = performance.now();
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const pdfMs = Math.round(performance.now() - start);
  const bytes = pdf.toString("latin1");
  // Chromium emits a named destination for each contents link.
  const destinations = [...bytes.matchAll(/\/Dest \/rp-section-(\d+)\b/g)].map(match => Number(match[1]));
  assert.deepEqual(destinations.sort((a, b) => a - b), Array.from({ length: 277 }, (_, i) => i));

  if (process.platform === "win32") {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send("SystemInfo.getProcessInfo");
    const ids = processInfo.filter(p => p.type === "renderer").map(p => Number(p.id));
    const peak = execFileSync("powershell.exe", ["-NoProfile", "-Command",
      "(Get-Process -Id " + ids.join(",") + " | Measure-Object PeakWorkingSet64 -Maximum).Maximum"]);
    result.maxRendererPeakMiB = Math.round(Number(peak) / 1048576);
  }
  const pdfPages = bytes.match(/\/Type\s*\/Page\b/g)?.length;
  console.log({ ...result, pdfPages, pdfMs, bytes: pdf.length });
  assert.equal(pdfPages, result.pages);
} finally {
  await browser.close();
}
