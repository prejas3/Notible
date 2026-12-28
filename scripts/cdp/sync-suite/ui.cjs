// Works the Sync settings page of any version, so a scenario can also run on a
// version that still had the defect (NO-466). The page since NO-460 is driven
// by ../sync-ui.cjs; the one before it (".nsync") only here.
const now = require("../sync-ui.cjs");
const { sleep } = now;

const PAGES = ".spage:not([data-dialog]), .nsync, .nsync-restore, .nsync-safety";
const STATUS = ".nsync-now p.status, .nsync-status .status";
const button = ({ page }, name) => page.getByRole("button", { name, exact: true });

/** Opens the Sync page. Resolves to true for the page since NO-460. */
async function open(s) {
  const { page } = s;
  // "The restore was not finished" and the like come first; a user closes them.
  if (await page.locator("#core-restore-notice-title").count()) await page.locator(".core-modal:has(#core-restore-notice-title) button").last().click();
  if (!await page.locator(PAGES).count()) {
    await page.getByRole("button", { name: /^(Settings|Ustawienia)$/ }).last().click();
    await page.locator(".core-settings-nav button", { hasText: /^(Sync|Synchronizacja)$/ }).first().click();
    await page.locator(PAGES).first().waitFor({ timeout: 15000 });
  }
  return await page.locator(".spage").count() > 0;
}

const legacyText = ({ page }) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.innerText).join(" ").replace(/\s+/g, " "), `${STATUS}, .nsync-error, .nsync-restore, .nsync-safety, .nsync-server-rows`);
const legacyState = ({ page }) => page.evaluate((sel) => document.querySelector(sel)?.dataset.state ?? "", STATUS);

const text = async (s) => (await open(s) ? now.text(s) : legacyText(s));
const state = async (s) => (await open(s) ? now.state(s) : legacyState(s));

/** Why Sync stands still: the page's own code, or null. */
async function problem(s) {
  if (await open(s)) return now.problem(s);
  const { page } = s;
  if (await page.locator(".nsync-restore").count()) return "restored";
  if (await page.locator(".nsync-safety").count()) return "unreadable";
  const said = await legacyText(s);
  if (/moved/.test(said)) return "moved";
  if (/removed from the server/.test(said)) return "removed";
  return await legacyState(s) === "error" ? "error" : null;
}

/** Everything else is synced, and each item that waits is listed with its reason. */
const waitingNamed = async (s) => await open(s) && (await now.tab(s, "place"), await s.page.locator(".spage [data-reason]").count()) > 0;

async function connected(s) {
  if (await open(s)) return now.connected(s);
  if (await s.page.locator(".nsync-server-rows").count()) return true;
  if (!await s.page.locator(".nsync").count() || !await button(s, "Use Google Drive").count()) return false;
  return s.simple || await s.page.locator(".nsync-key code").count() > 0;
}

const where = (text) => (/https:\/\/[^\s]+/.exec(text) ?? /[A-Z]:\\[^\n]+|\\\\[^\n]+/i.exec(text))?.[0].trim().toLowerCase().replace(/\\notible sync( simple)?$/, "") ?? "?";
/** Where it syncs, to tell which devices belong together. */
async function place(s) {
  if (!await connected(s)) return null;
  if (await open(s)) {
    await now.tab(s, "place");
    const facts = await s.page.evaluate(() => [...document.querySelectorAll(".spage dd")].map((e) => e.innerText).join("\n"));
    return where(facts);
  }
  return where(await s.page.locator(".nsync").innerText());
}

async function auto(s, on) {
  if (await open(s)) { if (await now.connected(s)) await now.setAuto(s, on); return; }
  await s.page.evaluate((on) => {
    const input = document.querySelector("#nsync-auto-toggle");
    if (input && input.checked !== on) { input.checked = on; input.dispatchEvent(new Event("change", { bubbles: true })); }
  }, on);
}

/**
 * Before NO-509 "Your devices use different places" had no button to look
 * again (`run.cjs --against` an older version). Automatic sync looks again after a start, so this is a start with it switched on for a moment.
 */
async function byItself(s, timeout) {
  const { page } = s;
  await now.setAuto(s, true);
  await page.reload();
  await page.getByRole("button", { name: /^(Settings|Ustawienia)$/ }).last().waitFor({ timeout: 30000 });
  await open(s);
  await page.evaluate(() => {
    window.__sawBusy = false;
    window.__busyWatch = new MutationObserver(() => { if (document.querySelector(".spage-status")?.dataset.tone === "busy") window.__sawBusy = true; });
    window.__busyWatch.observe(document.body, { attributes: true, childList: true, subtree: true });
  });
  await page.waitForFunction(() => window.__sawBusy, null, { timeout: 20000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector(".spage-status")?.dataset.tone !== "busy", null, { timeout });
  await now.setAuto(s, false);
  await now.tab(s, "place");
  return { state: await now.state(s), problem: await now.problem(s), text: await now.text(s) };
}

/** The button and the run it starts. */
async function sync(s, timeout = 90000) {
  if (await open(s)) {
    if (!await now.connected(s)) return { state: "error", problem: await now.problem(s), text: await now.text(s) };
    if (!await s.page.locator('.spage:not([data-dialog]) :is([data-act="syncNow"], [data-act="retry"])').count()) {
      if (await now.problem(s) === "moved") return byItself(s, timeout);
      return { state: "error", problem: await now.problem(s), text: await now.text(s) };
    }
    let result = await now.syncNow(s, timeout);
    // A change that came in meanwhile starts the next run at once: let it end too.
    for (let i = 0; i < 20 && result.state === "busy"; i++) { await sleep(500); result = { state: await now.state(s), problem: await now.problem(s), text: await now.text(s) }; }
    return result;
  }
  const { page } = s;
  const click = page.getByRole("button", { name: "Synchronise now" });
  if (!await page.locator(".nsync").count()) return { state: "error", problem: await problem(s), text: await legacyText(s) };
  if (!await click.isVisible()) await page.getByText("Synchronise", { exact: true }).click({ timeout: 5000 });
  await page.waitForFunction((sel) => document.querySelector(sel)?.dataset.state !== "busy", STATUS, { timeout });
  await page.evaluate((sel) => {
    window.__sawBusy = false;
    window.__busyWatch?.disconnect();
    window.__busyWatch = new MutationObserver(() => { if (document.querySelector(sel)?.dataset.state === "busy") window.__sawBusy = true; });
    window.__busyWatch.observe(document.querySelector(".nsync"), { attributes: true, subtree: true, childList: true });
  }, STATUS);
  await click.click({ timeout: 15000 });
  await page.waitForFunction((sel) => window.__sawBusy && ["ok", "error"].includes(document.querySelector(sel)?.dataset.state), STATUS, { timeout });
  return { state: await legacyState(s), problem: await problem(s), text: await legacyText(s) };
}

async function key(s) {
  if (s.simple) return null;
  if (await open(s)) {
    if (await now.connected(s)) return now.key(s);
    // The pause after a restore or a copy shows it beside its own button.
    if (!await s.page.locator(".spage [data-secret]").count()) {
      if (!await s.page.locator("[data-act=toggleKey]").count()) return null;
      await now.act(s.page, "toggleKey");
    }
    return s.page.locator(".spage [data-secret]").first().textContent();
  }
  if (await s.page.locator(".nsync-restore").count()) {
    if (!await s.page.locator(".nsync-restore code").count()) await button(s, "Show key").click();
    return s.page.locator(".nsync-restore code").innerText();
  }
  const code = s.page.locator(".nsync-key code");
  return await code.count() ? code.last().textContent() : null;
}

async function legacyChoose(s, at) {
  at.pick(s);
  await button(s, "Choose sync folder").click({ timeout: 10000 });
  await button(s, "Use Google Drive").waitFor({ timeout: 10000 });
}
async function legacyPair(s) {
  await button(s, "Pair this device").click();
  await s.page.waitForFunction(() => document.querySelector(".nsync-server-rows") || document.querySelector(".nsync-server .nsync-error")?.textContent, null, { timeout: 30000 });
}
async function legacyCheck(s, address, code) {
  if (!await s.page.locator("#nsync-server-address").count()) await button(s, "Use own server").click();
  if (address) await s.page.locator("#nsync-server-address").fill(address);
  await s.page.locator("#nsync-server-code").fill(code);
  await button(s, "Check server").click();
  await button(s, "Pair this device").waitFor({ timeout: 20000 });
}

/** The first device of a place; makes a key, or keeps the one it has. Resolves to the problem shown. */
async function first(s, at, { name, anyway, stop } = {}) {
  if (await open(s)) {
    if (await now.connected(s)) await now.changePlace(s);
    await leaveAnyway(s, anyway);
    await now.setup(s, { role: s.simple ? null : "first", place: at.kind, ...at.fields(s), name, stop });
    if (stop) return now.problem(s);
    if (await now.problem(s) === "empty") { await now.act(s.page, "goFirst"); await now.settled(s); }
    await auto(s, s.auto === true);
    return now.problem(s);
  }
  if (at.kind === "folder") {
    await legacyChoose(s, at);
    if (!s.simple && !await s.page.locator(".nsync-key code").count()) await button(s, "Create a new key").click();
  } else {
    if (!await s.page.locator("#nsync-server-address").count()) await button(s, "Use own server").click();
    if (await button(s, "First device").count()) await button(s, "First device").click();
    await legacyCheck(s, at.origin, at.code());
    await legacyPair(s);
  }
  return problem(s);
}

/** Joins a place other devices use, with a link or with the key; `goFirst` when it may be empty. Resolves to the problem shown. */
async function join(s, at, { workspaceKey, link, name, anyway, goFirst } = {}) {
  if (await open(s)) {
    if (await now.connected(s)) await now.changePlace(s);
    await leaveAnyway(s, anyway);
    const fields = link ? { link } : { ...at.fields(s), workspaceKey };
    const role = s.simple ? null : "other";
    await now.setup(s, { role, place: at.kind, ...fields, name });
    if (goFirst && await now.problem(s) === "empty") { await now.act(s.page, "goFirst"); await now.settled(s); }
    await auto(s, s.auto === true);
    return now.problem(s);
  }
  if (at.kind === "folder") {
    await legacyChoose(s, at);
    if (!s.simple && await s.page.locator("#nsync-pairing-key").count()) {
      await s.page.locator("#nsync-pairing-key").fill(workspaceKey, { force: true });
      await button(s, "Use this key").click();
      const yes = button(s, "Confirm");
      await Promise.race([yes.waitFor({ timeout: 8000 }).then(() => yes.click()), s.page.locator(".nsync-key code").waitFor({ state: "attached", timeout: 8000 })]).catch(() => {});
      await s.page.locator(".nsync-key code").waitFor({ state: "attached" });
    }
  } else {
    if (!await s.page.locator("#nsync-server-code").count()) await button(s, "Use own server").click();
    if (!link && await button(s, "Join an existing vault").count()) await button(s, "Join an existing vault").click();
    if (!link && workspaceKey && await s.page.locator("#nsync-move-key").count()) await s.page.locator("#nsync-move-key").fill(workspaceKey);
    await legacyCheck(s, link ? null : at.origin, link ?? at.code());
    await legacyPair(s);
  }
  return problem(s);
}

/** Unsent changes are named before a device leaves a place; `anyway` goes on. */
async function leaveAnyway(s, anyway) {
  if (await now.problem(s) !== "last-sync") return;
  if (!anyway) throw new Error(`leaving the place stops at: ${await now.text(s)}`);
  await now.act(s.page, "changePlace", "anyway");
  await s.page.locator("[data-k=start], [data-k=step-place]").first().waitFor({ timeout: 25000 });
}

async function invite(s) {
  if (await open(s)) { const link = await now.invite(s); await now.closeDialog(s); return link; }
  await button(s, "Add a device").click();
  const code = s.page.locator(".nsync-invite code");
  await code.waitFor({ timeout: 15000 });
  return code.textContent();
}

/** Disconnect to the end; `anyway` when the last sync can't finish. */
async function disconnect(s, { anyway } = {}) {
  const { page } = s;
  if (await open(s)) {
    await now.disconnect(s);
    const asked = page.locator("[data-problem=last-sync]");
    await page.locator("[data-k=start], [data-k=step-place]").or(asked).first().waitFor({ timeout: 40000 });
    if (await asked.count()) {
      if (!anyway) return problem(s);
      await now.act(page, "disconnect", "anyway");
      await now.left(s);
    }
    return problem(s);
  }
  await button(s, "Disconnect").click();
  const sure = button(s, "Disconnect and remove key"), done = button(s, "Use own server");
  await sure.or(done).first().waitFor({ timeout: 8000 });
  if (await sure.count()) await sure.click();
  await done.waitFor({ timeout: 20000 });
  return null;
}

/** The way out when the saved connection can't be read. Resolves to whether the first step is there. */
async function startOver(s) {
  await open(s);
  await now.act(s.page, "openReset");
  await now.act(s.page, "startOver");
  return now.left(s).then(() => true, () => false);
}

/** The way out after a restore or in a copied profile. */
async function connectAsNew(s) {
  if (await open(s)) { await now.act(s.page, "connectAsNew"); await now.left(s); return; }
  const go = button(s, "Connect as a new device");
  await go.click();
  await go.nth(1).waitFor({ timeout: 8000 });
  await go.last().click();
  await s.page.locator(".nsync").waitFor({ timeout: 10000 });
  await auto(s, false);
}

async function keepPlace(s) {
  if (await open(s)) await now.act(s.page, "keepOldPlace");
  else await button(s, "Keep using this location").click({ timeout: 5000 });
  await sleep(1500);
}

module.exports = { ...now, sleep, open, text, state, problem, waitingNamed, connected, place, auto, sync, key, first, join, invite, disconnect, connectAsNew, startOver, keepPlace, button };
