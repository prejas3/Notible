// Scenario: NO-211 the Notes view, views reading folders, and List's empty state.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/notes-view.cjs [--sizes 1024x700,1920x1080] [--themes paper,night] [--shots <dir>]
//
// Per size and theme, on a seeded project (tasks at the top and in a folder; notes at the top, in a
// folder and in a folder inside it, with open and ticked checkboxes): the picker lists Notes under
// Project; Notes lists every note and folder with its folder path, open-checkbox count and last
// change, sorted newest first, re-sorts by a header, opens a note, and New note makes a blank note
// that Escape throws away; the board shows the task inside the folder; Show offers no Note; an empty
// project's Notes and List say what belongs there; a project with a saved module list (as the UI
// makes them) still gets Notes; Polish labels. Needs a fresh `npm run sandbox:build`.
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

async function seed(page) {
  return page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const para = (text) => ({ type: "paragraph", content: [{ type: "text", text }] });
    // Body: plain lines, or "[ ] x" / "[x] x" lines as checkboxes.
    const body = (lines) => JSON.stringify({ type: "doc", content: lines.length === 0 ? [{ type: "paragraph" }] : lines.map((line) => {
      const box = /^\[( |x)\] (.*)$/.exec(line);
      return box ? { type: "taskList", content: [{ type: "taskItem", attrs: { checked: box[1] === "x" }, content: [para(box[2])] }] } : para(line);
    }) });
    const make = (type, title, parentId, props = {}, lines = []) => invoke("create_object", { type, title, content: body(lines), props: JSON.stringify(props), parentId });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
    const project = await make("project", "Shop relaunch", null, { status: "planned" });
    await make("task", "Write copy", project.id, { status: "todo" });
    const research = await make("folder", "Research", project.id);
    await make("task", "Pick provider", research.id, { status: "todo" });
    const meetings = await make("folder", "Meetings", project.id);
    const vendors = await make("folder", "Vendors", research.id);
    await make("note", "Project brief", project.id, {}, ["The plan in one page."]);
    await pause();
    await make("note", "Weekly sync", meetings.id, {}, ["[ ] Send minutes", "[x] Book room", "[ ] Ask about budget"]);
    await pause();
    await make("note", "Vendor list", vendors.id, {}, ["[ ] Call Acme"]);
    const empty = await make("project", "Empty project", null, { status: "planned" });
    const saved = await make("project", "Saved modules", null, { status: "planned", _modules: ["notible.views:tasks"] });
    await make("note", "Saved note", saved.id, {}, ["[ ] One"]);
    return { project: project.id, empty: empty.id, saved: saved.id };
  });
}

async function open(page, title) {
  await page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first().click();
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await picker.trigger(page).waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
}

const tableRows = (page) => page.locator(".nv-table tbody tr").evaluateAll((rows) => rows.map((row) => ({
  title: row.querySelector(".nv-title")?.textContent.trim(),
  folder: row.querySelector(".nv-folder")?.textContent.trim(),
  open: row.querySelector(".nv-open")?.textContent.trim(),
  changed: row.querySelector(".nv-changed")?.textContent.trim(),
  folderRow: row.classList.contains("is-folder"),
})));

async function runTheme(page, invoke, ids, tag, theme, language) {
  await page.evaluate(([value, lang]) => { localStorage.setItem("notible-core-theme", value); localStorage.setItem("notible-language", lang); }, [theme, language]);
  await page.reload();
  await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  const shot = async (label) => { if (shotsAt) await page.screenshot({ path: path.join(shotsAt, `${tag}-${label}.png`) }); };
  const pl = language === "pl";
  const L = pl ? { notes: "Notatki", note: "Notatka", changed: "Zmieniono", newNote: "Nowa notatka", tasks: "Zadania", list: "Lista", project: "Projekt" }
    : { notes: "Notes", note: "Note", changed: "Changed", newNote: "New note", tasks: "Tasks", list: "List", project: "Project" };

  await open(page, "Shop relaunch");
  // The board reads folders: the task inside Research is on it. (A later pass reopens on Notes: go to Tasks.)
  if ((await picker.trigger(page).innerText()).trim() !== L.tasks) await picker.chooseView(page, L.tasks);
  await page.locator(".plugin-view-kanban").first().waitFor({ timeout: 20000 });
  check(await page.locator(".plugin-view-kanban-card", { hasText: "Pick provider" }).count() === 1, `[${tag}] the board shows a task that sits in a folder`);
  if (!pl) {
    await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
    const show = await page.getByRole("dialog", { name: "Filter and sort" }).getByRole("group", { name: "Show" }).innerText().catch(() => "");
    check(!/\bNote\b/.test(show) && !/\bFolder\b/.test(show), `[${tag}] Show offers kinds of work only`, show.replace(/\s+/g, " "));
    await page.keyboard.press("Escape");
  }
  const state = await picker.pickerState(page);
  const projectGroup = state.groups.find((group) => group.name === L.project);
  check(Boolean(projectGroup?.items.includes(L.notes)), `[${tag}] the picker lists ${L.notes} under ${L.project}`, JSON.stringify(state.groups));

  await picker.chooseView(page, L.notes);
  await page.locator(".nv-table").waitFor({ timeout: 15000 });
  const layout = await page.evaluate(() => {
    const bar = document.querySelector(".nv .plugin-view-toolbar");
    const kids = [...bar.children].filter((el) => el.getBoundingClientRect().width > 0 && !el.classList.contains("plugin-view-toolbar-gap"));
    const mids = kids.map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
    const table = document.querySelector(".nv-table").getBoundingClientRect();
    const host = document.querySelector(".nv").getBoundingClientRect();
    return { inToolbar: Boolean(bar.querySelector(".cvp-trigger")), spread: Math.max(...mids) - Math.min(...mids), count: bar.querySelector(".plugin-view-count")?.textContent, overflow: table.right > host.right + 1 };
  });
  check(layout.inToolbar && layout.spread <= 4 && !layout.overflow, `[${tag}] Notes: picker in a one-row toolbar, table fits`, JSON.stringify(layout));
  check(layout.count === "3", `[${tag}] the count is the number of notes`, layout.count);
  const rows = await tableRows(page);
  const row = (title) => rows.find((entry) => entry.title === title);
  check(rows.length === 6, `[${tag}] three notes and three folders are listed`, JSON.stringify(rows.map((entry) => entry.title)));
  check(row("Weekly sync")?.open.includes("2") && row("Vendor list")?.open.includes("1") && row("Project brief")?.open === "—", `[${tag}] open checkbox counts per note`, JSON.stringify(rows));
  check(row("Vendor list")?.folder === "Research / Vendors" && row("Weekly sync")?.folder === "Meetings" && row("Project brief")?.folder === "—", `[${tag}] each note shows its folder path`);
  check(row("Research")?.folderRow && row("Research")?.open.includes("1") && row("Meetings")?.open.includes("2"), `[${tag}] a folder counts the open checkboxes under it`);
  const changedSort = await page.locator(".nv-table th", { hasText: L.changed }).getAttribute("aria-sort");
  check(changedSort === "descending", `[${tag}] sorted by ${L.changed}, newest first`, changedSort);
  await shot("notes");
  await page.locator(".nv-table th button", { hasText: new RegExp(`^${L.note}`) }).click();
  const byTitle = (await tableRows(page)).map((entry) => entry.title);
  const sorted = [...byTitle].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  check(JSON.stringify(byTitle) === JSON.stringify(sorted), `[${tag}] the ${L.note} header sorts by title`, byTitle.join(", "));

  // Click opens the note; the picker remembers Notes when we come back.
  await page.locator(".nv-title button", { hasText: "Weekly sync" }).click();
  await page.waitForFunction(() => document.querySelector(".core-title-input")?.value === "Weekly sync", null, { timeout: 10000 });
  check(true, `[${tag}] clicking a note opens it`);
  await open(page, "Shop relaunch");
  check((await picker.trigger(page).innerText()).trim() === L.notes, `[${tag}] the project reopens on Notes`);

  // New note: a blank note in the project, title focused; Escape throws it away.
  const before = await invoke("list_objects", {});
  await page.getByRole("button", { name: L.newNote, exact: true }).first().click();
  await page.locator(".core-title-input:focus").waitFor({ timeout: 10000 });
  const created = (await invoke("list_objects", {})).find((object) => !before.some((old) => old.id === object.id));
  check(created?.type === "note" && created.parent_id === ids.project, `[${tag}] New note makes a note in the project`, JSON.stringify(created && { type: created.type, parent: created.parent_id }));
  await page.locator(".core-title-input").press("Escape");
  await page.waitForTimeout(800);
  const trash = await invoke("list_trash");
  check(Boolean(created) && trash.some((object) => object.id === created.id), `[${tag}] an untouched new note goes to the trash`);

  // Empty project: Notes and List say what belongs there.
  await open(page, "Empty project");
  await picker.chooseView(page, L.notes);
  await page.locator(".nv-empty").waitFor({ timeout: 10000 });
  check(await page.locator(".nv-empty").getByRole("button", { name: L.newNote }).count() === 1, `[${tag}] an empty Notes view offers ${L.newNote}`);
  await shot("notes-empty");
  await picker.chooseView(page, L.tasks);
  await picker.showAs(page, L.list);
  await page.locator(".plugin-view-list-empty").waitFor({ timeout: 10000 });
  const listEmpty = await page.locator(".plugin-view-list-empty").innerText();
  check(listEmpty.length > 40, `[${tag}] an empty List says what appears in it`, listEmpty.replace(/\s+/g, " "));
  await shot("list-empty");

  // A project with a saved module list (Tasks only) still has Notes.
  await open(page, "Saved modules");
  const savedState = await picker.pickerState(page);
  check(savedState.groups.flatMap((group) => group.items).includes(L.notes), `[${tag}] a project with a saved module list gets Notes with Tasks`, JSON.stringify(savedState.groups));
  const props = JSON.parse((await invoke("get_object", { id: ids.saved })).props);
  check(JSON.stringify(props._modules) === JSON.stringify(["notible.views:tasks"]), `[${tag}] its module list is not rewritten`);
}

async function runSize(size) {
  const name = `claude-nv-${size.split("x")[0]}-${process.pid}`;
  const info = JSON.parse(sandboxCli("start", name, "--size", size));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  try {
    await page.locator(".core-sidebar").waitFor({ timeout: 30000 });
    const ids = await seed(page);
    for (const theme of THEMES) await runTheme(page, invoke, ids, `${size}-${theme}`, theme, "en");
    await runTheme(page, invoke, ids, `${size}-paper-pl`, "paper", "pl");
    check(errors.length === 0, `[${size}] no page errors`, errors.join(" | "));
  } finally {
    await page.evaluate(() => localStorage.removeItem("notible-language")).catch(() => {});
    await browser.close().catch(() => {});
    sandboxCli("stop", name);
  }
}

(async () => {
  try {
    for (const size of SIZES) await runSize(size);
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/notes-view\.cjs:\d+/g) || []).join(" ")}`);
  }
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nALL PASS");
  process.exit(failures.length ? 1 : 0);
})();
