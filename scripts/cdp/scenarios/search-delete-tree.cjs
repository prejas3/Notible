// Scenario (NO-217, review of NO-216's DESCENDANTS-FROM-WORKSPACE fix): deleting
// a container while the sidebar search is open.
//
//   NODE_PATH="$TEMP/notible-pw/node_modules" node scripts/cdp/scenarios/search-delete-tree.cjs
//
// With search open, the delete count and "Move 3 items to Trash" must cover everything
// inside the container (NO-216's fix), but not an item inside it that was
// already deleted on its own during the same search: that item must not be
// counted, re-trashed or brought back by the container's Undo.
// Needs a fresh `npm run sandbox:build`. Exit code 1 on any failure.
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { create, openObject } = require("../../demo/lib.cjs");

const repo = path.resolve(__dirname, "../../..");
const sandboxCli = (...args) => execFileSync("node", [path.join(repo, "scripts/cdp/sandbox.cjs"), ...args], { encoding: "utf8" });
const failures = [];
const check = (ok, message, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${message}${ok || !detail ? "" : `\n     ${detail}`}`); if (!ok) failures.push(message); };
const NAME = "claude-search-delete";

(async () => {
  const info = JSON.parse(sandboxCli("start", NAME, "--size", "1024x700"));
  const browser = await chromium.connectOverCDP(info.cdp);
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(15000);
  const invoke = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);
  const home = () => page.getByRole("button", { name: "Create a note, folder or project", exact: true }).first().waitFor({ timeout: 30000 });
  const open = async (title) => {
    await openObject({ page }, title);
    await page.waitForFunction((name) => document.querySelector(".core-title-input")?.value === name, title, { timeout: 15000 });
    await page.waitForTimeout(500);
  };
  const trashOf = async () => new Map((await invoke("list_trash")).map((object) => [object.id, object.trashed_at]));
  try {
    await home();
    const ctx = { page, invoke };
    const box = await create(ctx, { title: "Zeta box", type: "folder" });
    const inner = await create(ctx, { title: "Zeta inner", type: "folder", parentId: box.id });
    const leaf = await create(ctx, { title: "Zeta leaf", type: "note", parentId: inner.id });
    const loose = await create(ctx, { title: "Zeta loose", type: "note", parentId: box.id });
    await page.reload();
    await home();

    // The search stays open for the whole run (each open types a title into it).
    await open("Zeta loose");
    await page.getByRole("button", { name: "Note actions", exact: true }).click(); await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
    await page.locator(".core-notice", { hasText: "moved to the trash" }).first().waitFor({ timeout: 8000 });
    const looseTrashedAt = (await trashOf()).get(loose.id);
    check(Boolean(looseTrashedAt), "the loose note went to the trash on its own");
    await page.waitForTimeout(1200);

    await open("Zeta box");
    // openObject typed the title into the search box: the search stays open throughout.
    check((await page.locator(".core-search input").inputValue()).trim() !== "", "search is still open");
    // Deleting "Zeta loose" landed on "Zeta box", so its "1 item moved" + Undo notice is still here (NO-218: a
    // notice stays on the screen the action leads to). Close it, so the notice read below is Delete all's own.
    const earlier = page.locator(".core-notice", { hasText: "moved to the trash" });
    if (await earlier.count() > 0) await earlier.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Folder actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to Trash", exact: true }).click();
    const first = await page.locator(".core-actions-menu-list").innerText();
    check(/\+ 2 items/.test(first), "with search open, the count covers what is inside (2), not the already-deleted note", first);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Move 3 items to Trash", exact: true }).click();
    const notice = page.locator(".core-notice", { hasText: "moved to the trash" }).last();
    await notice.waitFor({ timeout: 8000 });
    const noticeText = await notice.innerText();
    check(/3 items moved to the trash/.test(noticeText), "Delete all trashes the folder and the 2 items inside", noticeText);
    const after = await trashOf();
    check([box.id, inner.id, leaf.id].every((id) => after.has(id)), "the folder, its subfolder and the note in it are in the trash");
    check(after.get(loose.id) === looseTrashedAt, "the note deleted earlier is not trashed again (its trash time is unchanged)", `${looseTrashedAt} → ${after.get(loose.id)}`);

    await notice.getByRole("button", { name: "Undo" }).click();
    await page.waitForTimeout(1500);
    const undone = await trashOf();
    check(![box.id, inner.id, leaf.id].some((id) => undone.has(id)), "Undo brings the folder and its contents back");
    check(undone.has(loose.id), "Undo does not bring back the note that was deleted on its own");
  } catch (error) {
    check(false, `scenario crashed: ${error.message.split("\n")[0]} ${(error.stack.match(/search-delete-tree\.cjs:\d+/g) || []).join(" ")}`);
  } finally {
    await browser.close().catch(() => {});
    sandboxCli("stop", NAME);
  }
  console.log(failures.length ? `\n${failures.length} failure(s)` : "\nAll checks passed.");
  process.exit(failures.length ? 1 : 0);
})();
