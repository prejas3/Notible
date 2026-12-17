// NO-398 HEADING-LINKS: a contents list of `[text](#anchor)` links, as GitHub
// and ReportIt's Markdown export write it, renders as links in a note, and
// Ctrl+click scrolls to the heading with that GitHub slug. The note's source
// stays as it was.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/heading-links.cjs
//
// MD=<file.md> imports that file instead of the built-in fictional handbook.
// SHOTS=<dir> saves Paper and Night screenshots. Needs a fresh
// `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");

const repo = path.resolve(__dirname, "../../..");
const NAME = `claude-heading-links-${randomBytes(3).toString("hex")}`;
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const invoke = (page, command, args = {}) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [command, args]);
const ready = (page) => page.getByRole("button", { name: /^(Create a note, folder or project|Utwórz notatkę, folder lub projekt)$/ }).first().waitFor({ timeout: 30000 });

// A fictional handbook in the shape ReportIt exports: contents, then chapters.
function handbook() {
  const places = ["Ridge", "Meadow", "Coastal", "River", "Summit", "Valley", "Delta", "Forest", "Lagoon", "Basin", "Cliff", "Dune", "Harbour"];
  const titles = Array.from({ length: 26 }, (_, i) => `${i + 1} Field survey for the ${places[i % 13]} stations${i >= 13 ? ", second round" : ""}`);
  const slug = (title) => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /gu, "-");
  return ["# Weather station handbook", "", "## Contents", "", ...titles.map((title) => `- [${title}](#${slug(title)})`), "",
    ...titles.flatMap((title) => [`## ${title}`, "", "Check readings at the station and record the time.", "", "### Summary", "", "- Temperature", "- Wind direction", ""])].join("\n");
}

(async () => {
  let browser = null;
  let started = false;
  const file = process.env.MD || path.join(os.tmpdir(), `${NAME}.md`);
  try {
    if (!process.env.MD) fs.writeFileSync(file, handbook());
    const title = fs.readFileSync(file, "utf8").match(/^# (.+)$/mu)?.[1] ?? "";
    const info = JSON.parse(sandboxCli("start", NAME, "--size", "1280x900"));
    started = true;
    browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await ready(page);
    await page.locator('input[type=file][accept*=".md"]').first().setInputFiles(file);
    await page.waitForFunction((name) => [...document.querySelectorAll(".core-sidebar *, nav *")].some((node) => node.textContent === name), title, { timeout: 20000 });
    const stored = async () => (await invoke(page, "list_objects", {})).find((object) => object.title === title)?.content;
    const before = await stored();
    for (const theme of ["paper", "night"]) {
      await page.evaluate((value) => { localStorage.setItem("notible-core-theme", value); localStorage.setItem("notible-language", "en"); }, theme);
      await page.reload();
      await ready(page);
      await page.locator(".core-sidebar, nav").getByText(title, { exact: true }).first().click();
      const links = page.locator('.core-editor-content .core-md-link[data-url^="#"]');
      await links.first().waitFor();
      const count = await links.count();
      check(count >= 26, `${theme}: the contents lines render as links`, String(count));
      // The link mark stays hidden until the caret is in the link.
      const shown = await links.first().innerText();
      check(!shown.includes("](#"), `${theme}: a contents link shows its text, not its source`, shown);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `heading-links-${theme}-contents.png`) });
      // Ctrl+click a middle and the last chapter's link: that heading flashes
      // and is on screen (the last one cannot reach the top of the page).
      for (const index of [12, count - 1]) {
        const link = links.nth(index);
        const expected = await link.evaluate((node) => [...node.childNodes].filter((n) => !(n instanceof Element && n.classList.contains("core-md-link-mark"))).map((n) => n.textContent).join(""));
        await link.click({ modifiers: ["Control"] });
        // Smooth scrolling through a long note takes a moment.
        const flashed = await page.waitForFunction(() => document.querySelector(".core-editor-content h2.is-fn-flash")?.textContent, null, { timeout: 1200 }).then((h) => h.jsonValue(), () => "");
        // The scroll settles after the smooth part (and any late-drawn blocks).
        await page.waitForTimeout(1200);
        const landed = await page.evaluate((name) => {
          const heading = [...document.querySelectorAll(".core-editor-content h2")].find((node) => node.textContent === name);
          const box = heading?.getBoundingClientRect();
          return { onScreen: Boolean(box && box.top >= -2 && box.bottom <= innerHeight), nearTop: Boolean(box && box.top >= -2 && box.top < innerHeight / 3), top: Math.round(box?.top ?? NaN) };
        }, expected);
        landed.text = flashed;
        // A middle chapter lands at the top, even with code and diagrams above it.
        check(landed.text === expected && landed.onScreen && (index === count - 1 || landed.nearTop), `${theme}: Ctrl+click jumps to "${expected}"`, JSON.stringify(landed));
        if (process.env.SHOTS && index === 12) await page.screenshot({ path: path.join(process.env.SHOTS, `heading-links-${theme}-jumped.png`) });
        await page.waitForTimeout(600);
      }
      // A plain click edits the link: the caret goes in and the source shows.
      await links.first().click();
      const editing = await page.waitForFunction(() => document.querySelector('.core-editor-content .core-md-link[data-url^="#"]')?.classList.contains("is-editing"), null, { timeout: 2000 }).then(() => true, () => false);
      check(editing, `${theme}: a plain click puts the caret in the link`);
      await page.keyboard.press("Escape");
    }
    await page.waitForTimeout(1200);
    check((await stored()) === before, "following links leaves the note's stored content unchanged");
    check(!errors.length, "no page errors", errors.join(" | "));
  } catch (error) {
    check(false, "scenario ran to the end", error instanceof Error ? error.stack : String(error));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (started) sandboxCli("stop", NAME);
    if (!process.env.MD) fs.rmSync(file, { force: true });
  }
  process.exit(failures.length ? 1 : 0);
})();
