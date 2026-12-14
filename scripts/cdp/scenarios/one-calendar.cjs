// Scenario: NO-224 one Calendar in a project: dated work and calendar events together.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/one-calendar.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size: with Planning off, the project's picker has one Calendar under Work, showing dated tasks
// and issues on their days, today marked, "No deadline (N)", no Connections, picker in the header row.
// Planning is then turned on from Modules: still one Calendar in the picker (its events-only tab is
// gone from projects); a day number opens the new-event form and the event shows beside the work;
// double-click adds a task on that day; Show as offers no second Calendar (NO-292);
// Connections is there; the workspace keeps its Calendar; the event object is kept. Each theme
// repeats the checks. Needs a fresh `npm run sandbox:build`.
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
const cell = (page, n) => page.locator(`.cal-month [data-cal-day="${day(n)}"]`);
const allItems = async (page) => (await picker.pickerState(page)).groups.flatMap((group) => group.items);

async function calendarChecks(page, tag, planning) {
  await open(page, "Launch");
  if ((await picker.trigger(page).innerText()).trim() !== "Calendar") await picker.chooseView(page, "Calendar");
  await page.locator(".cal-month").waitFor({ timeout: 15000 });
  const items = await allItems(page);
  check(items.filter((item) => item === "Calendar").length === 1, `[${tag}] the picker has one Calendar`, items.join(", "));
  check(await cell(page, 10).locator(".cal-work", { hasText: "Draft copy" }).count() === 1 && await cell(page, 12).locator(".cal-work", { hasText: "Fix login bug" }).count() === 1, `[${tag}] dated tasks and issues sit on their days`);
  check(await cell(page, 14).locator(".cal-work", { hasText: "Filed task" }).count() === 1, `[${tag}] work kept in a folder is on the calendar`);
  check(await page.locator(".cal-month .cal-cell-today").count() === 1, `[${tag}] today is marked`);
  const fold = (await page.locator(".cal-undated summary").innerText().catch(() => "")).trim();
  check(fold === "No deadline (1)", `[${tag}] undated work is under "No deadline (1)"`, fold);
  const header = await page.evaluate(() => {
    const bar = document.querySelector(".cal-month-header");
    const kids = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0);
    const mids = kids.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    return { picker: Boolean(bar.querySelector(".cvp-trigger")), spread: Math.max(...mids) - Math.min(...mids), right: Math.max(...kids.map((el) => el.getBoundingClientRect().right)), width: bar.getBoundingClientRect().right };
  });
  check(header.picker && header.spread <= 4 && header.right <= header.width + 1, `[${tag}] the picker sits in the calendar's one header row`, JSON.stringify(header));
  const connections = await page.getByRole("button", { name: /^Connections/ }).count();
  check(planning ? connections === 1 : connections === 0, `[${tag}] Connections ${planning ? "is there with Planning on" : "waits for Planning"}`);
  if (planning) check(await cell(page, 15).locator(".cal-event:not(.cal-work)", { hasText: "Kickoff" }).count() === 1, `[${tag}] the event shows beside the work`);
}

async function runSize(size) {
  const name = `claude-oc-${size.split("x")[0]}-${process.pid}`;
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
      const space = await make("space", "Launch space", null);
      const project = await make("project", "Launch", space.id, { status: "planned" });
      await make("task", "Draft copy", project.id, { status: "todo", due: days[10] });
      await make("issue", "Fix login bug", project.id, { status: "open", due: days[12] });
      await make("task", "Someday task", project.id, { status: "todo" });
      const folder = await make("folder", "Backlog", project.id);
      await make("task", "Filed task", folder.id, { status: "todo", due: days[14] });
      return { space: space.id, project: project.id };
    }, Object.fromEntries([10, 12, 14].map((n) => [n, day(n)])));

    // Planning off: the views' Calendar shows the work alone.
    await page.evaluate(() => localStorage.setItem("notible-core-theme", "paper"));
    await page.reload();
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    await calendarChecks(page, `${size}-off`, false);
    await shot(`${size}-off`, "calendar");

    // Turn Planning on from the project's Modules (the Timeline offer turns the plugin on).
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    await page.locator(".cmp-offer", { hasText: "Timeline" }).getByRole("button", { name: "Turn on" }).click();
    await page.waitForTimeout(2500);
    check(await page.locator(".cmp-row", { hasText: /^Calendar/ }).count() <= 1, `[${size}] Modules lists one Calendar for a project`);
    await page.locator(".cmp-confirm").click();
    await page.waitForTimeout(1500);
    if ((await picker.trigger(page).innerText()).trim() !== "Calendar") await picker.chooseView(page, "Calendar");
    await page.locator(".cal-month").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: /^Connections/ }).waitFor({ timeout: 15000 });

    // A day number opens the new-event form; the event joins the work.
    await cell(page, 15).locator(".cal-cell-date").click();
    await page.locator(".cal-form").waitFor();
    await page.locator(".cal-form label", { hasText: "Title" }).locator("input").fill("Kickoff");
    await page.getByRole("button", { name: "Create event", exact: true }).click();
    await cell(page, 15).locator(".cal-event:not(.cal-work)", { hasText: "Kickoff" }).waitFor({ timeout: 10000 });
    check(true, `[${size}] a day number opens the new-event form and the event shows on its day`);
    // Double-click a day: a task right there.
    await cell(page, 22).dblclick({ position: { x: 40, y: 50 } });
    await page.locator(".cal-quick-new").waitFor();
    await page.keyboard.type("Quick one", { delay: 10 });
    await page.keyboard.press("Enter");
    await cell(page, 22).locator(".cal-work", { hasText: "Quick one" }).waitFor({ timeout: 10000 });
    const quick = (await invoke("list_objects", {})).find((object) => object.title === "Quick one");
    check(quick?.type === "task" && JSON.parse(quick.props).due === day(22) && quick.parent_id === ids.project, `[${size}] double-click adds a task due that day`);

    for (const theme of THEMES) {
      const tag = `${size}-${theme}`;
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await calendarChecks(page, tag, true);
      await shot(tag, "calendar");
      // NO-292: a project's saved views offer no "Show as Calendar"; the Calendar entry is the one calendar.
      await picker.chooseView(page, "Tasks");
      const layouts = await (await picker.openPicker(page)).locator(".cvp-layouts").getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
      await picker.closePicker(page);
      check(layouts.length > 0 && !layouts.includes("Calendar"), `[${tag}] Show as offers no second Calendar in a project`, layouts.join(", "));
      // The workspace keeps its own Calendar.
      await open(page, "Launch space");
      check((await allItems(page)).includes("Calendar"), `[${tag}] a workspace keeps its Calendar`);
    }
    const events = (await invoke("list_objects", {})).filter((object) => object.type === "calendar_event");
    check(events.length === 1 && events[0].parent_id === ids.project && JSON.parse(events[0].props).start?.startsWith(day(15)), `[${size}] the event is stored on the project`, JSON.stringify(events.map((event) => event.props)));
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
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/one-calendar\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
