// Scenario (NO-218): notices disappear on time, do not follow you to other screens, and cover no controls.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/notices.cjs
//   NTC_SHOTS=<dir>   save screenshots per size and theme (UI cleanliness gate)
//   NTC_SIZES=1024x700,1920x1080
//
// CCS/1
// M:notices scenario
// RULE:checks NOTICE-RULE, NOTICE-SCREEN, NOTICE-REGION (CoreOnlyApp.tsx, core-only.css) and NOTICE-TIMEOUT-CAP (CorePluginSurfaces.tsx)
// FLOW:per size, fresh sandbox:
//   Core notice "1 item deleted for good." (Recovery) -> bottom-right, clear of header controls, × button, gone after about 4 s
//   same notice, then go to Notes -> cleared on the new screen
//   "moved to the trash" + Undo from an open note (the delete itself changes screen) -> still shown where you land, gone after about 8 s
//   × closes a notice without running its action
//   error bar (Duplicate blocked by a temporary sandbox trigger) -> same stack, ×, stays (6 s) and across screens until closed
//   plugin notice (Board card -> Move to trash) -> same stack, ×, not cleared by changing screen, does not overlap the error bar
//   Modules dialog opened over a plugin notice -> the dialog covers the notice, not the other way round
// LIMIT:the update toast needs a signed update feed; only its slot in the stack is checked
// Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const SIZES = (process.env.NTC_SIZES || "1024x700,1920x1080").split(",");
const shots = process.env.NTC_SHOTS;

async function home(page) {
  await page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
}

async function seed(ctx) {
  const ids = {};
  const make = async (title, type, parentId, props = {}, content) => (ids[title] = (await create(ctx, { title, type, parentId, props, ...(content ? { content } : {}) })).id);
  await make("Keep", "note", null);
  await make("Undo me", "note", null);
  await make("Close me", "note", null);
  const lines = Array.from({ length: 40 }, (_, index) => ({ type: "paragraph", content: [{ type: "text", text: `Line ${index + 1}` }] }));
  await make("Long note", "note", null, {}, JSON.stringify({ type: "doc", content: lines }));
  await make("Board project", "project", null, { status: "planned" });
  for (const title of ["Card one", "Card two", "Card three"]) await make(title, "task", ids["Board project"], { status: "todo" });
  for (const title of ["Gone one", "Gone two"]) {
    await make(title, "note", null);
    await ctx.invoke("trash_object", { id: ids[title] });
  }
  return ids;
}

async function open(page, title) {
  const row = page.locator(".core-sidebar .core-object-row").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) }).first();
  if (await row.isVisible().catch(() => false)) await row.click();
  else await openObject({ page }, title);
  await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
  await page.waitForTimeout(400);
}

async function openRecovery(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).last().click();
  await page.locator(".core-settings-nav button", { hasText: "Recovery" }).click();
  await page.getByRole("button", { name: "Delete forever", exact: true }).first().waitFor();
}

async function goNotes(page) {
  await page.locator(".core-list-heading-link").first().click();
  await page.waitForTimeout(300);
}

/** Where a notice sits: in the region, bottom-right, and whether it covers any header control. */
const placement = (selector) => {
  const el = [...document.querySelectorAll(selector)].at(-1);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const controls = [...document.querySelectorAll(".core-topbar button, .core-editor-toolbar button, .core-actions-trigger, .core-back-button, .core-settings-heading-actions button")]
    .filter((c) => c.offsetParent !== null)
    .map((c) => ({ name: c.getAttribute("aria-label") || c.textContent.trim(), r: c.getBoundingClientRect() }));
  const hit = controls.filter(({ r: c }) => c.width > 0 && c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top).map((c) => c.name);
  return {
    inRegion: Boolean(el.closest(".core-toast-region")),
    bottomRight: r.bottom >= innerHeight - 40 - 220 && r.right >= innerWidth - 40 && r.left >= 0 && r.top >= 0,
    covers: hit,
    hasClose: Boolean(el.querySelector(".core-notice-close, .core-plugin-notice-close")),
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
  };
};

/** Milliseconds from now until `selector` with `text` is gone, polling every 100 ms (null if it never appeared). */
async function lifetime(page, selector, text, limit) {
  const start = Date.now();
  const loc = page.locator(selector, { hasText: text });
  await loc.first().waitFor({ timeout: 5000 }).catch(() => {});
  const shown = Date.now();
  if (await loc.count() === 0) return null;
  while (Date.now() - shown < limit) {
    if (await loc.count() === 0) return Date.now() - start;
    await page.waitForTimeout(100);
  }
  return Infinity;
}

const trashRow = (page, title) => page.locator(".core-collection-row").filter({ has: page.getByRole("button", { name: "Delete forever", exact: true }) }).filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) });

async function deleteForever(page, title) {
  const row = trashRow(page, title);
  await row.getByRole("button", { name: "Delete forever", exact: true }).click();
  await page.locator(".core-restore-confirm").getByRole("button", { name: /^Delete .* forever$/ }).click();
}

(async () => {
  for (const size of SIZES) {
    const name = `codex-no221-${size}`;
    const info = JSON.parse(sandboxCli("start", name, "--size", size));
    const browser = await chromium.connectOverCDP(info.cdp);
    const page = browser.contexts()[0].pages()[0];
    page.setDefaultTimeout(15000);
    const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
    try {
      await home(page);
      const ids = await seed({ page, invoke });
      await page.reload();
      await home(page);
      check(await page.locator(".core-toast-region .core-toast-slot").count() === 2, `${size}: one notice region with slots for plugin notices and the update notice`);

      // 1. Core success notice: place, close button, about 4 s.
      await openRecovery(page);
      await deleteForever(page, "Gone one");
      const deleted = page.locator(".core-notice", { hasText: "1 item deleted for good." });
      await deleted.waitFor({ timeout: 5000 });
      const startedAt = Date.now();
      let at = await page.evaluate(placement, ".core-notice");
      check(at && at.inRegion && at.bottomRight, `${size}: "deleted for good" shows at the bottom right`, JSON.stringify(at));
      check(at && at.covers.length === 0, `${size}: "deleted for good" covers no header control`, JSON.stringify(at && at.covers));
      check(at && at.hasClose, `${size}: "deleted for good" has a close button`);
      if (shots) await page.screenshot({ path: path.join(shots, `no218-recovery-${size}-light.png`) });
      while (Date.now() - startedAt < 6000 && await deleted.count() > 0) await page.waitForTimeout(100);
      const stay = Date.now() - startedAt;
      check(stay >= 3300 && stay <= 4800, `${size}: "deleted for good" disappears after about 4 s`, `${stay} ms`);

      // 2. Leaving the screen clears it.
      await deleteForever(page, "Gone two");
      await page.locator(".core-notice", { hasText: "deleted for good" }).waitFor({ timeout: 5000 });
      await goNotes(page);
      check(await page.locator(".core-notice").count() === 0, `${size}: "deleted for good" does not follow you to Notes`);

      const alert = page.locator(".core-alert[role=alert]");
      async function duplicateKeep(fail) {
        const db = new (require("node:sqlite").DatabaseSync)(path.join(info.dir, "data", "notible.db"));
        try {
          db.exec("PRAGMA busy_timeout = 5000");
          if (fail) db.exec("CREATE TRIGGER fail_copy BEFORE INSERT ON objects WHEN NEW.title = 'Keep (copy)' BEGIN SELECT RAISE(ABORT, 'copy failed'); END");
          await page.locator(".core-sidebar .core-object-row").filter({ has: page.getByText("Keep", { exact: true }) }).first().click({ button: "right" });
          await page.getByRole("button", { name: "Duplicate", exact: true }).click();
          await (fail ? alert : page.locator(".core-notice", { hasText: "Duplicated." })).waitFor({ timeout: 5000 });
        } finally {
          try { if (fail) db.exec("DROP TRIGGER IF EXISTS fail_copy"); } finally { db.close(); }
        }
      }

      // 3. A notice raised by an action that itself changes screen stays where you land, with Undo, about 8 s.
      await open(page, "Undo me");
      await page.locator(".core-editor-toolbar").getByRole("button", { name: "Note actions", exact: true }).click(); await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
      const moved = page.locator(".core-notice", { hasText: "moved to the trash" });
      await moved.waitFor({ timeout: 5000 });
      const movedAt = Date.now();
      await page.waitForTimeout(600);
      check(await moved.count() === 1 && await moved.getByRole("button", { name: "Undo", exact: true }).count() === 1, `${size}: "moved to the trash" + Undo stays on the screen the delete leads to`);
      at = await page.evaluate(placement, ".core-notice");
      check(at && at.inRegion && at.covers.length === 0, `${size}: "moved to the trash" covers no header control`, JSON.stringify(at));
      await duplicateKeep(true);
      const undo = moved.getByRole("button", { name: "Undo" });
      await undo.click({ trial: true, timeout: 2000 });
      check(await undo.isVisible() && await alert.isVisible(), size + ": an error preserves Undo");
      if (shots) await page.screenshot({ animations: "disabled", path: path.join(shots, "no221-undo-" + size + ".png") });
      while (Date.now() - movedAt < 10000 && await moved.count() > 0) await page.waitForTimeout(100);
      const movedStay = Date.now() - movedAt;
      check(movedStay >= 7300 && movedStay <= 8800, `${size}: a notice with an action disappears after about 8 s`, `${movedStay} ms`);

      // 4. × closes it without running the action.
      await open(page, "Close me");
      await page.locator(".core-editor-toolbar").getByRole("button", { name: "Note actions", exact: true }).click(); await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
      await moved.waitFor({ timeout: 5000 });
      await moved.getByRole("button", { name: "Close", exact: true }).click();
      await page.waitForTimeout(300);
      const trash = (await invoke("list_trash")).map((object) => object.id);
      check(await page.locator(".core-notice").count() === 0 && trash.includes(ids["Close me"]), `${size}: × closes a notice and does not run its Undo`);

      check(await alert.isVisible(), size + ": unrelated trash success leaves the error visible");
      await duplicateKeep(false);
      check(await alert.count() === 0, size + ": successful Duplicate retry clears its error");

      // 5. Error bar: same stack, close button, stays until closed, also across screens.
      await duplicateKeep(true);
      at = await page.evaluate(placement, ".core-alert[role=alert]");
      check(at && at.inRegion && at.bottomRight && at.covers.length === 0 && at.hasClose, `${size}: an error shows in the same stack, covers no control and has ×`, JSON.stringify(at));
      await page.waitForTimeout(6000);
      await open(page, "Board project");
      check(await alert.count() === 1, `${size}: an error stays (6 s, and after changing screen) until you close it`);

      // 5b. A menu opened near the bottom right sits over a lingering error, not under it (NO-217 review):
      // the slash menu was z-index 5, under the stack's 36.
      await open(page, "Long note");
      await page.getByText("Line 3", { exact: true }).click();
      await page.keyboard.press("Control+End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("A long line that runs towards the right edge of the note column here ", { delay: 5 });
      await page.keyboard.type("/");
      await page.locator(".core-slash-menu").waitFor({ timeout: 5000 });
      const slash = await page.evaluate(() => {
        const m = document.querySelector(".core-slash-menu").getBoundingClientRect();
        const r = document.querySelector(".core-alert[role=alert]").getBoundingClientRect();
        const [x0, x1, y0, y1] = [Math.max(m.left, r.left), Math.min(m.right, r.right), Math.max(m.top, r.top), Math.min(m.bottom, r.bottom)];
        if (x1 <= x0 || y1 <= y0) return "no overlap";
        return document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2)?.closest(".core-slash-menu") ? "menu" : "error";
      });
      check(slash !== "error", `${size}: the slash menu is drawn over the error where they meet (${slash})`);
      await page.keyboard.press("Escape");
      check(await alert.count() === 1, `${size}: the error is still there after the menu closes`);
      await open(page, "Board project");

      // 6. Plugin notice: same stack, ×, not screen-bound, no overlap with the error.
      await page.locator(".core-main").getByText("Card one", { exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to trash", exact: true }).click();
      const pluginNotice = page.locator(".core-plugin-notice", { hasText: "Moved to trash" });
      await pluginNotice.waitFor({ timeout: 5000 });
      at = await page.evaluate(placement, ".core-plugin-notice");
      check(at && at.inRegion && at.covers.length === 0 && at.hasClose, `${size}: a plugin notice shows in the same stack, covers no control and has ×`, JSON.stringify(at));
      const overlap = await page.evaluate(() => {
        const [a, b] = [document.querySelector(".core-plugin-notice"), document.querySelector(".core-alert[role=alert]")].map((el) => el.getBoundingClientRect());
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
      check(!overlap, `${size}: the plugin notice and the error stack without overlapping`);
      if (shots) await page.screenshot({ path: path.join(shots, `no218-stack-${size}-light.png`) });
      await open(page, "Keep");
      check(await pluginNotice.count() === 1, `${size}: a plugin notice is not cleared by changing screen (it is not about that screen)`);
      await pluginNotice.getByRole("button", { name: "Close", exact: true }).click();
      await alert.getByRole("button", { name: "Close", exact: true }).click();
      await page.waitForTimeout(300);
      check(await pluginNotice.count() === 0 && await alert.count() === 0, `${size}: × closes the plugin notice and the error`);

      // 7. A dialog covers a notice, not the other way round.
      await open(page, "Board project");
      await page.locator(".core-main").getByText("Card two", { exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Move to trash", exact: true }).click();
      await pluginNotice.waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "Project actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Modules and view settings…", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      const onTop = await page.evaluate(() => {
        const r = document.querySelector(".core-plugin-notice")?.getBoundingClientRect();
        if (!r) return "no notice";
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return top?.closest(".core-toast-region") ? "notice" : "dialog";
      });
      check(onTop === "dialog", `${size}: the Modules dialog covers a notice`, onTop);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" }).catch(() => {});

      // Dark theme screenshot of the stack.
      if (shots) {
        await page.evaluate(() => localStorage.setItem("notible-core-theme", "night"));
        await page.reload();
        await home(page);
        await page.waitForTimeout(1500);
        await open(page, "Board project");
        await page.locator(".core-main").getByText("Card three", { exact: true }).click({ button: "right" });
        await page.getByRole("menuitem", { name: "Move to trash", exact: true }).click();
        await pluginNotice.waitFor({ timeout: 5000 });
        await page.screenshot({ path: path.join(shots, `no218-stack-${size}-dark.png`) });
        await page.evaluate(() => localStorage.removeItem("notible-core-theme"));
      }
    } catch (error) {
      check(false, `${size}: scenario ran to the end`, String(error && error.stack || error).split("\n").slice(0, 4).join(" | "));
      if (shots) await page.screenshot({ path: path.join(shots, `no218-error-${size}.png`) }).catch(() => {});
    } finally {
      await browser.close().catch(() => {});
      sandboxCli("stop", name);
    }
  }
  console.log(failures.length === 0 ? "All checks passed." : `${failures.length} check(s) failed.`);
  process.exit(failures.length === 0 ? 0 : 1);
})().catch((error) => { console.error(error); process.exit(1); });
