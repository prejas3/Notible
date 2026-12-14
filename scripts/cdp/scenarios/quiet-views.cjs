// Scenario: NO-225 empty project views stay quiet: Planning, Finance, Timeline.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/quiet-views.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size, Planning and Finance are turned on from the project's Modules. Per theme, on an empty
// project: Planning is one line plus "New planning item" (no empty Milestones/Releases/Cycles
// columns); Finance is one line plus its next steps, with no budget or entry forms and a short
// panel; Timeline has no repeated heading, the picker in its one toolbar row. Then filled: a
// milestone made from the quiet line shows only the Milestones group; "Set a budget" opens only the
// budget form, and a saved budget brings back the full Finance screen (and is stored on the
// project); dated work on the Timeline lists open work before done work, toolbar still one row.
// Needs a fresh `npm run sandbox:build`.
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const picker = require("../view-picker.cjs");

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SIZES = arg("--sizes", "1024x700,1920x1080").split(",");
const THEMES = arg("--themes", "paper,night").split(",");
const shotsAt = arg("--shots", null);
if (shotsAt) mkdirSync(shotsAt, { recursive: true });
const sandboxCli = (...args) => execFileSync("node", [path.join(__dirname, "../sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${detail ? ` ${detail}` : ""}`); if (!ok) failures.push(message); };
const now = new Date();
const day = (n) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(n).padStart(2, "0")}`;

async function open(page, title) {
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first().click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await picker.trigger(page).waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
}
async function choose(page, label) {
  if ((await picker.trigger(page).innerText()).trim() !== label) await picker.chooseView(page, label);
  await page.waitForTimeout(600);
}
/** One row: every visible child of `selector` shares a middle line and nothing spills past it. */
const oneRow = (page, selector) => page.evaluate((selector) => {
  const bar = document.querySelector(selector);
  if (!bar) return { found: false };
  const kids = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0);
  const mids = kids.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
  return { found: true, picker: Boolean(bar.querySelector(".cvp-trigger")), spread: Math.max(...mids) - Math.min(...mids), overflow: bar.scrollWidth - bar.clientWidth, right: Math.round(Math.max(...kids.map((el) => el.getBoundingClientRect().right)) - bar.getBoundingClientRect().right) };
}, selector);
const rowOk = (row) => row.found && row.picker && row.spread <= 4 && row.overflow <= 1 && row.right <= 1;

async function emptyChecks(page, tag, shot) {
  await open(page, "Empty");
  await choose(page, "Planning");
  await page.locator(".pd-quiet").waitFor({ timeout: 10000 });
  check(await page.locator(".pd-plan-board, .pd-plan-col").count() === 0, `[${tag}] empty Planning shows no empty groups`);
  check(await page.getByRole("button", { name: "New planning item" }).count() === 1 && await page.locator(".pd-quiet").getByRole("button", { name: "New planning item" }).count() === 1, `[${tag}] empty Planning is one line plus one "New planning item"`);
  check(rowOk(await oneRow(page, ".pd-view-head")), `[${tag}] Planning's picker sits in its one header row`, JSON.stringify(await oneRow(page, ".pd-view-head")));
  await shot(tag, "planning-empty");

  await choose(page, "Finance");
  await page.locator(".pd-quiet").waitFor({ timeout: 10000 });
  check(await page.locator(".pd-finance-budget, .pd-finance-entry-form, .pd-finance-time-form, .pd-finance-schedule-form").count() === 0, `[${tag}] empty Finance hides its forms`);
  const steps = await page.locator(".pd-quiet-actions button").allInnerTexts();
  check(steps.join("|") === "Set a budget|Add entry|Add time entry|Plan capacity", `[${tag}] empty Finance offers its next steps`, steps.join("|"));
  const height = await page.locator(".pd-panel").evaluate((el) => Math.round(el.getBoundingClientRect().height));
  check(height < 260, `[${tag}] empty Finance is short`, `${height}px`);
  check(rowOk(await oneRow(page, ".pd-view-head")), `[${tag}] Finance's picker sits in its one header row`);
  await shot(tag, "finance-empty");

  await choose(page, "Timeline");
  await page.locator(".pd-quiet-line").waitFor({ timeout: 10000 });
  check(await page.locator(".pd-timeline-heading").count() === 0, `[${tag}] Timeline does not repeat its name`);
  check(rowOk(await oneRow(page, ".pd-gantt-toolbar")), `[${tag}] empty Timeline keeps the picker`);
  // NO-226: the Gantt toolbar's button style must not reach the picker's menu rows inside it.
  await picker.openPicker(page);
  const row = await page.locator(".cvp-menu .cvp-item").first().evaluate((el) => { const s = getComputedStyle(el); return { border: s.borderTopWidth, size: s.fontSize }; });
  await picker.closePicker(page);
  check(row.border === "0px" && row.size !== "12px", `[${tag}] the picker's rows on Timeline look as on other views`, JSON.stringify(row));
}

async function filledChecks(page, tag, shot) {
  await open(page, "Launch");
  await choose(page, "Timeline");
  await page.locator(".pd-gantt-row").first().waitFor({ timeout: 10000 });
  check(await page.locator(".pd-timeline-heading").count() === 0, `[${tag}] Timeline does not repeat its name`);
  const row = await oneRow(page, ".pd-gantt-toolbar");
  check(rowOk(row), `[${tag}] Timeline's toolbar is one row with the picker`, JSON.stringify(row));
  const order = await page.locator(".pd-gantt-row").allInnerTexts();
  const at = (title) => order.findIndex((text) => text.includes(title));
  check(at("Open later") >= 0 && at("Done early") > at("Open later") && at("Open soon") < at("Open later"), `[${tag}] open work comes first, done work after it`, order.map((text) => text.split("\n")[0]).join(", "));
  await shot(tag, "timeline");
  await choose(page, "Planning");
  await page.locator(".pd-plan-board").waitFor({ timeout: 10000 });
  const groups = await page.locator(".pd-plan-col-head span:first-child").allInnerTexts();
  check(groups.join("|") === "Milestones", `[${tag}] Planning shows only groups that hold something`, groups.join("|"));
  await choose(page, "Finance");
  await page.locator(".pd-finance-budget").waitFor({ timeout: 10000 });
  check(await page.locator(".pd-quiet").count() === 0 && await page.locator(".pd-finance-entry-form").count() === 1, `[${tag}] Finance with a budget shows the full screen`);
  await shot(tag, "finance-filled");
}

async function runSize(size) {
  const name = `claude-qv-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const shot = async (tag, label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    const ids = await page.evaluate(async (days) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
      const make = (type, title, parentId, props = {}) => invoke("create_object", { type, title, content: doc, props: JSON.stringify(props), parentId });
      const space = await make("space", "Quiet space", null);
      // Projects made in the app save their module list; a legacy one hides empty modules (NO-228).
      const empty = await make("project", "Empty", space.id, { status: "planned", _modules: ["notible.views:tasks"] });
      const project = await make("project", "Launch", space.id, { status: "planned", _modules: ["notible.views:tasks", "notible.planning:timeline", "notible.planning:milestones", "notible.finance:finance"] });
      await make("task", "Done early", project.id, { status: "done", startDate: days[1], due: days[3] });
      await make("task", "Open soon", project.id, { status: "todo", startDate: days[2], due: days[5] });
      await make("task", "Open later", project.id, { status: "in-progress", startDate: days[6], due: days[9] });
      return { empty: empty.id, project: project.id };
    }, Object.fromEntries([1, 2, 3, 5, 6, 9].map((n) => [n, day(n)])));
    await page.evaluate(() => localStorage.setItem("notible-core-theme", "paper"));
    await page.reload();
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });

    // Planning and Finance on, from the Modules offers.
    await open(page, "Empty");
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    for (const offer of ["Timeline", "Finance"]) {
      const row = page.locator(".cmp-offer", { hasText: offer });
      if (await row.count()) { await row.getByRole("button", { name: "Turn on" }).click(); await page.waitForTimeout(2500); }
    }
    await page.locator(".cmp-confirm").click();
    await page.waitForTimeout(1500);
    const items = (await picker.pickerState(page)).groups.flatMap((group) => group.items);
    check(["Timeline", "Planning", "Finance"].every((label) => items.includes(label)), `[${size}] Planning and Finance are on`, items.join(", "));

    for (const theme of THEMES) {
      const tag = `${size}-${theme}`;
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await emptyChecks(page, tag, shot);
    }

    // Fill the second project: a milestone from the quiet line, a budget from "Set a budget".
    await open(page, "Launch");
    await choose(page, "Planning");
    await page.locator(".pd-quiet").getByRole("button", { name: "New planning item" }).click();
    await page.locator(".pd-create input[placeholder=\"What is it called?\"]").fill("Go live");
    await page.locator(".pd-create-actions .pd-primary").click();
    await page.locator(".pd-plan-card", { hasText: "Go live" }).waitFor({ timeout: 10000 });
    check(true, `[${size}] a milestone made from the quiet line shows on the board`);
    await choose(page, "Finance");
    await page.locator(".pd-quiet").getByRole("button", { name: "Set a budget" }).click();
    await page.locator(".pd-finance-budget").waitFor();
    check(await page.locator(".pd-finance-entry-form, .pd-finance-time-form").count() === 0, `[${size}] "Set a budget" opens only the budget form`);
    const planned = page.locator(".pd-finance-budget label", { hasText: "Planned budget" }).locator("input");
    await planned.fill("5000");
    await planned.blur();
    await page.waitForTimeout(1200);
    const stored = JSON.parse((await invoke("list_objects", {})).find((object) => object.id === ids.project).props);
    check(Number(stored.plannedBudget) === 5000, `[${size}] the budget is stored on the project`, JSON.stringify(stored.plannedBudget));

    for (const theme of THEMES) {
      const tag = `${size}-${theme}`;
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await filledChecks(page, tag, shot);
    }
    check(errors.length === 0, `[${size}] no page errors`, errors.join(" | "));
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

(async () => {
  try {
    for (const size of SIZES) await runSize(size);
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/quiet-views\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
