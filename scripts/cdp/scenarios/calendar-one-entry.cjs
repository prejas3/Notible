// Scenario: NO-292 a project shows one Calendar, and "Show closed" is the app's own checkbox.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/calendar-one-entry.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// The project is seeded the way the NO-282 demo seeded it: saved views Kanban, List and a saved view
// named "Calendar" laid out as Calendar, next to the module Calendar (NO-224). Per size and theme:
// the picker lists one Calendar and it opens the module calendar; Show as offers no Calendar; the
// legacy view stays in _views; "Show closed" is the custom checkbox (no browser look, 16x16 box,
// label inline, count beside it) at the same size in both themes, and toggling it shows the closed
// task; the month arrows, Today and the picker share one toolbar row at the toolbar's font size.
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

async function openProject(page) {
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: /^Festival$/ }) }).first().click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Festival", null, { timeout: 15000 });
  await picker.trigger(page).waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
}

/** Geometry of "Show closed" and the calendar's toolbar row. */
const measure = (page) => page.evaluate(() => {
  const header = document.querySelector(".cal-month-header");
  const label = header?.querySelector(".nb-checkbox");
  const box = label?.querySelector("input[type=checkbox]");
  const text = label?.querySelector(".nb-checkbox-label");
  const count = header?.querySelector(".plugin-view-count");
  const today = [...(header?.querySelectorAll("button") ?? [])].find((button) => button.textContent.trim() === "Today");
  const trigger = header?.querySelector(".cvp-trigger");
  const rect = (el) => el ? el.getBoundingClientRect() : null;
  const mid = (r) => r ? r.top + r.height / 2 : NaN;
  const [b, l, c, t, p] = [rect(box), rect(text), rect(count), rect(today), rect(trigger)];
  const nativeBoxes = [...(header?.querySelectorAll("input[type=checkbox]") ?? [])].filter((input) => getComputedStyle(input).appearance !== "none").length;
  return {
    custom: Boolean(label && box), nativeBoxes,
    box: b && { w: Math.round(b.width), h: Math.round(b.height) },
    inline: b && l ? Math.abs(mid(b) - mid(l)) <= 3 && l.left >= b.right : false,
    countBeside: l && c ? Math.abs(mid(l) - mid(c)) <= 3 && c.left >= l.right && c.left - l.right <= 16 : false,
    count: count?.textContent.trim(),
    labelFont: text ? getComputedStyle(text).fontSize : null,
    todayFont: today ? getComputedStyle(today).fontSize : null,
    pickerFont: trigger ? getComputedStyle(trigger).fontSize : null,
    todayHeight: t && Math.round(t.height), pickerHeight: p && Math.round(p.height),
    oneRow: p && t && b ? Math.max(mid(p), mid(t), mid(b)) - Math.min(mid(p), mid(t), mid(b)) <= 4 : false,
  };
});

// NO-295. Inspect the rendered surface so a later rule restoring browser
// appearance fails even if the right component is still present in JSX.
async function noNativeControls(page, screen) {
  const offenders = await page.locator("select, input").evaluateAll(nodes => nodes.flatMap(node => {
    const css = getComputedStyle(node);
    if (!node.getClientRects().length || css.visibility === "hidden" || Number(css.opacity) === 0) return [];
    if (/^(checkbox|radio)$/.test(node.type) && css.appearance === "none") return [];
    if (/^(number|search)$/.test(node.type) && css.appearance === "textfield") return [];
    if (node.tagName !== "SELECT" && !/^(checkbox|radio|number|search|date|datetime-local|time|month|week|range|color|file)$/.test(node.type)) return [];
    return [node.type + "." + node.className + " " + css.appearance];
  }));
  check(!offenders.length, screen + " has no native controls", offenders.join(", "));
}

async function runSize(size) {
  const name = `codex-coe-${size.split("x")[0]}-${process.pid}`;
  console.log("Sandbox", name);
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const shot = async (label) => { if (shotsAt) await page.screenshot({ animations: "disabled", path: path.join(shotsAt, `${size}-${label}.png`) }); };
  const boxes = {};
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    const projectId = await page.evaluate(async (days) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
      const make = (type, title, parentId, props = {}) => invoke("create_object", { type, title, content: doc, props: JSON.stringify(props), parentId });
      const space = await make("space", "Studio", null);
      // The NO-282 demo's shape: a saved view called "Calendar", laid out as Calendar.
      const _views = ["kanban", "list", "calendar"].map((layout) => ({ id: layout, name: layout[0].toUpperCase() + layout.slice(1), layout, typeFilter: "task" }));
      const project = await make("project", "Festival", space.id, { status: "in-progress", _views });
      await make("task", "Book the stage", project.id, { status: "todo", due: days[10] });
      await make("task", "Print posters", project.id, { status: "in-progress", due: days[12] });
      await make("task", "Confirm venue", project.id, { status: "done", due: days[8] });
      return project.id;
    }, Object.fromEntries([8, 10, 12].map((n) => [n, day(n)])));

    for (const theme of THEMES) {
      const tag = `${size}-${theme}`;
      await page.evaluate((value) => localStorage.setItem("notible-core-theme", value), theme);
      await page.reload();
      await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
      await openProject(page);
      await noNativeControls(page, tag + " project");
      const state = await picker.pickerState(page);
      const items = state.groups.flatMap((group) => group.items);
      check(items.filter((item) => item === "Calendar").length === 1, `[${tag}] the picker lists one Calendar`, items.join(", "));
      await shot(`${theme}-picker-closed`);
      await picker.openPicker(page);
      await shot(`${theme}-picker`);
      await picker.closePicker(page);
      await picker.chooseView(page, "Calendar");
      await page.locator(".cal-month").waitFor({ timeout: 15000 });
      check(await page.locator('[data-plugin-view="notible.views.calendar"]').count() === 1, `[${tag}] Calendar opens the project's one calendar (NO-224)`);

      const m = await measure(page);
      check(m.custom && m.nativeBoxes === 0, `[${tag}] Show closed is the custom checkbox, no browser look`, JSON.stringify({ custom: m.custom, nativeBoxes: m.nativeBoxes }));
      check(m.box?.w === 16 && m.box?.h === 16, `[${tag}] the box is 16x16`, JSON.stringify(m.box));
      check(m.inline && m.countBeside, `[${tag}] the label is inline and the count beside it`, JSON.stringify({ inline: m.inline, countBeside: m.countBeside }));
      check(m.todayFont === m.pickerFont && m.labelFont === m.pickerFont, `[${tag}] Today and Show closed use the toolbar's font size`, `${m.todayFont} / ${m.labelFont} / picker ${m.pickerFont}`);
      check(Math.abs(m.todayHeight - m.pickerHeight) <= 2 && m.oneRow, `[${tag}] picker, Show closed and Today share one toolbar row`, JSON.stringify({ today: m.todayHeight, picker: m.pickerHeight, oneRow: m.oneRow }));
      boxes[theme] = m.box;
      check(m.count === "2", `[${tag}] two open dated tasks counted`, m.count);
      await shot(`${theme}-calendar`);
      await page.locator(".cal-month-header .nb-checkbox").click();
      await page.locator(".cal-work", { hasText: "Confirm venue" }).waitFor({ timeout: 5000 }).catch(() => {});
      const after = await measure(page);
      check(after.count === "3" && await page.locator(".cal-work", { hasText: "Confirm venue" }).count() === 1, `[${tag}] Show closed adds the done task`, after.count);
      await shot(`${theme}-calendar-closed-on`);
      await page.locator(".cal-month-header .nb-checkbox").click();

      await noNativeControls(page, tag + " calendar");
      await page.getByRole("button", { name: "Project actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
      await page.locator(".cmp-panel").waitFor();
      await noNativeControls(page, tag + " modules");
      await shot(theme + "-modules");
      if (theme === THEMES[0]) {
        await page.locator(".cmp-offer", { hasText: "Timeline" }).getByRole("button", { name: "Turn on" }).click();
        await page.locator(".cmp-row.nb-checkbox", { hasText: "Timeline" }).waitFor();
      }
      await page.locator(".cmp-confirm").click();
      await page.locator(".cmp-panel").waitFor({ state: "hidden" });
      if ((await picker.trigger(page).innerText()).trim() !== "Calendar") await picker.chooseView(page, "Calendar");
      await page.getByRole("button", { name: /^Connections/ }).waitFor();
      await page.locator(".cal-cell-today .cal-cell-date").click();
      const allDay = page.locator(".cal-form-checkbox .nb-checkbox-box");
      await allDay.waitFor();
      await allDay.uncheck();
      check(await page.locator(".cal-form input[placeholder='--:--']").count() === 2, tag + " timed event shows start and end");
      await noNativeControls(page, tag + " timed event");
      const heights = await page.locator(".cal-form-actions button, .cal-form .nb-select > button").evaluateAll(nodes => nodes.map(node => node.offsetHeight));
      check(heights.length >= 3 && heights.every(h => h === 32), tag + " event selects and actions are 32px", heights.join(", "));
      await shot(theme + "-timed-event");
      await allDay.check();
      check(await page.locator(".cal-form input[placeholder='--:--']").count() === 0, tag + " All day hides time fields");
      await shot(theme + "-all-day");
      await page.locator(".cal-form-actions button").last().click();
      await picker.chooseView(page, "Kanban");
      await noNativeControls(page, tag + " Kanban");
      const layouts = await (await picker.openPicker(page)).locator(".cvp-layouts").getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
      await picker.closePicker(page);
      await page.getByRole("button", { name: "Settings", exact: true }).last().click();
      await page.locator(".core-settings-nav button", { hasText: "Plugins" }).click();
      const track = await page.locator(".core-settings-detail .core-switch > span").first().boundingBox();
      check(track?.width === 38 && track?.height === 22, tag + " switch is 38x22", JSON.stringify(track));
      await noNativeControls(page, tag + " plugin settings");
      await shot(theme + "-plugins");
      check(layouts.length > 0 && !layouts.includes("Calendar"), `[${tag}] Show as offers no second Calendar`, layouts.join(", "));
    }
    if (boxes.paper && boxes.night) check(JSON.stringify(boxes.paper) === JSON.stringify(boxes.night), `[${size}] the checkbox is the same size in both themes`, JSON.stringify(boxes));
    const views = JSON.parse((await invoke("get_object", { id: projectId })).props)._views;
    check(Array.isArray(views) && views.some((view) => view.layout === "calendar"), `[${size}] the old Calendar-layout view is kept in _views`);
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
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/calendar-one-entry\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
