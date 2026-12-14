// Scenario (NO-215): the Workspace shows only the way into projects and work due soon,
// and its "Next up" horizon is set in "Modules and view settings".
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/workspace-next-up.cjs
//   WNU_SHOTS=<dir>   save screenshots per size and theme (UI cleanliness gate)
//   WNU_SIZES=1024x700,1920x1080
//
// Per size (real window size via `sandbox start --size`), in a fresh sandbox:
// seeds a workspace with nothing dated ("Projects") and a busy one ("Client
// work", dated work and a Triage item), then checks in light and dark that the
// page holds capture, Projects, Next up (and Triage when it has items) and
// nothing else, that undated work is never listed, that 0-open projects fold,
// and that the horizon control lists 3/7/14/30/Custom, validates a custom value
// (1–365), saves `_nextUpDays` on the workspace and Next up follows it without
// a reload. Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.WNU_SIZES || "1024x700,1920x1080").split(",");
const THEMES = [["light", null], ["dark", "night"]];
const shots = process.env.WNU_SHOTS;

function isoDay(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

async function home(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
}

async function seed(ctx) {
  const ids = {};
  const make = async (title, type, parentId, props = {}) => (ids[title] = (await create(ctx, { title, type, parentId, props })).id);
  // "Projects": Szymon's case, nothing dated.
  await make("Projects", "space", null);
  await make("Notible", "project", ids.Projects);
  for (let index = 0; index < 3; index++) await make(`Notible undated ${index}`, "task", ids.Notible, { status: "todo" });
  await make("Northwind", "project", ids.Projects);
  await make("Northwind undated", "task", ids.Northwind, { status: "todo", priority: "high" });
  await make("Orchard", "project", ids.Projects);
  await make("P&G", "project", ids.Projects);
  await make("Kickoff notes", "note", ids.Notible);
  // "Client work": a busy week.
  await make("Client work", "space", null);
  await make("Website relaunch", "project", ids["Client work"]);
  await make("Q1 audit", "project", ids["Client work"]);
  const dated = [
    ["Send the signed SOW back", -3, "urgent", "Website relaunch"],
    ["Checkout form loses the postcode", -1, "high", "Website relaunch", "issue"],
    ["Review the audit sample", 0, "high", "Q1 audit"],
    ["Draft homepage copy", 2, "medium", "Website relaunch"],
    ["Collect access to the ledger", 6, "low", "Q1 audit"],
    ["Plan the launch party", 10, "none", "Website relaunch"],
    ["Archive old campaign", 13, "none", "Q1 audit"],
  ];
  for (const [title, offset, priority, project, type = "task"] of dated) await make(title, type, ids[project], { status: "todo", priority, due: isoDay(offset) });
  await make("Undated chore", "task", ids["Q1 audit"], { status: "todo" });
  await make("Call the printer about paper stock", "task", ids["Client work"], { status: "triage" });
  return ids;
}

const pageState = () => {
  const body = document.querySelector(".core-main .wd-body");
  if (!body) return null;
  const sections = [...body.children].map((child) => child.classList.contains("wd-capture") ? "capture" : child.querySelector(".wd-section-title")?.textContent);
  const nextUp = [...body.querySelectorAll(".wd-next-up .wd-attention-row .wd-row-label")].map((label) => label.textContent);
  const projects = [...body.querySelectorAll(".wd-project")].map((chip) => chip.textContent);
  const fold = body.querySelector(".wd-project-fold")?.textContent ?? null;
  const quietNode = body.querySelector(".wd-next-up .wd-empty");
  const quiet = quietNode?.textContent ?? null;
  // The quiet line starts where its heading starts (not a centred empty state).
  const quietIndent = quietNode ? Math.round(quietNode.getBoundingClientRect().left - body.querySelector(".wd-next-up .wd-section-title").getBoundingClientRect().left) : null;
  const capture = body.querySelector(".wd-capture-input")?.getBoundingClientRect().width ?? 0;
  const width = body.getBoundingClientRect().width;
  const overflow = [...body.querySelectorAll("*")].filter((el) => el.scrollWidth > el.clientWidth + 1 && /auto|scroll|hidden/.test(getComputedStyle(el).overflowX) && !el.classList.contains("wd-row-label") && !el.classList.contains("wd-project-title")).map((el) => el.className).slice(0, 5);
  return { sections, nextUp, projects, fold, quiet, quietIndent, capture: Math.round(capture), width: Math.round(width), overflow };
};

async function dashboard(page, title) {
  await openObject({ page }, title);
  await page.locator(".core-main .wd-capture-input").waitFor({ timeout: 20000 });
  await page.waitForTimeout(400);
  return page.evaluate(pageState);
}

async function horizonFlow(page, invoke, ids, size) {
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const openDialog = async () => {
    await page.getByRole("button", { name: "Workspace actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
    await dialog.waitFor();
  };
  const stored = async () => JSON.parse((await invoke("get_object", { id: ids["Client work"] })).props || "{}")._nextUpDays;
  const nextUpAfterSave = async (expected) => {
    await page.waitForFunction((count) => document.querySelectorAll(".core-main .wd-next-up .wd-attention-row").length === count, expected, { timeout: 8000 }).catch(() => {});
    return (await page.evaluate(pageState)).nextUp;
  };

  await openDialog();
  check(await dialog.getByRole("heading", { name: "Modules and view settings", exact: true }).count() === 1, `${size}: the dialog is called "Modules and view settings"`);
  const choices = await dialog.locator(".cmp-choice").allInnerTexts();
  check(JSON.stringify(choices) === JSON.stringify(["3 days", "7 days", "14 days", "30 days", "Custom…"]), `${size}: the horizon offers 3/7/14/30 days and Custom…`, choices.join(", "));
  check(await dialog.getByRole("button", { name: "7 days", exact: true }).getAttribute("aria-pressed") === "true", `${size}: 7 days is selected by default`);
  const overviewRow = dialog.locator("li", { has: page.locator("strong", { hasText: /^Overview$/ }) });
  check(await overviewRow.locator(".cmp-setting").count() === 1, `${size}: the horizon sits under the Overview row`);
  if (shots) await dialog.screenshot({ path: path.join(shots, `no215-dialog-${size}.png`) });

  // A list choice.
  await dialog.getByRole("button", { name: "14 days", exact: true }).click();
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  check(await stored() === 14, `${size}: choosing 14 days saves _nextUpDays: 14 on the workspace`, String(await stored()));
  const fourteen = await nextUpAfterSave(8);
  check(fourteen.includes("Plan the launch party") && fourteen.includes("Archive old campaign"), `${size}: Next up follows the new horizon without a reload`, fourteen.join(" | "));

  // Custom: validation, then a valid value.
  await openDialog();
  check(await dialog.getByRole("button", { name: "14 days", exact: true }).getAttribute("aria-pressed") === "true", `${size}: the dialog reopens on the saved choice`);
  await dialog.getByRole("button", { name: "Custom…", exact: true }).click();
  const custom = dialog.getByRole("textbox", { name: "Days ahead", exact: true });
  for (const bad of ["0", "366", "2.5", "abc"]) {
    await custom.fill(bad);
    const hint = await dialog.locator(".cmp-setting-hint").innerText();
    check(await save.isDisabled() && /whole number of days from 1 to 365/.test(hint), `${size}: custom "${bad}" is refused (Save off, hint shown)`, hint);
  }
  if (shots) await dialog.screenshot({ path: path.join(shots, `no215-dialog-invalid-${size}.png`) });
  await custom.fill("11");
  check(!(await save.isDisabled()), `${size}: custom 11 enables Save`);
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  check(await stored() === 11, `${size}: custom 11 is saved on the workspace`, String(await stored()));
  const eleven = await nextUpAfterSave(7);
  check(eleven.includes("Plan the launch party") && !eleven.includes("Archive old campaign"), `${size}: day 10 in, day 13 out at 11 days`, eleven.join(" | "));
  await openDialog();
  check(await dialog.getByRole("button", { name: "Custom…", exact: true }).getAttribute("aria-pressed") === "true"
    && await dialog.getByRole("textbox", { name: "Days ahead", exact: true }).inputValue() === "11", `${size}: a custom value reopens as Custom… 11`);
  // Cancel changes nothing.
  await dialog.getByRole("button", { name: "3 days", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  check(await stored() === 11, `${size}: Cancel keeps the saved horizon`);
  // Back to the default for the screenshots.
  await openDialog();
  await dialog.getByRole("button", { name: "7 days", exact: true }).click();
  await save.click();
  await dialog.waitFor({ state: "hidden" });
  check(await stored() === 7, `${size}: back to 7 days`);
}

(async () => {
  for (const size of SIZES) {
    const name = `claude-no215-${size}`;
    const info = JSON.parse(sandboxCli("start", name, "--size", size));
    const browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(15000);
    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    try {
      await home(page);
      const ids = await seed({ page, invoke });
      for (const [theme, storedTheme] of THEMES) {
        await page.evaluate((value) => { if (value) localStorage.setItem("notible-core-theme", value); else localStorage.removeItem("notible-core-theme"); }, storedTheme);
        await page.reload();
        await home(page);

        const quiet = await dashboard(page, "Projects");
        check(quiet && JSON.stringify(quiet.sections) === JSON.stringify(["capture", "Projects", "Next up"]), `${size} ${theme}: nothing dated shows capture, Projects, Next up only`, JSON.stringify(quiet?.sections));
        check(quiet?.quiet === "Nothing is due in the next 7 days." && quiet.nextUp.length === 0 && Math.abs(quiet.quietIndent) <= 2, `${size} ${theme}: one quiet line under its heading, no undated rows`, JSON.stringify(quiet));
        check(JSON.stringify(quiet?.projects) === JSON.stringify(["Notible3", "Northwind1"]) && quiet.fold === "+2 with no open work", `${size} ${theme}: project chips with open counts, empty ones folded`, JSON.stringify([quiet?.projects, quiet?.fold]));
        check(quiet?.capture > 0 && quiet.capture <= 562 && quiet.width <= 762, `${size} ${theme}: capture ≤ 560 px, column ≤ 760 px`, JSON.stringify([quiet?.capture, quiet?.width]));
        check(quiet?.overflow.length === 0, `${size} ${theme}: nothing scrolls sideways`, quiet?.overflow.join(", "));
        if (shots) await page.screenshot({ path: path.join(shots, `no215-nothing-dated-${size}-${theme}.png`) });

        const busy = await dashboard(page, "Client work");
        check(busy && JSON.stringify(busy.sections) === JSON.stringify(["capture", "Projects", "Next up", "Triage"]), `${size} ${theme}: busy workspace shows capture, Projects, Next up, Triage`, JSON.stringify(busy?.sections));
        const expected = ["Send the signed SOW back", "Checkout form loses the postcode", "Review the audit sample", "Draft homepage copy", "Collect access to the ledger"];
        check(JSON.stringify(busy?.nextUp) === JSON.stringify(expected), `${size} ${theme}: Next up = overdue + 7 days, by date`, busy?.nextUp.join(" | "));
        check(busy?.overflow.length === 0, `${size} ${theme}: nothing scrolls sideways (busy)`, busy?.overflow.join(", "));
        if (shots) await page.screenshot({ path: path.join(shots, `no215-busy-${size}-${theme}.png`) });

        if (theme === "light") await horizonFlow(page, invoke, ids, size);
      }
    } catch (error) {
      if (shots) await page.screenshot({ path: path.join(shots, `no215-crash-${size}.png`) }).catch(() => {});
      check(false, `${size}: scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/workspace-next-up\.cjs:\d+/g) || []).join(" ")}`);
    } finally {
      await browser.close().catch(() => {});
      sandboxCli("stop", name);
    }
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
