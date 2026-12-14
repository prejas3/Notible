// Scenario: NO-222 project toolbar in one row, with "Filter and sort" quick chips.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/views-toolbar.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size and theme: the toolbar is one row (view picker + count, layout icons, search icon,
// Filter and sort, New task, ⋯) with no "N items" row and no row of board arrows; overdue dates
// are red and finished ones are not; the Due chips count and filter (Overdue, This week, No deadline =
// open work without a date), Due chips add up and Priority narrows; Show replaces the "Showing"
// picker and "All types" fits on one line in EN and PL; Escape closes Filter and sort and ⋯, and
// opening one closes the other; Sort stays in the Table layout and the toolbar keeps its height;
// a quick filter survives a reload. Needs a fresh `npm run sandbox:build`. Exit code 1 on failure.
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { showAs } = require("../view-picker.cjs");

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SIZES = arg("--sizes", "1024x700,1920x1080").split(",");
const THEMES = arg("--themes", "paper,night").split(",");
const shotsAt = arg("--shots", null);
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
const sandboxCli = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const CREATE = { name: "Create a note, folder or project", exact: true };
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${detail ? ` ${detail}` : ""}`); if (!ok) failures.push(message); };

async function seed(page) {
  await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
    const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const project = await invoke("create_object", { type: "project", title: "Shop relaunch", content: doc, props: "{}", parentId: null });
    const tasks = [
      ["Overdue A", { status: "todo", priority: "high", due: day(-20) }],
      ["Overdue B", { status: "in-progress", due: day(-30) }],
      ["Done late", { status: "done", due: day(-25) }],
      ["Today one", { status: "todo", priority: "low", due: day(0) }],
      ["Today two", { status: "todo", due: day(0) }],
      ["Undated 1", { status: "todo", priority: "high" }],
      ["Undated 2", { status: "in-progress" }],
      ["Undated 3", { status: "todo" }],
      ["Done undated", { status: "done" }],
    ];
    for (const [title, props] of tasks) await invoke("create_object", { type: "task", title, content: doc, props: JSON.stringify(props), parentId: project.id });
    await invoke("create_object", { type: "issue", title: "Bug undated", content: doc, props: "{}", parentId: project.id });
  });
}

async function runSize(size) {
  const name = `claude-vt-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.getByRole("button", CREATE).waitFor({ timeout: 30000 });
    await seed(page);
    for (const theme of THEMES) {
      for (const language of theme === THEMES[0] ? ["en", "pl"] : ["en"]) {
        await runTheme(page, size, theme, language);
      }
    }
    check(errors.length === 0, `[${size}] no page errors`, errors.join(" | "));
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

async function runTheme(page, size, theme, language) {
  const tag = `${size}-${theme}-${language}`;
  const en = language === "en";
  const L = en
    ? { filter: "Filter and sort", all: "All types", overdue: "Overdue", week: "This week", noDate: "No deadline", high: "High", more: "More actions", search: "Search", title: "Title", table: "Table", kanban: "Kanban", task: "Task", issue: "Issue" }
    : { filter: "Filtruj i sortuj", all: "Wszystkie typy", overdue: "Po terminie", week: "W tym tygodniu", noDate: "Bez terminu", high: "Wysoki", more: "Więcej działań", search: "Szukaj", title: "Tytuł", table: "Tabela", kanban: "Kanban", task: "Zadanie", issue: "Zgłoszenie" };
  await page.evaluate(({ theme, language }) => { localStorage.setItem("notible-core-theme", theme); localStorage.setItem("notible-language", language); }, { theme, language });
  await page.reload();
  await page.getByRole("button", { name: en ? CREATE.name : /./ }).first().waitFor({ timeout: 30000 });
  await page.locator(".core-object-row", { hasText: "Shop relaunch" }).first().click();
  const board = page.locator(".plugin-view-kanban").first();
  await board.waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  const shot = async (label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };
  const cards = () => page.locator(".plugin-view-kanban-card").allInnerTexts();
  const filterButton = page.getByRole("button", { name: new RegExp(`^${L.filter}`) });
  const panel = page.getByRole("dialog", { name: L.filter });
  const chip = (label) => panel.getByRole("button", { name: new RegExp(`^${label}( \\d+)?$`) });
  const toolbarRow = () => page.evaluate(() => {
    const bar = document.querySelector(".plugin-view-toolbar");
    const kids = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0 && !el.classList.contains("plugin-view-toolbar-gap"));
    const mids = kids.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    const box = bar.getBoundingClientRect();
    const overflow = kids.some((el) => el.getBoundingClientRect().right > box.right + 1);
    return { height: Math.round(box.height), spread: Math.max(...mids) - Math.min(...mids), overflow, bottom: box.bottom };
  });

  // One row, nothing between it and the board.
  const row = await toolbarRow();
  check(row.height <= 52 && row.spread <= 4 && !row.overflow, `[${tag}] the toolbar is one row`, JSON.stringify(row));
  const gap = await page.evaluate(() => {
    const bar = document.querySelector(".plugin-view-toolbar").getBoundingClientRect();
    const frame = document.querySelector(".plugin-view-kanban-frame").getBoundingClientRect();
    return { gap: Math.round(frame.top - bar.bottom), summary: document.querySelectorAll(".plugin-view-summary").length, arrowsRow: document.querySelectorAll(".plugin-view-kanban-scroll").length };
  });
  check(gap.summary === 0 && gap.arrowsRow === 0 && gap.gap <= 16, `[${tag}] no item-count row or arrow row above the board`, JSON.stringify(gap));
  const count = await page.locator(".plugin-view-count").innerText();
  check(count.trim() === "9", `[${tag}] the count sits next to the view name (9 tasks)`, count);
  const edges = await page.evaluate(() => {
    const boardEl = document.querySelector(".plugin-view-kanban");
    const scrolls = boardEl.scrollWidth > boardEl.clientWidth + 1;
    const right = document.querySelector(".plugin-view-kanban-edge.is-right");
    const frame = document.querySelector(".plugin-view-kanban-frame").getBoundingClientRect();
    const r = right?.getBoundingClientRect();
    return { scrolls, right: Boolean(right), left: Boolean(document.querySelector(".plugin-view-kanban-edge.is-left")), onEdge: r ? r.top >= frame.top && r.bottom <= frame.bottom && Math.abs(r.right - frame.right) <= 12 : null };
  });
  check(edges.scrolls ? edges.right && !edges.left && edges.onEdge : !edges.right && !edges.left, `[${tag}] board arrows sit on its edge only when it scrolls`, JSON.stringify(edges));

  // Overdue dates are red; a finished one is not.
  const reds = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--notible-danger)";
    document.querySelector(".plugin-domain-view").append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    const chipOf = (title) => [...document.querySelectorAll(".plugin-view-kanban-card")].find((card) => card.textContent.includes(title))?.querySelector(".plugin-view-meta-chip:last-child");
    const color = (title) => { const el = chipOf(title); return el ? getComputedStyle(el).color : null; };
    return { danger, overdueA: color("Overdue A"), overdueB: color("Overdue B"), doneLate: color("Done late"), today: color("Today one") };
  });
  check(reds.overdueA === reds.danger && reds.overdueB === reds.danger && reds.doneLate !== reds.danger && reds.today !== reds.danger, `[${tag}] overdue dates are red, finished and today's are not`, JSON.stringify(reds));

  // Filter and sort: counts and chips.
  await filterButton.click();
  await panel.waitFor();
  const counts = { overdue: await chip(L.overdue).innerText(), week: await chip(L.week).innerText(), noDate: await chip(L.noDate).innerText() };
  check(/\b2$/.test(counts.overdue.trim()) && /\b2$/.test(counts.week.trim()) && /\b3$/.test(counts.noDate.trim()), `[${tag}] Due chips count Overdue 2, This week 2, No deadline 3`, JSON.stringify(counts));
  const fit = await panel.evaluate((el) => [...el.querySelectorAll(".plugin-view-chip")].map((c) => ({ text: c.textContent, tall: c.getBoundingClientRect().height > 32, cut: c.scrollWidth > c.clientWidth + 1 })).filter((c) => c.tall || c.cut));
  check(fit.length === 0, `[${tag}] every chip, "${L.all}" included, fits on one line`, JSON.stringify(fit));
  const inView = await panel.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
  check(inView, `[${tag}] the Filter and sort panel stays inside the window`);
  await shot("filter-panel");
  if (en) {
    await chip(L.noDate).click();
    await page.waitForTimeout(400);
    let shown = await cards();
    check(shown.length === 3 && shown.every((text) => text.includes("Undated")), `[${tag}] No deadline shows the 3 open undated tasks`, String(shown.length));
    await chip(L.overdue).click();
    await page.waitForTimeout(400);
    shown = await cards();
    check(shown.length === 5, `[${tag}] Overdue or No deadline: 5 tasks`, String(shown.length));
    await chip(L.high).click();
    await page.waitForTimeout(400);
    shown = await cards();
    check(shown.length === 2 && shown.some((text) => text.includes("Overdue A")) && shown.some((text) => text.includes("Undated 1")), `[${tag}] and High: 2 tasks`, String(shown.length));
    const badge = await filterButton.innerText();
    check(/3\s*$/.test(badge.trim()), `[${tag}] the button counts 3 active chips`, badge);
    await shot("filtered");
    // Escape closes the panel and returns focus to its button.
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    check(await filterButton.evaluate((el) => el === document.activeElement), `[${tag}] Escape closes Filter and sort and focuses its button`);
    // The filter survives a reload.
    await page.reload();
    await page.locator(".core-object-row", { hasText: "Shop relaunch" }).first().click().catch(() => {});
    await board.waitFor({ timeout: 20000 });
    await page.waitForTimeout(600);
    check((await cards()).length === 2, `[${tag}] the quick filter is saved on the view`);
    await filterButton.click();
    await panel.getByRole("button", { name: "Clear filters", exact: true }).click();
    await page.waitForTimeout(400);
    check((await cards()).length === 9, `[${tag}] Clear filters brings back all 9`);
    // Show: All types brings in the issue, Task takes it out again.
    await chip(L.all).click();
    await page.waitForTimeout(600);
    check((await cards()).some((text) => text.includes("Bug undated")), `[${tag}] Show: All types includes the issue`);
    await chip(L.task).click();
    await page.waitForTimeout(600);
    check(!(await cards()).some((text) => text.includes("Bug undated")), `[${tag}] Show: Task leaves it out`);
  }
  // One menu at a time, Escape closes ⋯.
  if (!(await panel.isVisible())) await filterButton.click();
  await page.getByRole("button", { name: L.more, exact: true }).click();
  await page.waitForTimeout(150);
  check(!(await panel.isVisible()) && await page.locator(".plugin-view-more-menu").isVisible(), `[${tag}] opening ⋯ closes Filter and sort`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  check(await page.locator(".plugin-view-more-menu").count() === 0, `[${tag}] Escape closes ⋯`);
  // Search is an icon that opens a box; Escape closes it again.
  await page.getByRole("button", { name: L.search, exact: true }).click();
  const box = page.getByRole("searchbox", { name: L.search });
  check(await box.evaluate((el) => el === document.activeElement), `[${tag}] the search icon opens a focused box`);
  check((await toolbarRow()).spread <= 4, `[${tag}] the toolbar stays one row with search open`);
  await box.press("Escape");
  check(await box.count() === 0, `[${tag}] Escape closes the empty search box`);

  // Table: Sort is still offered, the toolbar keeps its height, and the chosen sort orders the rows.
  const before = (await toolbarRow()).height;
  await showAs(page, L.table);
  await page.locator(".plugin-view-table").waitFor();
  await page.waitForTimeout(400);
  check(Math.abs((await toolbarRow()).height - before) <= 1, `[${tag}] switching to Table does not change the toolbar's height`);
  const tableRed = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".plugin-view-table tbody tr")].find((tr) => tr.textContent.includes("Overdue B"));
    const late = [...document.querySelectorAll(".plugin-view-table tbody tr")].find((tr) => tr.textContent.includes("Done late"));
    const field = (tr) => tr?.querySelector(".plugin-view-table-due .nb-control-trigger, .plugin-view-table-due");
    const probe = document.createElement("span");
    probe.style.color = "var(--notible-danger)";
    document.querySelector(".plugin-domain-view").append(probe);
    const danger = getComputedStyle(probe).color;
    probe.remove();
    return { danger, overdue: field(row) && getComputedStyle(field(row)).color, done: field(late) && getComputedStyle(field(late)).color, cls: row?.querySelector(".plugin-view-table-due")?.className };
  });
  check(tableRed.overdue === tableRed.danger && tableRed.done !== tableRed.danger, `[${tag}] overdue dates are red in the Table too`, JSON.stringify(tableRed));
  await filterButton.click();
  await panel.getByRole("group", { name: en ? "Sort" : "Sortuj" }).getByRole("button", { name: L.title, exact: true }).click();
  await page.waitForTimeout(600);
  const titles = await page.locator(".plugin-view-table tbody tr td:first-child").allInnerTexts();
  const real = titles.map((text) => text.trim()).filter((text) => text && !text.startsWith("+"));
  check(real.length >= 9 && real.join("|") === [...real].sort((a, b) => a.localeCompare(b)).join("|"), `[${tag}] Sort by Title orders the table`, real.slice(0, 4).join(", "));
  await shot("table");
  await panel.getByRole("group", { name: en ? "Sort" : "Sortuj" }).getByRole("button", { name: en ? "Manual" : "Ręcznie", exact: true }).click();
  await page.keyboard.press("Escape");
  await showAs(page, L.kanban);
  await board.waitFor();
  await page.waitForTimeout(300);
  await shot("board");
}

(async () => {
  try {
    for (const size of SIZES) await runSize(size);
  } catch (error) {
    check(false, `scenario crashed: ${error.message}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
