// Scenario: NO-228 the view picker of a container with no saved module list (made before 1.1, by
// MCP or by a script) lists only its default modules and the modules that hold something.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/legacy-modules.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size: Planning and Finance are turned on from Modules, then Cancel (nothing saved). Legacy
// projects (props "{}") are made through invoke. Per theme: an empty one lists Tasks, Calendar
// and Notes only; one with a milestone and a budget adds Planning and Finance (not the empty
// Timeline or Whiteboard); a project whose last open view was Timeline keeps it; a project with
// `_modules` keeps exactly its chosen modules, an empty Whiteboard included; Modules on a legacy
// project preselects what its picker shows. Data: `_modules` stays absent on every legacy project
// and no other prop the scenario set changes. Needs a fresh `npm run sandbox:build`.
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

async function open(page, title) {
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first().click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await picker.trigger(page).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200); // the modules' content answers
}
const listed = async (page) => (await picker.pickerState(page)).groups.flatMap((group) => group.items);
async function expectList(page, title, expected, message) {
  await open(page, title);
  let items = await listed(page);
  for (let tries = 0; tries < 10 && items.join(", ") !== expected.join(", "); tries += 1) {
    await page.waitForTimeout(400);
    items = await listed(page);
  }
  check(items.join(", ") === expected.join(", "), message, items.join(", "));
}

async function runSize(size) {
  const name = `claude-lm-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const make = (type, title, parentId, props) => invoke("create_object", { type, title, content: JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }), props: JSON.stringify(props), parentId });
  const shot = async (tag, label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    const space = await make("space", "Old space", null, {});
    const empty = await make("project", "Legacy empty", space.id, {});
    await page.reload();
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });

    // Planning and Finance on from the Modules offers, then Cancel: the project's list stays unsaved.
    await open(page, "Legacy empty");
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    for (const offer of ["Timeline", "Finance"]) {
      const row = page.locator(".cmp-offer", { hasText: offer });
      if (await row.count()) { await row.getByRole("button", { name: "Turn on" }).click(); await page.waitForTimeout(2500); }
    }
    await page.locator(".cmp-cancel").click();

    const busy = await make("project", "Legacy busy", space.id, { plannedBudget: 12000 });
    await make("milestone", "Go live", busy.id, {});
    await make("task", "Undated task", busy.id, { status: "todo" });
    const kept = await make("project", "Legacy kept", space.id, {});
    const chosen = await make("project", "Chosen", space.id, { _modules: ["notible.views:tasks", "notible.whiteboard:board"] });
    await page.evaluate((id) => localStorage.setItem(`notible.objectTab.${id}`, "timeline"), kept.id);
    const before = Object.fromEntries((await invoke("list_objects", {})).filter((object) => object.type === "project").map((object) => [object.id, JSON.parse(object.props)]));

    for (const theme of THEMES) {
      const tag = `${size}-${theme}`;
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await expectList(page, "Legacy empty", ["Tasks", "Calendar", "Notes"], `[${tag}] an empty legacy project lists only its defaults`);
      await picker.openPicker(page);
      await shot(tag, "legacy-empty");
      await picker.closePicker(page);
      await expectList(page, "Legacy busy", ["Tasks", "Calendar", "Planning", "Notes", "Finance"], `[${tag}] modules with content join the defaults; empty Timeline and Whiteboard stay out`);
      await picker.openPicker(page);
      await shot(tag, "legacy-busy");
      await picker.closePicker(page);
      await expectList(page, "Legacy kept", ["Tasks", "Calendar", "Timeline", "Notes"], `[${tag}] the view open last is never hidden`);
      await expectList(page, "Chosen", ["Tasks", "Calendar", "Notes", "Whiteboard"], `[${tag}] a project with _modules keeps exactly its choice`);
    }

    // NO-229 RULE:CALENDAR-KEPT: a project that saved Planning's Calendar without Tasks keeps a Calendar,
    // with its event, and keeps it through a Modules save; nothing else on it changes.
    const calendarProject = await make("project", "Old calendar", space.id, { _modules: ["notible.planning:timeline", "notible.planning:calendar"], plannedBudget: 5 });
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    await make("calendar_event", "Kept event", calendarProject.id, { start: day });
    await page.reload();
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    await expectList(page, "Old calendar", ["Calendar", "Timeline"], `[${size}] a saved Planning Calendar brings the Calendar without Tasks`);
    await picker.chooseView(page, "Calendar");
    await page.locator(".cal-event", { hasText: "Kept event" }).first().waitFor({ timeout: 10000 }).catch(() => {});
    check(await page.locator(".cal-event", { hasText: "Kept event" }).count() === 1, `[${size}] its event shows on the Calendar`);
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    await page.locator(".cmp-confirm").click();
    await page.waitForTimeout(1500);
    await expectList(page, "Old calendar", ["Calendar", "Timeline"], `[${size}] the Calendar stays on through a Modules save`);
    const saved = JSON.parse((await invoke("list_objects", {})).find((object) => object.id === calendarProject.id).props);
    check(saved._modules.includes("notible.planning:calendar") && saved._modules.includes("notible.planning:timeline") && !saved._modules.includes("notible.views:tasks") && saved.plannedBudget === 5
      && Object.keys(saved).filter((key) => !["_modules", "plannedBudget", "_views"].includes(key)).length === 0,
      `[${size}] the save keeps the old id, adds no Tasks and changes nothing else`, JSON.stringify(saved));

    // Modules on a legacy project preselects what its picker shows; Cancel writes nothing.
    await open(page, "Legacy busy");
    await page.getByRole("button", { name: "Project actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await page.locator(".cmp-panel").waitFor();
    const ticked = await page.locator(".cmp-row:not(.cmp-offer)").evaluateAll((rows) => rows.filter((row) => row.querySelector("input[type=checkbox]")?.checked).map((row) => row.querySelector("strong")?.textContent?.trim()));
    check(["Tasks", "Planning", "Finance"].every((label) => ticked.includes(label)) && !ticked.includes("Timeline") && !ticked.includes("Whiteboard"), `[${size}] Modules preselects what the picker shows`, ticked.join(", "));
    await page.locator(".cmp-cancel").click();

    const after = Object.fromEntries((await invoke("list_objects", {})).filter((object) => object.type === "project").map((object) => [object.id, JSON.parse(object.props)]));
    for (const [id, title] of [[empty.id, "Legacy empty"], [busy.id, "Legacy busy"], [kept.id, "Legacy kept"]]) {
      const { _views: _a, ...was } = before[id] ?? {};
      const { _views: _b, ...now } = after[id] ?? {};
      check(!("_modules" in (after[id] ?? {})) && JSON.stringify(now) === JSON.stringify(was), `[${size}] ${title}: no module list written, its props unchanged`, JSON.stringify(after[id]));
    }
    check(JSON.stringify(after[chosen.id]._modules) === JSON.stringify(["notible.views:tasks", "notible.whiteboard:board"]), `[${size}] Chosen keeps its saved list`);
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
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/legacy-modules\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
