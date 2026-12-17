import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { journal } from "../../scripts/cdp/scenarios/long-notes-fixture.cjs";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright-core");
const browser = await chromium.launch({channel: process.env.CHANNEL || "msedge"});
try {
  const page = await browser.newPage({viewport:{width:1450,height:960}});
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("https://builder.invalid/", r => r.fulfill({ contentType:"text/html", body:"<!doctype html><body></body>" }));
  await page.goto("https://builder.invalid/");
  await page.evaluate(async js => {
    const mod = await import(URL.createObjectURL(new Blob([js,"\nexport {styles,renderReport,mountSurface};"],{type:"text/javascript"})));
    document.head.append(Object.assign(document.createElement("style"),{textContent:mod.styles}));
    window.mod = mod;
    window.rows = [
      {id:"s",type:"space",title:"Orbit"},
      {id:"p",parent_id:"s",type:"project",title:"Dawn"},
      {id:"f",parent_id:"p",type:"folder",title:"Amber"},
      {id:"a",parent_id:"f",type:"note",title:"Rose",content:"Petals"},
      {id:"b",type:"note",title:"Fern",content:"Leaves"},
      ...Array.from({length:11},(_,i)=>({id:"p"+i,type:"project",title:"Garden "+i})),
      {id:"t",type:"task",title:"Plant",content:"Seeds",props:{status:"Ready"}},
      {id:"i",type:"issue",title:"Shade",content:"Light"},
    ];
    const db = window.db = new Map();
    const pluginData = {
      list: async prefix => [...db.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key})),
      get: async k => structuredClone(db.get(k) ?? null),
      set: async (k,value,{expectedVersion}) => {
        if ((db.get(k)?.version ?? 0)!==expectedVersion) throw Error("pluginData conflict");
        const version = expectedVersion + 1;
        db.set(k,{value:structuredClone(value),version});
        return {version};
      },
      delete: async k => db.delete(k),
    };
    const objects = {
      get: async id => structuredClone(rows.find(n=>n.id===id)),
      query: async () => structuredClone(rows),
    };
    window.surface = () => {
      document.body.replaceChildren();
      return mod.mountSurface({pluginData,data:{objects,types:{list:async()=>[]}},
        ui:{mountSelect:(host,opts)=>{
          for(const {label,value} of opts.options) host.append(Object.assign(document.createElement("button"),{textContent:label,onclick:()=>opts.onChange(value)}));
          return {dispose(){}};
        }}},{container:document.body});
    };
    window.mount = async () => {
      const ui = window.ui = mod.documentPanel({pluginData,data:{objects}},rows);
      document.body.replaceChildren(Object.assign(document.createElement("div"),{className:"reportit"}));
      document.body.firstChild.append(ui.panel);
      ui.panel.hidden = false;
      await ui.showList();
    };
    await mount();
  },readFileSync(new URL("./main.js",import.meta.url),"utf8"));
  if(process.env.REPORTIT_SHOTS){
    const {surveyNotes,surveyDocument,IMAGE}=await import("./export-check.mjs");
    const notes=surveyNotes();
    await page.addScriptTag({path:join(process.cwd(),"../../node_modules/mermaid/dist/mermaid.min.js")});
    const result=await page.evaluate(async ({notes,doc,IMAGE})=>{
      const {model}=mod.builderModel(doc,notes,[]);
      mermaid.initialize({startOnLoad:false,htmlLabels:false});
      const uris=new Map();
      for(const section of model.sections) for(const source of mod.diagramSourcesIn(section.blocks)){
        const {svg}=await mermaid.render("diagram"+uris.size,source);
        uris.set("diagram:"+source,mod.asXml(svg));
      }
      const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d");
      ctx.fillStyle="#174678";ctx.fillRect(0,0,300,150);
      ctx.fillStyle="white";ctx.font="24px system-ui";ctx.fillText("Coastal gauge · 12.3",30,85);
      uris.set(IMAGE,canvas.toDataURL());
      return mod.wordExportFile(model,uris);
    },{notes,doc:surveyDocument(notes),IMAGE});
    writeFileSync(join(process.env.REPORTIT_SHOTS,"Survey.docx"),Buffer.from(result.base64,"base64"));
  }
  const click = name => page.getByRole("button",{name,exact:true}).first().click();
  const entries = page.locator(".ri-entry");
  const notes = page.locator(".ri-note");
  assert.deepEqual(await page.evaluate(()=>[rows.length,db.size]),[18,0]);
  await page.getByText("Start with an example",{exact:true}).waitFor();
  await page.getByText("No documents yet",{exact:true}).waitFor();
  await page.getByPlaceholder("Document title").fill("Garden");
  await click("Create");
  assert.equal(await notes.count(),4);
  if(process.env.REPORTIT_SHOTS){
    await page.getByLabel("Filter",{exact:true}).click();
    const theme = await page.addStyleTag({ content:
      readFileSync(new URL("../../src/core/app/core-only.css",import.meta.url),"utf8").match(/:root\s*\{[^}]*\}/)[0] +
      readFileSync(new URL("../../src/core/app/midnight-theme.css",import.meta.url),"utf8") +
      "body{background:var(--notible-background);color:var(--notible-text);font:14px system-ui;padding:16px}" });
    for (const width of [1024,1920]) {
      await page.setViewportSize({width,height:width===1024?768:1080});
      for (const night of [false,true]) {
        await page.evaluate(n=>document.documentElement.classList.toggle("core-night",n),night);
        await page.screenshot({path:join(process.env.REPORTIT_SHOTS,"Filters-"+width+(night?"-Night":"-Paper")+".png")});
      }
    }
    await page.keyboard.press("Escape");
    await theme.evaluate(n=>n.remove());
    await page.setViewportSize({width:1450,height:960});
  }
  for (const [filter,name] of [["Type","Task"],["Project","Dawn"],["Workspace","Orbit"],["Folder","Amber"]]) {
    await page.getByLabel("Filter",{exact:true}).click();
    if(filter==="Project") await page.getByLabel("Project",{exact:true}).fill("Daw");
    await click(name);
    assert.equal(await notes.count(),1);
    await click("Clear all");
  }
  await page.getByPlaceholder("Search titles…").fill("fer");
  assert.equal(await notes.count(),1);
  await page.getByPlaceholder("Search titles…").fill("");
  await click("+ Add chapter");
  await click("Add note · Rose");
  assert.equal(await notes.first().locator("button").innerText(),"✓");
  assert.equal(await notes.first().locator("small").innerText(),"Note");
  assert.equal(await notes.first().locator(".rp-note").count(),0);
  await entries.last().locator("summary").click();
  await entries.last().getByLabel("Indent",{exact:true}).click();
  await click("+ Add chapter");
  await notes.first().dragTo(page.getByText("Drop here to append"));
  assert.equal(await entries.count(),4);
  await entries.last().locator("summary").click();
  await entries.last().getByLabel("Indent",{exact:true}).click();
  assert.match(await notes.first().getAttribute("title"),/1\.1, 2\.1/);
  await entries.first().locator("summary").focus();
  await page.keyboard.press("Enter");
  await click("Numbered");
  assert.equal(await entries.nth(1).getByLabel("Unnumbered").count(),1);
  await entries.first().locator("summary").focus();
  await page.keyboard.press("Enter");
  await click("Unnumbered");
  assert.match(await notes.first().getAttribute("title"),/1\.1, 2\.1/);
  await entries.nth(2).locator("summary").click();
  await entries.nth(2).getByLabel("Move up").click();
  await entries.nth(3).dragTo(entries.first(),{targetPosition:{x:10,y:2}});
  assert.match(await entries.first().innerText(),/Rose/);
  await page.evaluate(()=>mount());
  await click("Garden");
  assert.equal(await entries.count(),4);
  assert.deepEqual(await page.evaluate(async()=>{
    rows[3].title="Bloom";
    const result=await ui.build(rows);
    return result.model.sections.filter(x=>x.title.includes("Bloom")).map(x=>x.blocks.length);
  }),[1,1]);
  // A repeated placement must carry the entire table both times.
  assert.deepEqual(await page.evaluate(async content => {
    const original = rows[3].content;
    rows[3].content = content;
    try {
      const { model } = await ui.build(rows);
      return model.sections.filter(section => section.title.includes("Bloom"))
        .map(section => section.blocks.find(block => block.kind === "table")?.rows.length);
    } finally { rows[3].content = original; }
  }, journal("Bloom", "Fern")), [48, 48]);
  assert.ok(await page.evaluate(async()=>{rows[3].trashed=true;return (await ui.build(rows)).blocked;}));
  assert.equal(await page.locator("[data-missing=yes]").count(),2);
  await page.evaluate(()=>{db.values().next().value.version++;});
  await click("+ Add chapter");
  await click("Reload");
  assert.equal(await entries.count(),4);
  await page.locator(".ri-manage > button").click();
  const picker = page.locator(".ri-picker");
  const openBox = await picker.boundingBox();
  await page.getByText("Rename",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  assert.deepEqual(await picker.boundingBox(),openBox);
  assert.ok(await page.locator(".ri-manage > button").evaluate(n=>n===document.activeElement));
  await page.locator(".ri-manage > button").click();
  await click("Duplicate");
  await page.locator(".ri-manage > button").click();
  await click("Delete");
  await click("Delete document");
  await page.getByRole("button",{name:"Garden",exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>db.size),1);
  await page.evaluate(async () => {
    rows[3].trashed = false;
    rows[3].props = {schemaScope:"opaque",schemaApplied:"opaque",season:"spring"};
    rows[3].content = "## Petals\nPink";
    rows[4].content = "## Not placed\nLeaves";
    await mount();
  });
  await click("Garden");
  assert.doesNotMatch(await notes.first().getAttribute("title"),/opaque/);
  await page.getByText("Templates",{exact:true}).click();
  await click("Create template");
  await page.getByPlaceholder("Row label").fill("Plant name");
  await page.getByPlaceholder("Row label").blur();
  assert.match(await page.locator(".ri-sample").innerText(),/Plant name/);
  await click("Insert typical rows");
  assert.deepEqual(await page.getByPlaceholder("Row label").evaluateAll(nodes=>nodes.map(n=>n.value)),["Plant name","season","Petals"]);
  await click("Optional");
  assert.equal(await page.getByRole("button",{name:"Optional",exact:true}).first().getAttribute("aria-pressed"),"true");
  await page.getByText("Profiles",{exact:true}).click();
  await click("New profile");

  assert.equal(await page.getByRole("button",{name:"Heading · Not placed"}).count(),0);
  await click("Row · note · Plant name");
  await click("Templates");
  assert.doesNotMatch(await page.locator(".ri-sample").innerText(),/Plant name/);
  await page.evaluate(async () => {
    rows[3].trashed = false;
    rows[3].content = "## Internal\nCANARYA";
    rows[4].content = "##   INTERNAL:  \nCANARYB";
    await ui.build(rows);
  });
  await click("Outline");
  await click("Add note · Fern");
  await click("Profiles");

  const headingChoice = page.getByRole("button",{name:/^Heading · internal/i});
  assert.equal(await headingChoice.count(),1,"one heading choice across spelling variants");
  await headingChoice.click();
  // Two Bloom placements plus Fern. NO-390: the rule is its switch, off, with the count.
  assert.equal(await headingChoice.getAttribute("aria-pressed"),"false");
  assert.equal(await headingChoice.locator(".rp-note").innerText(),"3 matches");

  assert.equal(await headingChoice.count(),1,"no duplicate choice after adding the chip");
  await page.evaluate(()=>mount());
  await click("Start with an example");
  await entries.nth(2).waitFor();
  assert.deepEqual(await page.evaluate(()=>[rows.length,db.size]),[18,2]);
  await page.evaluate(()=>{window.app=surface();});
  await page.locator(".ri-required").waitFor();
  const searchBar = page.locator(".reportit-filters");
  await searchBar.locator("input[type=search]").fill("Bloom");
  await searchBar.getByLabel("Filter",{exact:true}).click();
  const filters = page.locator(".ri-search-menu");
  const type = filters.getByRole("button",{name:"Note",exact:true});
  await type.click();
  assert.equal(await type.getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator(".reportit-poolrow").count(),1);
  await filters.getByLabel("Select all results (1)").check();
  assert.equal(await page.locator(".reportit-pickrow").count(),1);
  await type.click();
  await page.keyboard.press("Escape");
  assert.equal(await filters.isVisible(),false);
  await searchBar.locator("input[type=search]").fill("");
  async function checkPreview(mode) {
    const wrap = page.locator(".reportit-preview-wrap");
    const bar = wrap.locator(".ri-bar");
    await bar.locator(".reportit-print").waitFor();
    assert.equal(await bar.locator(".ri-segment [aria-pressed=true]").innerText(),mode);
    assert.equal(await bar.locator(".ri-export").count(),1);
    assert.equal(await wrap.locator(".ri-zoom > button").count(),4);
    const theme = await page.addStyleTag({ content:
      readFileSync(new URL("../../src/core/app/core-only.css",import.meta.url),"utf8").match(/:root\s*\{[^}]*\}/)[0] +
      readFileSync(new URL("../../src/core/app/midnight-theme.css",import.meta.url),"utf8") +
      "body{background:var(--notible-background);color:var(--notible-text);font:14px system-ui;padding:16px}" });
    for (const width of [1024,1920]) {
      await page.setViewportSize({width,height:width===1024?768:1080});
      for (const night of [false,true]) {
        await page.evaluate(n=>document.documentElement.classList.toggle("core-night",n),night);
        assert.ok(await bar.evaluate(n=>n.scrollWidth<=n.clientWidth));
        assert.equal(await wrap.locator(".rp-page").first().evaluate(n=>getComputedStyle(n).backgroundColor),"rgb(255, 255, 255)");
        if(process.env.REPORTIT_SHOTS){
          await bar.locator(".ri-export").click();
          await page.locator(".ri-export-menu [data-format=word]").waitFor();
          await page.screenshot({path:join(process.env.REPORTIT_SHOTS,"Word-"+mode+"-"+width+(night?"-Night":"-Paper")+".png")});
          await page.keyboard.press("Escape");
        }
        if (process.env.REPORTIT_SHOTS) await page.screenshot({path:join(process.env.REPORTIT_SHOTS,mode+"-"+width+(night?"-Night":"-Paper")+".png")});
      }
    }
    await page.evaluate(()=>document.documentElement.classList.remove("core-night"));
    await theme.evaluate(n=>n.remove());
    await page.setViewportSize({width:1450,height:960});
  }
  await page.locator(".ri-field input").fill("Garden notes");
  await click("Generate report");
  await checkPreview("Quick report");
  await click("Show outline");
  await page.locator(".ri-outline [aria-current=true]").waitFor();
  await page.locator(".ri-bar .ri-back").click();
  await page.locator(".ri-field input").fill("");
  await click("Clear selection");
  await page.locator(".ri-field input").fill("Garden notes");
  assert.equal(await page.locator(".ri-required").isVisible(),false);
  const switches = page.locator(".ri-quick-details .ri-switch");
  await click("Each note on a new page");
  await click("Number pages (including cover)");
  await page.keyboard.press("Control+k");
  assert.equal(await page.evaluate(()=>document.activeElement.placeholder),"Find a setting");
  await page.keyboard.type("layout");
  await page.keyboard.press("Enter");
  await page.locator(".ri-nav [aria-current=true]",{hasText:"Page layout"}).waitFor();
  assert.deepEqual(await switches.evaluateAll(nodes => nodes.map(n=>n.getAttribute("aria-pressed"))),["false","true","true","true"]);
  // The page-number label only mentions the cover while there is one.
  await click("Cover");
  await page.getByRole("button",{name:"Number pages",exact:true}).waitFor();
  await click("Cover");
  await page.getByRole("button",{name:"Number pages (including cover)",exact:true}).waitFor();
  await click("Logos & footer");
  const logos = page.locator(".ri-cover-logos");
  assert.equal(await logos.locator("input").count(),2);
  await logos.locator("input").first().setInputFiles({
    name:"mark.png", mimeType:"image/png",
    buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==","base64")
  });
  await logos.locator("img").first().waitFor();
  await click("Document");
  await click("Weather journal");
  await click("Cover & contents");
  await click("Remove Company logo");
  assert.equal(await logos.locator("img").first().isVisible(),false);
  await click("Preview document");
  await page.locator(".ri-pages").getByText("Read the gauge at noon.").first().waitFor();
  await checkPreview("Document");
  assert.deepEqual(await page.locator(".ri-outline button").first().locator("span").allTextContents(),["1","Observations"]);
  await click("Export");
  await page.locator(".ri-export-menu [data-format=word]").waitFor();
  await page.locator(".ri-export-menu [data-format=markdown]").waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(()=>{window.print = () => {window.printRequested = true;};});
  await click("Print / Save as PDF");
  await page.waitForFunction(()=>window.printRequested);
  const weather = await pdfText();
  assert.match(weather,/Record the cloud cover/);
  assert.match(weather,/Read the gauge at noon/);
  await page.evaluate(()=>app.dispose());
  await page.evaluate(async()=>{
    rows.push({id:"old",type:"note",title:"Old journal",content:"---\nreportit: document\ntemplate: Format\n---\n- [[Fern]]"},
      {id:"fmt",type:"note",title:"Format",content:'---\nreportit: template\nlayouts: {}\n---'});
    await mount();
  });
  const legacy = () => page.getByText("Document notes · Experimental",{exact:true}).click();
  await legacy();
  await click("Import · Old journal");
  await page.getByText("Imported. You can delete").waitFor();
  for (const title of ["Old journal","Format"])
    await page.getByText(title,{exact:true}).first().waitFor();
  assert.equal(await page.getByText(/Trash/).count(),0);
  assert.match(await page.evaluate(async()=>JSON.stringify((await ui.build(rows)).model)),/CANARYB/);
  await page.evaluate(()=>mount());
  await legacy();
  await click("Open imported document · Old journal");
  assert.equal(await page.evaluate(()=>db.size),3);
  console.log("Empty state, opt-in example, one-time import and read-only import notice passed");
  await page.evaluate(()=>{window.app=surface();});
  await click("Document");
  await page.getByPlaceholder("Document title").fill("Garden notes");
  await click("Create");
  for (let i = 0; i < 4; i++) await click("Add note · Fern");
  await page.getByText("Templates",{exact:true}).click();
  await page.getByText("Copy templates from…",{exact:true}).click();
  await click("Garden");
  await page.getByPlaceholder("Row label").first().waitFor();
  await click("Preview document");
  await page.locator(".ri-outline button").first().click();
  const warnings = page.locator(".reportit-preview-wrap .reportit-diagnostics");
  assert.ok((await warnings.innerText()).match(/has no “Petals” section/g)?.length >= 4);
  async function checkWidth(minimum) {
    const ratio = await page.locator(".ri-pages").evaluate(async pages => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return pages.querySelector(".rp-page").getBoundingClientRect().width / pages.getBoundingClientRect().width;
    });
    console.log("Preview page width", ratio);
    assert.ok(ratio >= minimum, `Page occupies ${ratio}, expected at least ${minimum}`);
  }
  await checkWidth(0.60);
  await click("Full width");
  assert.equal(await page.locator(".ri-outline").isVisible(),false);
  await checkWidth(0.85);
  const zoom = page.getByLabel("Preview zoom",{exact:true});
  await zoom.click();
  await click("100%");
  await page.keyboard.press("Control+=");
  assert.match(await zoom.innerText(),/^110%/);
  await page.keyboard.press("Control+-");
  assert.match(await zoom.innerText(),/^100%/);
  await zoom.click();
  assert.deepEqual(await page.locator(".ri-zoom-menu [aria-current=true]").allInnerTexts(),["100%"]);
  await click("Fit page");
  await zoom.click();
  assert.deepEqual(await page.locator(".ri-zoom-menu [aria-current=true]").allInnerTexts(),["Fit page"]);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".reportit-preview").evaluate(n=>n.querySelector(".rp-page").getBoundingClientRect().height <= n.clientHeight));
  await page.keyboard.press("Control+0");
  await checkWidth(0.85);
  await click("Edit selection");
  await click("Outline");
  await click("Add note · Bloom");
  await page.getByText("Profiles",{exact:true}).click();
  await click("New profile");
  await page.getByPlaceholder("Profile name").fill("Visitor");
  await click("Note · season = spring");
  await click("Outline");
  assert.match(await entries.last().innerText(),/Hidden in profile Visitor/);
  await page.evaluate(()=>{rows[4].content += "\nRemember Bloom.";});
  await page.setViewportSize({width:720,height:960});
  await click("Preview document");
  await page.getByRole("button",{name:"Show outline"}).waitFor();
  assert.match(await page.locator(".reportit-preview-wrap").innerText(),/mention a hidden note/);
  assert.doesNotMatch(await page.locator(".reportit-preview-wrap").textContent(),/Bloom/);
  await page.evaluate(()=>app.dispose());
  await page.setViewportSize({width:1450,height:960});
  // NO-388: a job note with a schedule, a description and SQL/XML blocks.
  await page.evaluate(() => {
    const f = "```";
    rows.push({id:"jobnote",type:"note",title:"Ledger export",
      props:{kind:"job",cf_sched:"30 min",_customFields:[{key:"cf_sched",label:"Scheduled"}]},
      content:["## Description","Copies the harbour ledger every half hour.",f+"sql","SELECT CANARYSQL;",f,"Then the archive.",f+"xml","<CANARYXML/>",f,"> CANARYQUOTE"].join("\n")});
    window.app = surface();
  });
  await click("Document");
  await page.getByPlaceholder("Document title").fill("Jobs");
  await click("Create");
  await click("Add note · Ledger export");
  await click("Properties");
  await click("Scheduled");
  assert.equal(await page.getByRole("button",{name:"Scheduled",exact:true}).getAttribute("aria-pressed"),"true");
  await page.getByText("Profiles",{exact:true}).click();
  await click("New profile");
  await page.getByPlaceholder("Profile name").fill("Klient");
  await page.getByPlaceholder("Profile name").blur();

  for (const name of ["Blocks · Code blocks","Blocks · Code blocks · sql","Blocks · Code blocks · xml",
    "Blocks · Mermaid diagrams","Blocks · Images","Blocks · Quotes","Blocks · Dividers","Blocks · Markdown tables",
    "Blocks · Task lists","Blocks · Columns","Blocks · Code comparison","Blocks · Live lists","Property · Scheduled"])
    assert.equal(await page.getByRole("button",{name,exact:true}).count(),1,name);
  assert.deepEqual(await page.locator(".ri-rule-menu .ri-rule-group").allInnerTexts(),["Blocks","Properties","Rows and headings"]);
  assert.equal(await page.locator(".ri-rule-menu .ri-choice-name",{hasText:/^Code blocks · sql$/}).count(),1,"short label inside the Blocks group");
  const ruleSwitch = name => page.getByRole("button",{name,exact:true});
  await click("Blocks · Code blocks");
  assert.equal(await ruleSwitch("Blocks · Code blocks").getAttribute("aria-pressed"),"false");
  assert.equal(await ruleSwitch("Blocks · Code blocks").locator(".rp-note").innerText(),"1 match");
  await click("Blocks · Columns");
  assert.equal(await ruleSwitch("Blocks · Columns").getAttribute("aria-pressed"),"false");
  assert.equal(await ruleSwitch("Blocks · Columns").locator(".rp-note").getAttribute("data-empty"),"yes");
  // On removes the rule; off again restores it, without a separate chip.
  await click("Blocks · Columns");
  assert.equal(await ruleSwitch("Blocks · Columns").getAttribute("aria-pressed"),"true");
  await click("Blocks · Columns");
  assert.equal(await page.locator(".ri-active-rule").count(),0);
  await click("Preview document");
  const pages = page.locator(".ri-pages");
  await pages.getByText("Copies the harbour ledger every half hour.").waitFor();
  const shown = await pages.innerText();
  assert.match(shown,/Scheduled\s*30 min/);
  assert.match(shown,/CANARYQUOTE/);
  assert.doesNotMatch(shown,/CANARYSQL|CANARYXML/);
  assert.equal(await pages.locator(".rp-section-props dt").count(),1);
  await click("Edit selection");
  await click("Outline");
  assert.match(await page.locator(".ri-hidden-summary").innerText(),/Klient hides Code blocks, Columns/);
  await page.evaluate(()=>{ rows.at(-1).content += "\n\nRevised after placement."; });
  await click("Full");
  await click("Preview document");
  await pages.getByText("Revised after placement.").waitFor();
  await pages.getByText("SELECT CANARYSQL;").waitFor();
  assert.match(await pages.innerText(),/Scheduled\s*30 min/);
  const saved = await page.evaluate(()=>[...db.values()].map(r=>r.value.doc).find(d=>d.title==="Jobs"));
  assert.deepEqual(saved.properties,["cf_sched"]);
  assert.deepEqual(Object.values(saved.profiles)[0].rules,[{type:"block",block:"code"},{type:"block",block:"columns"}]);
  await page.evaluate(()=>{app.dispose(); rows.pop();});
  console.log("NO-388 property picker, block rules, counts and preview passed");
  await page.evaluate(async () => {
    const notes = [
      {id:"x",title:"CANARYJOB",type:"note",props:{kind:"job",access:"private"},content:"CANARYCONTENT"},
      {id:"y",title:'Rain"] --> injected',type:"note",props:{kind:"job",secret:"CANARYFIELD"},content:"Clean\n[[id:x|CANARYLINK]]\n## Private\nCANARYHEADING\n## Visible\nClear"},
      {id:"z",title:"Cloud",type:"note",props:{kind:"job"},content:"Clear\n## INTERNAL\nCANARYCASE\n## Internal:\nCANARYCOLON\n##   internal  \nCANARYSPACE\n## CAFE\u0301    Log：\nCANARYUNICODE\n## Open\nPublic tail\n[[Cloud#  INTERNAL:|CANARYANCHOR]]"},
      {id:"m",title:"Info",type:"note",props:{kind:"memo"},content:"[CANARYALIAS](id:x)\nRaw CANARYJOB mention\n```mermaid\nflowchart TD\na[CANARYJOB]\n```"},
    ];
    const items = notes.map(n=>({uid:n.id,noteId:n.id,children:[]}));
    const config = {title:"Weather",items:[{uid:"group",chapter:true,label:"Forecast",diagram:true,children:items}],
      layouts:{job:{type:"keyValue",rows:[{id:"a",label:"Plant name",from:"body"},{id:"b",label:"CANARYROW",from:"props.secret"},{id:"c",label:"CANARYMAPPED",from:"section.INTERNAL"}]}},
      profile:"public",profiles:{public:{allow:[],rules:[
        {type:"property",name:"access",value:"private"},{type:"heading",name:"Private"},{type:"heading",name:"Internal"},{type:"heading",name:"Café Log"},{type:"row",kind:"job",id:"b"}
      ]}}};
    const run = () => mod.builderModel(config,notes).model;
    const model = run();
    if (/CANARY/.test(JSON.stringify(model)) || model.sections.length!==4 || !model.toc[1].startsWith("1.1 Rain")) throw Error("Profile leak");
    const diagram = model.sections[0].blocks[0].text;
    if (diagram.includes('"] --> injected') || diagram.indexOf("Rain") > diagram.indexOf("Cloud")) throw Error("Diagram escaping");
    items.reverse();
    const reordered = run().sections[0].blocks[0].text;
    if (reordered.indexOf("Rain") < reordered.indexOf("Cloud")) throw Error("Stale diagram");
    const result = await mod.renderReport(model,new Map(),document.body);
    const host = document.createElement("div");
    host.id = "rp-print-host";
    host.append(result);
    document.body.replaceChildren(host);
  });
  async function pdfText() {
    const pdf = await page.pdf({preferCSSPageSize:true,printBackground:true});
    const tool = process.env.PDFTOTEXT || (process.platform==="win32" ? "C:/Program Files/Git/mingw64/bin/pdftotext.exe" : "pdftotext");
    const path = join(tmpdir(),"builder-" + crypto.randomUUID() + ".pdf");
    writeFileSync(path,pdf,{flag:"wx"});
    let extracted;
    try { extracted = execFileSync(tool,[path,"-"],{encoding:"utf8"}); }
    finally { unlinkSync(path); }
    return extracted;
  }
  const extracted = await pdfText();
  assert.match(extracted,/Plant name/);
  assert.match(extracted,/Clean/);
  assert.match(extracted,/Public tail/);
  assert.doesNotMatch(extracted,/CANARY/);
  console.log("Public PDF text contains visible rows and zero canaries");
  await page.evaluate(async()=>{
    db.clear();
    const items = Array.from({length:200},(_,i)=>{
      const id="field"+i, title="Field observation "+(i+1);
      rows.push({id,title,type:"note",content:"Clear sky"});
      return {uid:"u"+i,noteId:id,label:title,children:[]};
    });
    db.set("doc:survey",{version:1,value:{schema:1,doc:{title:"Survey",items}}});
    await mount();
  });
  await click("Survey");
  await page.evaluate(()=>document.querySelectorAll(".ri-scroll").forEach(n=>n.scrollTop=n.scrollHeight));
  const retained = async()=>assert.ok(await page.evaluate(()=>
    [...document.querySelectorAll(".ri-scroll")].every(n=>n.scrollTop>3000) &&
    document.activeElement.matches(".ri-entry summary")));
  await notes.last().locator("button").click();
  await retained();
  for (const action of ["Indent","Outdent","Move up","Remove placement"]) {
    await page.keyboard.press("Enter");
    await page.locator(".ri-actions[open]").getByLabel(action,{exact:true}).click();
    await retained();
  }
  const b = await entries.nth(196).boundingBox();
  await notes.last().hover();
  await page.mouse.down();
  await page.mouse.move(b.x+12,b.y+2);
  const marker = page.locator(".ri-drop");
  assert.equal(await marker.textContent(),"→ 197");
  await page.mouse.move(b.x+52,b.y+2);
  assert.equal(await marker.textContent(),"→ 196.1");
  await page.mouse.up();
  await retained();
  assert.equal(await entries.nth(196).locator(".ri-num").innerText(),"196.1");
  await entries.nth(196).dragTo(entries.nth(193));
  await retained();
  assert.equal(await entries.nth(194).locator(".ri-num").innerText(),"194.1");
  console.log("200 placements: scroll, focus, add, move, remove, indent and drag levels passed");
  assert.deepEqual(errors,[]);
  console.log("Document storage, filters, pointer drag, repeats, conflict and missing notes passed");
} finally { await browser.close(); }
