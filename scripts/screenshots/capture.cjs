// Product screenshots for the README, the Polish user guide and the site (NO-227), from the real
// app in a disposable sandbox (docs/AGENT_SANDBOX.md) with a realistic "Studio" dataset.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/screenshots/capture.cjs --lang en|pl --size 1440x900 --out <dir> [--themes paper,night] [--only a,b]
//
// Writes <out>/<shot>-<theme>.png (whole window). Needs a fresh `npm run sandbox:build`.
// In-app Help media stays with scripts/help-media (`npm run help:media -- --sandbox`).
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const picker = require("../cdp/view-picker.cjs");
const { doc, text, paragraph, create, openObject } = require("../demo/lib.cjs");

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const LANG = arg("--lang", "en");
const SIZE = arg("--size", "1440x900");
const OUT = arg("--out", null);
const THEMES = arg("--themes", "paper,night").split(",");
const ONLY = arg("--only", "").split(",").filter(Boolean);
if (!OUT) throw new Error("--out <dir> is required");
fs.mkdirSync(OUT, { recursive: true });
const sandboxCli = (...args) => execFileSync("node", [path.join(__dirname, "../cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const pl = LANG === "pl";
const L = (en, plText) => (pl ? plText : en);
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

const heading = (level, value) => ({ type: "heading", attrs: { level }, content: [text(value)] });
const bullets = (...items) => ({ type: "bulletList", content: items.map((item) => ({ type: "listItem", content: [paragraph(item)] })) });
const checks = (...items) => ({ type: "taskList", content: items.map(([checked, item]) => ({ type: "taskItem", attrs: { checked }, content: [paragraph(item)] })) });
const quote = (value) => ({ type: "blockquote", content: [paragraph(value)] });
const code = (language, value) => ({ type: "codeBlock", attrs: { language }, content: [text(value)] });

const STUDIO = "Studio";
const SHOP = L("Shop website relaunch", "Nowa strona sklepu");
const KICKOFF = L("Kickoff meeting notes", "Notatka ze spotkania z klientem");
const PAYMENTS_NOTE = L("Payment provider comparison", "Porównanie operatorów płatności");

/** The Studio workspace: four projects, dated work with dependencies, planning items, notes. */
async function seedProject(ctx) {
  const studio = await create(ctx, { type: "space", title: STUDIO });
  const shop = await create(ctx, { type: "project", title: SHOP, parentId: studio.id, props: {
    status: "active", baseCurrency: L("EUR", "PLN"), plannedBudget: L(24000, 96000), approvedBudget: L(22000, 90000), openingCash: L(30000, 120000), budgetAlertThreshold: 80,
    _modules: ["notible.views:tasks", "notible.planning:timeline", "notible.planning:milestones", "notible.finance:finance", "notible.whiteboard:board"],
  } });
  return { studio, shop };
}

/** Planning and Finance on from the project's Modules offers (Settings' plugin filter has no room at 1102 px). */
async function turnOnPlugins(page, ctx) {
  await page.reload();
  await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
  const step = (name) => { if (process.env.SHOTS_DEBUG) console.log(`setup: ${name}`); };
  // Through search: right after the reload the tree may not know the workspace has children yet.
  step("open project"); await openObject(ctx, SHOP); await page.waitForTimeout(1200);
  step("project actions"); await page.getByRole("button", { name: "Project actions", exact: true }).click();
  step("modules"); await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
  await page.locator(".cmp-panel").waitFor();
  step("offers");
  for (const offer of ["Timeline", "Finance"]) {
    const row = page.locator(".cmp-offer", { hasText: offer });
    if (await row.count()) { await row.getByRole("button", { name: "Turn on" }).click(); await page.waitForTimeout(2500); }
  }
  await page.locator(".cmp-cancel").click();
}

async function seed(ctx, { studio, shop }) {
  const task = async (title, status, priority, tags, start, due, deps = [], type = "task") => (await create(ctx, { type, title, parentId: shop.id, props: {
    status, priority, tags, ...(start !== null ? { startDate: day(start) } : {}), ...(due !== null ? { due: day(due) } : {}), deps: deps.map((on) => ({ on, kind: "finish-start" })),
  } })).id;
  const gather = await task(L("Gather client requirements", "Zebrać wymagania od klienta"), "done", "high", [L("research", "badania")], -24, -21);
  const mockups = await task(L("Design the mockups", "Zaprojektować makiety"), "done", "high", [L("design", "projekt")], -20, -14, [gather]);
  const signoff = await task(L("Mockup sign-off", "Akceptacja makiet"), "done", "medium", [], -13, -12, [mockups]);
  const home = await task(L("Build the home page", "Wdrożyć stronę główną"), "in-progress", "high", ["frontend"], -10, -1, [signoff]);
  const cart = await task(L("Cart and payments", "Wdrożyć koszyk i płatności"), "in-progress", "urgent", ["frontend", L("payments", "płatności")], -8, 0, [signoff]);
  const testEnv = await task(L("Set up the test environment", "Przygotować środowisko testowe"), "todo", "medium", [L("testing", "testy")], 0, 3);
  const copy = await task(L("Product copy and photos", "Teksty i zdjęcia produktów"), "todo", "medium", [L("content", "treści")], 1, 8);
  const phones = await task(L("Test on phones", "Testy na telefonach"), "blocked", "high", [L("testing", "testy")], 4, 7, [home, cart, testEnv]);
  await task(L("Fixes after testing", "Poprawki po testach"), "todo", "medium", ["frontend"], 8, 11, [phones]);
  await task(L("Contact form doesn't send on Safari", "Formularz kontaktowy nie wysyła się w Safari"), "open", "high", [], null, 1, [], "issue");
  await task(L("Product photos load slowly", "Zdjęcia produktów ładują się wolno"), "open", "medium", [], null, 6, [copy], "issue");
  await create(ctx, { type: "milestone", title: L("Shop launch", "Premiera sklepu"), parentId: shop.id, props: { targetDate: day(14), status: "planned" } });
  await create(ctx, { type: "release", title: L("Version 1.0 of the shop", "Wersja 1.0 sklepu"), parentId: shop.id, props: { targetDate: day(14), status: "planned" } });
  await create(ctx, { type: "cycle", title: L("Build sprint", "Sprint wdrożenia"), parentId: shop.id, props: { startDate: day(-10), targetDate: day(4), status: "active" } });

  await create(ctx, { type: "note", title: KICKOFF, parentId: shop.id, props: { tags: [L("meeting", "spotkanie")] }, content: doc(
    heading(2, L("Decisions", "Ustalenia")),
    bullets(L("Launch on the 19th, with the winter collection already in the shop.", "Premiera 19., z zimową kolekcją już w sklepie."), L("Card payments and BLIK at launch; PayPal can wait for the next release.", "Płatność kartą i BLIK-iem na start; PayPal w następnym wydaniu."), L("The client sends product photos by Friday.", "Klient przysyła zdjęcia produktów do piątku.")),
    heading(2, L("To do before the next call", "Do zrobienia przed następną rozmową")),
    checks([true, L("Share the mockups with the client", "Wysłać makiety do akceptacji")], [true, L("Confirm the payment provider", "Potwierdzić operatora płatności")], [false, L("Prepare the test environment", "Przygotować środowisko testowe")], [false, L("Write the product copy for the top 20 items", "Napisać teksty do 20 najważniejszych produktów")]),
    quote(L("What matters most: checkout in three steps.", "Najważniejsze, żeby zakup dało się zrobić w trzech krokach.")),
    heading(2, L("Orders report", "Raport zamówień")),
    paragraph(L("The query the client asked for, to check last month's orders:", "Zapytanie, o które prosił klient, do sprawdzenia zamówień z ostatniego miesiąca:")),
    code("sql", "SELECT c.name, COUNT(o.id) AS orders, SUM(o.total) AS spent\nFROM customers c\nJOIN orders o ON o.customer_id = c.id\nWHERE o.created_at >= date('now', '-1 month')\nGROUP BY c.id, c.name\nORDER BY spent DESC\nLIMIT 10;"),
  ) });
  await create(ctx, { type: "note", title: L("Design decisions", "Decyzje projektowe"), parentId: shop.id, content: doc(
    paragraph(`${L("Three product categories on the home page, as agreed in", "Trzy kategorie produktów na stronie głównej, jak ustaliliśmy w")} [[${KICKOFF}]].`),
  ) });
  const shopResearch = await create(ctx, { type: "folder", title: "Research", parentId: shop.id });
  await create(ctx, { type: "note", title: L("Competitor shops", "Sklepy konkurencji"), parentId: shopResearch.id });

  const photo = await create(ctx, { type: "project", title: L("Product photo shoot", "Sesja zdjęciowa produktów"), parentId: studio.id, props: { status: "active", _modules: ["notible.views:tasks", "notible.planning:timeline"] } });
  await create(ctx, { type: "task", title: L("Shot list", "Lista ujęć"), parentId: photo.id, props: { status: "in-progress", priority: "high", due: day(0) } });
  await create(ctx, { type: "task", title: L("Book the studio", "Zarezerwować studio"), parentId: photo.id, props: { status: "todo", priority: "medium", due: day(6) } });
  const brand = await create(ctx, { type: "project", title: L("Brand refresh", "Odświeżenie marki"), parentId: studio.id, props: { status: "planned", _modules: ["notible.views:tasks"] } });
  const brandResearch = await create(ctx, { type: "folder", title: "Research", parentId: brand.id });
  await create(ctx, { type: "note", title: L("Logo references", "Inspiracje do logo"), parentId: brandResearch.id });
  await create(ctx, { type: "task", title: L("Pick the new typeface", "Wybrać nowy krój pisma"), parentId: brand.id, props: { status: "todo", priority: "low", due: day(9) } });
  const news = await create(ctx, { type: "project", title: L("Newsletter template", "Szablon newslettera"), parentId: studio.id, props: { status: "planned", _modules: ["notible.views:tasks"] } });
  await create(ctx, { type: "task", title: L("Draft the template", "Przygotować szablon"), parentId: news.id, props: { status: "todo", priority: "medium", due: day(11) } });
  await create(ctx, { type: "task", title: L("Renew the domain", "Odnowić domenę"), parentId: studio.id, props: { status: "todo", priority: "high", due: day(20) } });
  await create(ctx, { type: "note", title: PAYMENTS_NOTE, parentId: studio.id, content: doc(
    paragraph(L("Fees, payout times and refunds for the shop.", "Prowizje, czas wypłat i zwroty dla sklepu.")),
    paragraph(L("Stripe, Przelewy24 and PayU side by side.", "Stripe, Przelewy24 i PayU obok siebie.")),
  ) });
  return { shop: shop.id };
}

/** Costs, income and time: added only before the finance shots, so the other shots' sidebar stays tidy. */
let financeSeeded = false;
async function seedFinance(ctx, shopId) {
  if (financeSeeded) return;
  financeSeeded = true;
  for (const [kind, title, amount, offset, category] of [
    ["income", L("Client deposit", "Zaliczka od klienta"), L(9000, 36000), -20, L("sales", "sprzedaż")],
    ["cost", L("Hosting for a year", "Hosting na rok"), L(1200, 4800), -15, L("infrastructure", "infrastruktura")],
    ["cost", L("Product photo session", "Sesja zdjęciowa produktów"), L(2600, 10400), -5, L("content", "treści")],
  ]) await create(ctx, { type: "financial_entry", title, parentId: shopId, props: { kind, amount, currency: L("EUR", "PLN"), date: day(offset), category, status: "paid" } });
  await create(ctx, { type: "time_entry", title: L("Home page build", "Wdrożenie strony głównej"), parentId: shopId, props: { date: day(-3), person: "Ada", hours: 12, billable: true, billableRate: L(80, 320), costRate: L(45, 180), currency: L("EUR", "PLN") } });
}

const escape = (value) => value.split("").map((ch) => ("\\^$.|?*+()[]{}".includes(ch) ? `\\${ch}` : ch)).join("");
/** Open an item from the sidebar, expanding only the containers on its way (the labels are always English). */
async function open(page, title, path = []) {
  for (const parent of path) {
    const toggle = page.locator(`.core-sidebar button[aria-label="Expand ${parent}"]`);
    if (await toggle.count()) { await toggle.first().click(); await page.waitForTimeout(300); }
  }
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${escape(title)}$`) }) }).first().click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(900);
}
async function collapse(page, title) {
  const toggle = page.locator(`.core-sidebar button[aria-label="Collapse ${title}"]`);
  if (await toggle.count()) await toggle.first().click();
}
async function view(page, label) {
  if ((await picker.trigger(page).innerText()).trim() !== label) await picker.chooseView(page, label);
  await page.waitForTimeout(900);
}
const openShop = (page) => open(page, SHOP, [STUDIO]);

// Finance shots last: their entries are created just before them.
const SHOTS = [
  ["workspace", async (page) => { await open(page, STUDIO); }],
  ["project", async (page) => { await openShop(page); await view(page, L("Tasks", "Zadania")); }],
  ["quick-add", async (page) => {
    await openShop(page); await view(page, L("Tasks", "Zadania"));
    await page.locator(".plugin-view-quick-add").first().click();
    await page.keyboard.type(L("Set up shipping rates", "Ustawić koszty wysyłki"), { delay: 15 });
  }, async (page) => { await page.keyboard.press("Escape"); }],
  ["list", async (page) => { await openShop(page); await view(page, L("Tasks", "Zadania")); await picker.showAs(page, L("List", "Lista")); await page.waitForTimeout(700); },
    async (page) => { await picker.showAs(page, "Kanban"); }],
  ["timeline", async (page) => { await openShop(page); await view(page, L("Timeline", "Oś czasu")); }],
  ["planning", async (page) => { await openShop(page); await view(page, L("Planning", "Planowanie")); }],
  ["notes", async (page) => { await openShop(page); await view(page, L("Notes", "Notatki")); }],
  ["editor", async (page) => { await open(page, KICKOFF, [STUDIO, SHOP]); }, async (page) => { await collapse(page, SHOP); }],
  ["note", async (page) => {
    await open(page, KICKOFF, [STUDIO, SHOP]);
    // Down to the backlinks (Design decisions links here), keeping the checklist above them.
    await page.locator(".core-backlinks").evaluate((el) => el.scrollIntoView({ block: "end" }));
    await page.waitForTimeout(400);
  }, async (page) => { await collapse(page, SHOP); }],
  // From the folder's ⋯ menu: the note header's Move to… opens its list under the sidebar (follow-up card).
  ["move-to", async (page) => {
    await open(page, "Research", [STUDIO, L("Brand refresh", "Odświeżenie marki")]);
    await page.getByRole("button", { name: "Folder actions", exact: true }).click();
    await page.getByRole("menuitem", { name: L("Move to…", "Przenieś do…"), exact: true }).click();
    await page.waitForTimeout(500);
    await page.keyboard.type(L("shop", "sklep"), { delay: 30 });
    await page.waitForTimeout(800);
  }, async (page) => { await page.keyboard.press("Escape"); await collapse(page, L("Brand refresh", "Odświeżenie marki")); }],
  ["finance", async (page, ctx, ids) => { await seedFinance(ctx, ids.shop); await openShop(page); await view(page, L("Finance", "Finanse")); }],
  ["finance-entries", async (page, ctx, ids) => {
    await seedFinance(ctx, ids.shop); await openShop(page); await view(page, L("Finance", "Finanse"));
    await page.locator(".pd-card h3", { hasText: L("Entries", "Wpisy") }).last().scrollIntoViewIfNeeded();
  }],
];

(async () => {
  const name = `claude-shots-${LANG}-${SIZE.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", SIZE));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(12000);
  const ctx = { page, invoke: (command, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]) };
  let failed = false;
  const setTheme = async (theme) => {
    await page.evaluate(([language, value]) => { localStorage.setItem("notible-language", language); localStorage.setItem("notible-core-theme", value); }, [LANG, theme]);
    await page.reload();
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    await page.waitForTimeout(1200);
  };
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    const base = await seedProject(ctx);
    await turnOnPlugins(page, ctx);
    const ids = await seed(ctx, base);
    for (const [shot, steps, after] of SHOTS) {
      if (ONLY.length && !ONLY.includes(shot)) continue;
      for (const theme of THEMES) {
        try {
          await setTheme(theme);
          await steps(page, ctx, ids);
          await page.mouse.move(2, 2);
          // No stray focus ring on a plain view (the quick-add and Move to… shots keep their input focused).
          if (!["quick-add", "move-to"].includes(shot)) await page.evaluate(() => document.activeElement?.blur?.());
          await page.waitForTimeout(600);
          await page.screenshot({ path: path.join(OUT, `${shot}-${theme}.png`) });
          console.log(`ok ${shot}-${theme}`);
        } catch (error) {
          failed = true;
          console.log(`FAIL ${shot}-${theme}: ${error.message.split("\n")[0]}`);
        }
        await after?.(page).catch(() => {});
      }
    }
  } catch (error) {
    failed = true;
    console.log(`FAIL setup: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: path.join(OUT, "setup-failed.png") }).catch(() => {});
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", name);
  }
  process.exit(failed ? 1 : 0);
})();
