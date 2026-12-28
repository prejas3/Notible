// The Sync page (NO-460) as a user works it, for the scenarios. Selectors are
// the page's own data-act / data-field names, so texts and languages can change.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const act = (page, name, arg, options) => page.locator(`[data-act="${name}"]${arg ? `[data-arg="${arg}"]` : ""}`).last().click(options);

async function panel({ page }) {
  if (await page.locator(".spage:not([data-dialog])").count()) return;
  await page.getByRole("button", { name: /^(Settings|Ustawienia)$/ }).last().click();
  await page.locator(".core-settings-nav button", { hasText: /^(Sync|Synchronizacja)$/ }).first().click();
  await page.locator(".spage:not([data-dialog])").first().waitFor({ timeout: 15000 });
}
/** The first step. Sync Simple has no first question, it starts with the place. */
const START = "[data-k=start], [data-k=step-place]";
const problem = ({ page }) => page.evaluate(() => document.querySelector(".spage [data-problem]")?.dataset.problem ?? null);
/** "Still listed on the old server" only informs: the steps go on beside it. */
const STOPS = ".spage [data-problem]:not([data-problem=still-listed])";
const connected = ({ page }) => page.evaluate(() => Boolean(document.querySelector(".spage-status")));
const text = ({ page }) => page.evaluate(() => { const n = document.querySelector(".spage:not([data-dialog])").cloneNode(true); n.querySelectorAll("style").forEach((s) => s.remove()); return n.innerText.replace(/\s+/g, " "); });
const tone = ({ page }) => page.evaluate(() => document.querySelector(".spage-status")?.dataset.tone ?? "");
/** "ok", "busy" or "error". A conflict copy or an open note is no error: that sync did all it could. */
const state = ({ page }) => page.evaluate(() => {
  const status = document.querySelector(".spage-status");
  if (!status) return "";
  if (status.dataset.tone === "busy") return "busy";
  const held = [...document.querySelectorAll(".spage [data-reason]")].some((n) => !["conflict", "open"].includes(n.dataset.reason));
  return document.querySelector(".spage [data-problem]") || held ? "error" : "ok";
});
/** A restored or copied workspace: nothing syncs until the user decides. */
async function paused(s, timeout = 20000) {
  await panel(s);
  await s.page.locator(":is([data-problem=restored], [data-problem=copied])").waitFor({ timeout });
}
const tab = async ({ page }, name) => { if (await page.locator(`#spage-tab-${name}[aria-pressed=false]`).count()) await act(page, "tab", name); };

async function setAuto(s, on) {
  await panel(s);
  await tab(s, "me");
  // The key, not the mouse: while a switch is on, a click on its middle lands on
  // the knob drawn over it and changes nothing (found on NO-466).
  if (await s.page.locator("#spage-auto").isChecked() !== on) await s.page.locator("#spage-auto").press("Space");
  await s.page.waitForFunction((on) => document.querySelector("#spage-auto")?.checked === on, on, { timeout: 5000 });
}
async function setName(s, name) {
  await tab(s, "me");
  await s.page.locator("#spage-device-name").fill(name);
  await s.page.locator("#spage-device-name").press("Tab");
}
/** The key, read the way a user copies it. */
async function key(s) {
  await panel(s);
  await tab(s, "me");
  if (await s.page.locator("#spage-row-key[aria-expanded=false]").count()) await act(s.page, "open", "key");
  if (!await s.page.locator("#spage-in-key [data-secret]").count()) await act(s.page, "toggleKey", "row");
  const value = await s.page.locator("#spage-in-key [data-secret]").textContent();
  await act(s.page, "toggleKey", "row");
  return value;
}
const keySaved = async (s) => { for (const name of ["keyNow", "keySaved"]) if (await s.page.locator(`[data-act=${name}]`).count()) await act(s.page, name); };

/** Sync now, or the problem's own button; waits for that run. `text`: the page, with what the run did. */
async function syncNow(s, timeout = 60000) {
  const { page } = s;
  await panel(s);
  const idle = () => page.waitForFunction(() => { const n = document.querySelector(".spage-status"); return n && n.dataset.tone !== "busy"; }, null, { timeout });
  await idle();
  await page.evaluate(() => {
    window.__sawBusy = false;
    window.__busyWatch?.disconnect();
    window.__busyWatch = new MutationObserver(() => { if (document.querySelector(".spage-status")?.dataset.tone === "busy") window.__sawBusy = true; });
    window.__busyWatch.observe(document.querySelector(".spage:not([data-dialog])"), { attributes: true, childList: true, subtree: true });
  });
  await page.locator('.spage:not([data-dialog]) :is([data-act="syncNow"], [data-act="retry"])').first().click();
  await page.waitForFunction(() => window.__sawBusy, null, { timeout: 15000 }).catch(() => {});
  await idle();
  await tab(s, "place");
  return { state: await state(s), problem: await problem(s), text: await text(s) };
}

/**
 * Goes through the steps, from the first question or, for `again`, from the
 * step a problem's button opened. `role` null in Sync Simple. `stop`: "check"
 * or "notes", the step to stay at.
 */
async function setup(s, { role, place, folder, link, address, code, workspaceKey, name, stop, again }) {
  const { page } = s;
  const next = () => page.locator(".spage button[type=submit]").click();
  await panel(s);
  if (role && !again) await act(page, "pickRole", role);
  if (again) { /* the place is chosen */ } else if (role === "first" || !role) { await page.locator(`#spage-place-${place}`).click({ force: true }); await next(); }
  else await act(page, "pickWay", place);
  if (place === "server") {
    if (link) await page.locator("[data-field=link]").fill(link);
    else {
      if (await page.locator('[data-act=pickVia][data-arg=code]').count()) await act(page, "pickVia", "code");
      await page.locator("[data-field=address]").fill(address);
      await page.locator("[data-field=code]").fill(code);
    }
  } else if (place === "folder") {
    folder();
    await act(page, "chooseFolder");
    await page.locator(".spage .spage-key").first().waitFor({ timeout: 10000 });
  }
  if (workspaceKey && role === "other" && !link) {
    if (!await page.locator("[data-field=key]").count()) await act(page, "otherKey");
    await page.locator("[data-field=key]").fill(workspaceKey);
  }
  await next();
  const step = (id) => page.locator(`[data-k=step-${id}]`);
  await step("check").or(step("notes")).or(page.locator(STOPS)).first().waitFor({ timeout: 25000 });
  let fingerprint = null;
  if (await step("check").count()) {
    fingerprint = await page.locator(".spage .spage-key").first().textContent();
    if (stop === "check") return fingerprint;
    await page.locator("#spage-same").check({ force: true });
    await next();
  }
  if (await page.locator(STOPS).count() || stop) return fingerprint;
  if (name) await page.locator("#spage-name").fill(name);
  await next();
  await settled(s);
  return fingerprint;
}
/** After "Connect": the first sync is done, or a problem is shown. */
async function settled(s) {
  const { page } = s;
  await page.locator(".spage-status").or(page.locator(STOPS)).first().waitFor({ timeout: 40000 });
  if (await connected(s)) {
    await page.waitForFunction(() => document.querySelector(".spage-status")?.dataset.tone !== "busy", null, { timeout: 120000 });
    await keySaved(s);
  }
}
/** Opens Disconnect and confirms. The last sync may still ask something. */
async function disconnect(s) {
  await tab(s, "me");
  await act(s.page, "openDisconnect");
  await act(s.page, "disconnect");
}
const changePlace = async (s) => { await tab(s, "place"); await act(s.page, "openMove"); await act(s.page, "changePlace"); await s.page.locator(`${START}, [data-problem=last-sync]`).first().waitFor({ timeout: 25000 }); };
/** Back at the first step: nothing is connected. */
const left = (s) => s.page.locator(START).first().waitFor({ timeout: 25000 });
/** "Add a device": the link, read from the dialog. */
async function invite(s) {
  await act(s.page, "openAdd");
  await act(s.page, "toggleLink", undefined, { timeout: 20000 });
  const link = await s.page.locator("[data-dialog=add] .spage-key").textContent();
  return link;
}
const closeDialog = (s) => s.page.keyboard.press("Escape");

module.exports = { sleep, act, panel, problem, connected, text, tone, tab, state, paused, settled, left, setAuto, setName, key, keySaved, syncNow, setup, disconnect, changePlace, invite, closeDialog };
