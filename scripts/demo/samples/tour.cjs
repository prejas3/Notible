// npm run demo -- --tour --name codex-tour-11 --lang pl
const { create, verify, openObject, path } = require("../lib.cjs");
const { documentFromText } = require("../../../mcp-server/core-document.js");
const { noteFingerprint } = require("../../../mcp-server/lib.js");
const { DatabaseSync } = require("node:sqlite");
const { tmpdir } = require("node:os");

// Simulate a cleanup already approved in this disposable profile. No AI client or grants.
async function trashSamples(ctx, info, draft, held) {
  const root = path.join(tmpdir(), "notible-sandboxes");
  if (path.dirname(info.dir) !== root || new URL(info.cdp).port === "9222") throw Error("Expected a disposable sandbox");
  await ctx.invoke("move_to_trash", { ids: [draft.id] });
  await ctx.invoke("move_to_trash", { ids: [held.id] });
  const row = (await ctx.invoke("trash_snapshot")).find(item => item.id === held.id);
  const db = new DatabaseSync(path.join(info.dir, "data", "notible.db"));
  try {
    db.exec("BEGIN IMMEDIATE");
    const items = [{ id: row.id, title: row.title, trashed_at: row.trashed_at, version_after: noteFingerprint(db, row.id) }];
    db.prepare("UPDATE trash_origin SET ai=1 WHERE id=?").run(row.id);
    db.prepare("INSERT INTO mcp_cleanup_undo(operation_id,request_id,executed_at,undo_until,items) VALUES(?,?,?,?,?)")
      .run(row.batch, "tour-" + row.id, row.trashed_at, Date.now() + 86400000, JSON.stringify(items));
    db.exec("COMMIT");
  } finally { db.close(); }
  const trash = await ctx.invoke("trash_snapshot");
  if (!trash.some(r => r.id === held.id && r.ai && r.until > Date.now()) ||
      !trash.some(r => r.id === draft.id && !r.ai)) throw Error("Missing Trash examples");
}

async function run(ctx, info) {
  const today = new Date();
  const day = offset => {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
  };
  const ids = [];
  async function add(type, title, parent, props = {}, content) {
    const obj = await create(ctx, { type, title, parentId: parent?.id ?? null, props, ...(content && { content }) });
    ids.push(obj.id);
    return obj;
  }
  const note = (title, body, parent, ...tags) => add("note", title, parent, { tags }, documentFromText(body));
  const taskType = (await ctx.invoke("list_types")).find(type => type.name === "task");
  if (!taskType?.plugin_fields?.includes("storyPoints")) throw Error("Estimates plugin did not register Story points");
  const workspace = await add("space", "Studio Rzeka");
  const folder = await add("folder", "Materiały terenowe", workspace);
  const archive = await add("folder", "Wywiady", folder);
  const projects = [
    ["Festiwal nad Wisłą", "Zamówić scenę", "Odebrać plakaty", "Próba dźwięku", "Lista gości"],
    ["River Atlas", "Check coordinates", "Review map legend", "Publish field guide", "Choose cover"],
    ["Podcast • Głosy miasta", "Zmontować intro", "Nagrać rozmowę", "Dodać napisy", "Wybrać motyw"],
  ];
  const boards = [];
  for (const [title, ...tasks] of projects) {
    const project = await add("project", title, workspace, {
      status: "in-progress", start: day(-10), due: day(14), baseCurrency: "PLN", approvedBudget: 18000,
      _views: ["kanban", "list"].map(layout => ({ id: layout, name: layout[0].toUpperCase() + layout.slice(1), layout, typeFilter: "task" })),
    });
    boards.push(project);
    for (const [i, task] of tasks.entries()) {
      await add("task", task, project, {
        status: ["in-progress", "todo", "review", "todo"][i], priority: ["urgent", "high", "medium", "low"][i],
        ...(i === 0 && { storyPoints: 5 }),
        ...(i < 3 && { start: day(i - 4), due: day([-2, 0, 3][i]) }), estimate: i + 2, tags: ["studio"],
      });
    }
  }
  const [festival, atlas, podcast] = boards;
  await add("task", "Potwierdzić lokalizację", festival, { status: "done", due: day(-3) });
  await add("issue", "Brak zasilania przy scenie", festival, { status: "open", severity: "major", due: day(1) });
  await add("milestone", "Otwarcie festiwalu", festival, { status: "todo", due: day(7) });
  for (const [title, kind, amount] of [["Wynajem nagłośnienia", "cost", 3200], ["Grant miejski", "income", 12500]]) {
    await add("financial_entry", title, festival, { kind, amount, currency: "PLN", date: day(-1), status: "paid", category: "Produkcja" });
  }
  await add("time_entry", "Projekt sceny", festival, { person: "Ada", hours: 6, billable: true, billableRate: 160, costRate: 90, currency: "PLN", date: day(0) });
  await add("whiteboard", "Od pomysłu do premiery", podcast, {}, JSON.stringify({
    version: 1, viewport: { x: 0, y: 0, zoom: 1 },
    nodes: ["Wywiad", "Montaż", "Premiera"].map((text, i) => ({ id: String(i), kind: "card", x: 50 + 240 * i, y: 80 + 60 * i, width: 180, height: 100, text })),
    edges: [{ id: "a", from: "0", to: "1" }, { id: "b", from: "1", to: "2" }],
  }));
  for (const [i, title] of ["Spacer nad rzeką", "Read ten pages", "Dziennik nagrań"].entries()) {
    await add("habit", title, null, { $: { graphExclude: true }, schedule: { kind: "daily" }, days: [-5, -3, -2, -1, ...(i === 2 ? [0] : [])].map(day) });
  }
  await add("notible.schemas.schema", "Karta rozmowy", null, { targetType: "note", titlePattern: "REC/{counter:3}/{yyyy}", counterReset: "never", defaultTags: ["wywiad"] });
  await add("notible.schemas.schema", "Review", null, { targetType: "task", titlePattern: "REV-{counter:3}", counterReset: "never", defaultProps: { priority: "high", status: "todo" } });
  const png = await ctx.page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 210;
    const g = canvas.getContext("2d");
    g.fillStyle = "#143d45";
    g.fillRect(0, 0, 720, 210);
    g.fillStyle = "#ffcc7c";
    g.beginPath();
    g.arc(570, 82, 50, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#f3ecd2";
    g.font = "bold 40px Georgia";
    g.fillText("Studio Rzeka", 42, 84);
    for (let i = 0; i < 6; i++) {
      const y = 116 + 15 * i;
      g.strokeStyle = "#68b9b3";
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(180, y + 100, 440, y - 100, 720, y + 30);
      g.stroke();
    }
    return canvas.toDataURL().split(",")[1];
  });
  // The disposable profile lives outside the installed app’s asset scope.
  await note("Plakat festiwalu", "![Studio Rzeka](data:image/png;base64," + png + ")\nWersja do druku • papier matowy", festival, "grafika");
  await note("Pakowanie", "- [x] Statyw\n- [ ] Mikrofon kierunkowy\n- [ ] Baterie AA\n- [ ] Karty pamięci", folder, "sprzęt");
  await note("Plan nagrań", "| Godzina | Miejsce | Osoba |\n| --- | --- | --- |\n| 08:00 | Most | Ewa |\n| 11:30 | Przystań | Marek |", podcast, "plan");
  const block = (title, language, lines) => ["## " + title, "```" + language, ...lines, "```"].join("\n");
  await note("Code lab", [
    block("Python • średni poziom wody", "python", [
      "levels = [161, 163, 165]", "average = sum(levels) / len(levels)", 'print(f"{average:.1f} cm")',
    ]),
    block("JSON • sformatuj pomiar i posortuj klucze", "json", [
      '{"station":"Most","unit":"cm","level":163,"location":{"river":"Wisła","city":"Warszawa"}}',
    ]),
    block("SQL • pomiary powyżej 160 cm", "sql", [
      "SELECT station, level FROM readings WHERE level > 160 ORDER BY level DESC;",
    ]),
    block("TypeScript • porównaj zawijanie z przewijaniem", "typescript", [
      'const stations = ["Przystań", "Plaża", "Most"];',
      'const reports = stations.map((station, index) => ({ station, level: [161, 163, 165][index], unit: "cm", river: "Wisła", city: "Warszawa", source: "Studio Rzeka", verified: true, description: "Poranny odczyt przed rozpoczęciem nagrań terenowych" }));',
    ]),
    block("Stacje • zaznacz wiersze i posortuj", "text", ["Przystań", "Most", "Bulwary", "Plaża"]),
  ].join("\n\n"), atlas, "code");
  await note("Mermaid • Od pomiaru do mapy", [
    block("Przebieg pracy", "mermaid", [
      "flowchart LR", "  A[Pomiar] --> B{Poprawny?}", "  B -->|Tak| C[Mapa]", "  B -->|Nie| A",
    ]),
    block("Przesyłanie danych", "mermaid", [
      "sequenceDiagram", "  Ewa->>Atlas: Zapisz pomiar", "  Atlas->>Mapa: Odśwież poziom wody", "  Mapa-->>Ewa: Gotowe",
    ]),
    block("Stan raportu", "mermaid", [
      "stateDiagram-v2", "  [*] --> Szkic", "  Szkic --> Korekta", "  Korekta --> Publikacja", "  Publikacja --> [*]",
    ]),
    block("Ćwiczenie • dopisz brakujący nawias ] po słowie Mapa", "mermaid", [
      "flowchart LR", "  A[Pomiar] --> B[Mapa",
    ]),
  ].join("\n\n"), atlas, "mermaid");
  await note("Głos przewoźnika", "> Nad wodą wszystko słychać dwa razy.\n\nPosłuchaj od 03:15. Zobacz [[Plan nagrań]].", archive, "wywiad");
  await note("Field methods", "1. Record the time.\n2. Photograph the gauge.\n3. Compare with [IMGW](https://hydro.imgw.pl/).\n\nSee [[River log]].", atlas, "research");
  await note("River log", Array.from({ length: 14 }, (_, i) =>
    "## " + day(i - 13) + " • " + ["Most", "Przystań", "Plaża"][i % 3] +
    "\nWater level: " + (143 + i * 2) + " cm. " +
    ["Morning fog obscured the opposite bank. Repeat the panorama at noon.", "Fresh willow shoots mark the high-water line. Save the reference photo.", "The ferry wake reached the sensor. Use the reading from before departure."][i % 3]
  ).join("\n\n"), folder, "research", "Wisła");
  await note("Paleta barw", "Atrament #143D45 • woda #68B9B3 • słońce #FFCC7C", festival, "grafika");
  await note("Rozmowa z Ewą", "- Jak zmienił się brzeg?\n- Gdzie cumowały łodzie?\n- Który dźwięk pamiętasz najlepiej?", archive, "wywiad");
  await note("Transport", "Tramwaj 7 • zbiórka o 07:15 przy moście.", folder, "plan");
  const home = "Studio Rzeka • Start";
  await note(home, "# Nad Wisłą\nTrzy projekty, jeden brzeg. Otwórz Studio Rzeka w drzewie po lewej.\n\n## Festiwal nad Wisłą\n[[Plakat festiwalu]] i [[Pakowanie]] • sprawdź też budżet i terminy w projekcie.\n\n## River Atlas\n[[Field methods]] · [[River log]] · [[Code lab]] · [[Mermaid • Od pomiaru do mapy]]\n\n## Głosy miasta\n[[Plan nagrań]] · [[Głos przewoźnika]] · [[Rozmowa z Ewą]]\n\n> Nad wodą wszystko słychać dwa razy.", null, "start");
  await verify(ctx, ids);
  const draft = await note("Stary kosztorys", "Wersja sprzed przyznania grantu.", festival);
  const held = await note("AI • Kopia transkrypcji", "Duplikat wywiadu z przewoźnikiem.", archive);
  await trashSamples(ctx, info, draft, held);
  await ctx.page.reload();
  await ctx.page.locator(".core-list-heading-link").first().click();
  await openObject(ctx, "Plakat festiwalu");
  await ctx.page.locator(".core-editor-content img").evaluate(image => image.decode(), null, { timeout: 8000 });
  await openObject(ctx, "Code lab");
  for (const lang of ["python", "json", "sql", "typescript", "text"]) {
    await ctx.page.locator(`pre.core-code-block[data-lang="${lang}"]`).waitFor({ timeout: 8000 });
  }
  await openObject(ctx, "Mermaid • Od pomiaru do mapy");
  await ctx.page.waitForFunction(() => document.querySelectorAll(".core-code-render .core-mermaid-diagram svg").length === 3 &&
    document.querySelectorAll(".core-code-render .core-mermaid-diagram-error").length === 1, null, { timeout: 20000 });
  await openObject(ctx, home);
  await ctx.page.locator(".core-editor-content").getByText("Nad Wisłą", { exact: true }).first().waitFor({ timeout: 8000 });
  console.log(`Tour: ${ids.length - 2} live objects and 2 Trash entries`);
}

module.exports = { name: "Studio Rzeka • 1.1", run };
