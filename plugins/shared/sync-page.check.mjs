// Check for sync-page.js (NO-479): node plugins/shared/sync-page.check.mjs
// Renders every state in both languages and drives the page like a user would.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { keysOf, mergedStrings, withPage, pageBlock } from "../../scripts/sync-page-inline.mjs";
import { syncPage } from "./sync-page.js";
import { KEY, LINK, NOW, STATES } from "./sync-page.states.mjs";

const source = readFileSync(new URL("./sync-page.js", import.meta.url), "utf8");
const pl = JSON.parse(readFileSync(new URL("./sync-page.pl.json", import.meta.url), "utf8")).strings;

// ------------------------------------------------------------------ the source
const code = source.replace(/^\s*(\/\/|\/?\*).*$/gm, "");
for (const [what, pattern] of Object.entries({
  "an import": /^\s*import\b|\bimport\(/m, "storage": /\b(localStorage|sessionStorage|indexedDB|storage\.)/, "the network": /\bfetch\(|XMLHttpRequest|WebSocket/,
  "encryption": /\bcrypto\.|\.subtle\b/, "the plugin context": /\bcontext\b/, "raw HTML": /innerHTML|insertAdjacentHTML/, "a system control": /h\("select"|datalist|type: "date"|\b(alert|confirm|prompt)\(/,
  "a colour of its own": /#[0-9a-f]{3,8}\b(?=[;\s"])|\b(rgb|hsl)a?\(/i, "a fallback colour": /var\(--[\w-]+\s*,/,
})) assert.ok(!pattern.test(code), `sync-page.js uses ${what}: ${code.match(pattern)?.[0]}`);

const keys = keysOf(source);
assert.deepEqual(keys.filter((key) => !pl[key]), [], "texts without Polish");
const panelKeys = keysOf(pageBlock("sync-panel"));
assert.deepEqual(Object.keys(pl).filter((key) => !keys.includes(key) && !panelKeys.includes(key)), [], "Polish nobody uses");
const slots = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();
for (const [key, value] of Object.entries(pl)) {
  assert.ok(key.length <= 300 && value.length <= 300, `over 300 characters: ${key.slice(0, 50)}`);
  assert.equal(slots(value), slots(key), `different {values}: ${key}`);
  assert.equal(value.split("**").length, key.split("**").length, `different bold: ${key}`);
}

// -------------------------------------------------------------------- the page
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const doc = dom.window.document;
const missing = new Set();
const translate = (lang) => (key, values) => {
  if (!keys.includes(key)) missing.add(key);
  return (lang === "pl" ? pl[key] ?? key : key.replace(/#\w+$/, "")).replace(/\{(\w+)\}/g, (all, name) => {
    // A slot left in the text fails below, where the whole page is read.
    return values?.[name] ?? all;
  });
};
const ACTIONS = ["count", "retry", "syncNow", "connectAgain", "connectAsNew", "connectNewPlace", "keepOldPlace", "signIn", "signOut", "chooseFolder", "openPlugins", "openBackups", "openItem", "reviewConflicts", "dismissProblem", "cancelSetup", "findServers", "checkServer", "connect", "disconnect", "startOver", "changePlace", "keySaved", "setSetting", "createInvite", "closeInvite", "stopSignIn", "ignoreUnread"];
function open(state, { lang = "en", memory = {}, on = {} } = {}) {
  const place = doc.createElement("div");
  doc.body.replaceChildren(place);
  const calls = [];
  const actions = Object.fromEntries(ACTIONS.map((name) => [name, (arg) => { calls.push([name, arg]); return on[name]?.(arg); }]));
  const modal = ({ title, mount }) => {
    const box = doc.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", title);
    doc.body.append(box);
    const surface = mount({ container: box });
    return { dispose() { box.remove(); surface.dispose(); } };
  };
  const page = syncPage.mount(place, { t: translate(lang), locale: lang, state, actions, modal, memory, now: () => NOW });
  const find = (selector) => doc.body.querySelector(selector);
  const act = (name, arg) => { const node = find(`[data-act="${name}"]${arg ? `[data-arg="${arg}"]` : ""}`); assert.ok(node, `no button for ${name} ${arg ?? ""}`); node.click(); };
  const type = (id, value) => { const input = find(`#spage-${id}`); input.focus(); input.value = value; input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); };
  const next = () => { const button = find("button[type=submit]"); assert.equal(button.disabled, false, "Next is off"); button.click(); };
  const text = () => { const copy = doc.body.cloneNode(true); copy.querySelectorAll("style").forEach((node) => node.remove()); return copy.textContent; };
  return { page, calls, memory, find, act, type, next, text, place };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const seen = new Set();
const pluginActs = new Set();
for (const { id, group, state, memory, dialog } of STATES) for (const lang of ["en", "pl"]) {
  const before = JSON.stringify(state);
  const it = open(structuredClone(state), { lang, memory: structuredClone(memory) });
  if (dialog) it.act(dialog);
  const text = it.text();
  const where = `${id} (${lang})`;
  assert.doesNotMatch(text, /undefined|null|NaN|\[object|\{\w+\}|\*\*|#few/, where);
  assert.equal(JSON.stringify(state), before, `${where}: the page changed the state`);
  // Names, headings and controls a screen reader can use; nothing by colour alone.
  const ids = [...doc.body.querySelectorAll("[id]")].map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length, `${where}: the same id twice`);
  for (const node of doc.body.querySelectorAll("button")) {
    assert.ok(node.textContent.trim(), `${where}: a button without words`);
    assert.ok(node.type === "submit" || node.dataset.act, `${where}: a button that does nothing`);
    if (node.dataset.act) pluginActs.add(node.dataset.act);
  }
  for (const node of doc.body.querySelectorAll("input")) assert.ok(node.labels.length || node.getAttribute("aria-label") || node.getAttribute("aria-labelledby"), `${where}: an input without a name`);
  for (const node of doc.body.querySelectorAll("[aria-describedby],[aria-labelledby]")) for (const name of ["aria-describedby", "aria-labelledby"]) for (const ref of (node.getAttribute(name) ?? "").split(" ").filter(Boolean)) assert.ok(doc.getElementById(ref), `${where}: ${name} points at nothing (${ref})`);
  for (const node of doc.body.querySelectorAll("svg")) assert.ok(node.getAttribute("aria-hidden") === "true" || node.getAttribute("aria-label"), `${where}: a picture without words`);
  if (state.connection) {
    const status = it.find(".spage-status");
    assert.ok(status.querySelector("strong").textContent, `${where}: no answer in words`);
    if (state.lastSync) assert.ok(status.textContent.includes(lang === "pl" ? "Ostatnia synchronizacja:" : "Last sync:"), `${where}: no last sync`);
  }
  const problem = state.problem ?? state.setup?.problem;
  if (problem) {
    const card = it.find("[data-problem]");
    assert.equal(card.dataset.problem, problem.code, where);
    assert.ok(card.querySelector(".spage-safe").textContent, `${where}: doesn't say whether the notes are safe`);
    // Trouble must never lead to Disconnect ("still-listed" comes after it, "last-sync" once it was chosen).
    if (problem.code !== "still-listed" && problem.action !== "disconnect" && problem.code !== "google-signed-out") assert.doesNotMatch(card.textContent, /disconnect|rozłącz/i, `${where}: advises Disconnect`);
  }
  if (group === "simple") {
    assert.ok(!it.find("[data-secret], #spage-key, [data-act=toggleKey], [data-arg=server]"), `${where}: Sync Simple shows a key or a server`);
  }
  if (!["key-open", "save-key", "not-saved", "disconnect-key-unsaved", "start-over-key", "last-sync-disconnect-unknown"].includes(id)) assert.ok(!text.includes(KEY), `${where}: the key is on the screen unasked`);
  if (id !== "add-link-shown") assert.ok(!text.includes(LINK), `${where}: the link is on the screen unasked`);
  if (problem) seen.add(problem.code);
  for (const item of state.waiting ?? []) { seen.add(`wait:${item.reason}`); if (state.waiting.length < 6 && item.name) assert.ok(text.includes(item.name), `${where}: ${item.name} isn't named`); }
  it.page.dispose();
  assert.equal(it.place.childNodes.length, 0, `${where}: something is left behind`);
}
assert.deepEqual([...missing], [], "texts the locale check can't see");
const block = source.slice(source.indexOf("const problems = {"), source.indexOf("const keyValue"));
for (const [, code] of block.matchAll(/^ {6}"?([\w-]+)"?: \((?:p)?\) => (?:\(\{|\{)/gm)) assert.ok(seen.has(code), `no test state for the problem ${code}`);
for (const reason of ["conflict", "open", "plugin", "image-missing", "image-type", "image-refused", "image-access", "clock", "space", "rejected", "refused", "images", "copy", "changing"]) assert.ok(seen.has(`wait:${reason}`), `no test state for ${reason}`);

// ---------------------------------------------- the warnings about losing data
const shows = (id, ...parts) => { const s = STATES.find((x) => x.id === id); const it = open(s.state, { memory: structuredClone(s.memory) }); if (s.dialog) it.act(s.dialog); for (const part of parts) assert.match(it.text(), part, `${id}: ${part}`); it.page.dispose(); };
shows("other-notes", /Back up first/, /newer one wins/, /conflict copy/, /Different notes all stay/, /may come back as copies/, /Trash stays there/, /older version of Sync does this for notes only/, /update Sync there first/, /deleting applies everywhere/);
shows("first-notes", /version history.*only on this device/);
shows("moving", /Sync all your devices first and stop editing/, /old data stays where it is/);
shows("move", /Sync all your devices first and stop editing/, /old place gets no more changes/);
shows("other-key", /old key opens the data in your old place/, /Save it first/);
shows("save-key", /Nobody can recover it/, new RegExp(KEY));
shows("key-open", /older Notible/, /Nobody can recover it/);
shows("other-link", /contains your encryption key/, /once, for 10 minutes/);
shows("check-server", /If they differ, don't connect/, /remembers the fingerprint/);
shows("other-drive", /Images in notes travel only while/);
shows("disconnect", /key is removed from this device/, /haven't saved a copy, nobody can open/);
shows("disconnect-key-unsaved", new RegExp(KEY));
shows("start-over", /can't read the key, so make sure another device has it/);
shows("start-over-key", new RegExp(KEY));
shows("drive", /Your notes and encryption key stay/);
shows("simple-notes-drive", /read, change and permanently delete/, /encryption key is on the same Drive/, /use the Notible Sync plugin/, /Back up first/);
shows("simple-notes-folder", /read and change your notes/, /stored next to them/);
shows("simple-synced", /Anyone with access to this folder/);
shows("add-old-server", /Notible Server 1\.0 or later/);
shows("still-listed", /still lists this device/, /choose Devices and remove “Laptop”/);
shows("certificate", /login page/, /renewed the certificate/, /Choose “I renewed the certificate”/);
shows("restored", /backup was restored/, /from another computer/, /may return as copies/, /remove the old device in the server panel/, /nothing is sent/);
shows("last-sync-sign-out", /until you sign in again/, /Sign out anyway/, /“Renovation plan”/);
shows("last-sync-waiting", /still waiting in the old place/, /“Budget”/);
shows("moving-last-sync", /Change the place anyway/, /go to the new place/);
shows("simple-key-missing", /key file/, /sync on the other computer first/);
shows("unknown", /HTTP 500/, /copy the line below/);
shows("offline-manual", /press Try now/, /Some changes are waiting/);
shows("google-signed-out-own", /signed out of Google/, /other devices may have to sign in again/);
shows("details", /3 changes in/);
shows("first-server-outside", /Tailscale, WireGuard or ZeroTier/, /own domain/, /Cloudflare Access/, /Add a service token/);
for (const id of ["offline", "setup-offline", "setup-offline-first"]) shows(id, /Tailscale or your VPN is on/);
shows("no-server-code", /Client secret/);
shows("sign-in-missing", /Try again first/, /connect this device again/, /Your notes are on this device/);
shows("sign-in-locked", /still there/, /ERROR_NO_SUCH_LOGON_SESSION/);
shows("sign-in-full", /Credential Manager/);
shows("setup-sign-in-full", /make a new link or code/);
shows("expired", /about six months/, /encryption key are on this device/);
shows("folder-read-only", /can only read Z:/, /still arrive/, /Not everything is synced/);
shows("folder-refused", /File Explorer/, /Sync has stopped/);
shows("unread-key", /changes from “Desktop”/, /Compare the key on both devices/, /Not everything is synced/);
shows("unread-several", /“Desktop”\. Its file/, /“Old laptop”\. Its file/, /Another device\. It uses/);
shows("disconnect-folder", /encrypted notes stay in the shared folder/, /delete the “Notible Sync” folder/);
shows("simple-disconnect", /encryption key stay in the shared folder/, /“Notible Sync Simple” folder/);
// What fits one place only isn't said about another.
const hides = (id, part) => { const s = STATES.find((x) => x.id === id); const it = open(s.state, { memory: structuredClone(s.memory) }); if (s.dialog) it.act(s.dialog); assert.doesNotMatch(it.text(), part, `${id}: ${part}`); it.page.dispose(); };
for (const id of ["offline-drive", "offline-folder", "setup-offline-drive"]) hides(id, /VPN|Tailscale/);
for (const id of ["setup-offline", "setup-offline-drive"]) hides(id, /keep trying by ourselves/);
for (const id of ["first-server", "other-code"]) hides(id, /Cloudflare|Tailscale/);
hides("simple-unread", /encryption key/i);
hides("unread-key", /Everything is synced/);
hides("sign-in-locked", /no longer has/, /Connect again/);
hides("expired", /was removed/);
shows("disconnect", /send your last changes first/, /encrypted notes stay on the server/, /You need it to connect again/);
shows("move", /encrypted notes stay on the server/, /encryption key you have now/);
shows("simple-move", /encryption key stay in the shared folder/);
shows("last-sync-disconnect", /“Renovation plan”, “Shopping”/, /only on this device/, /they are gone/, /Not everything is synced/, /Show key/);
shows("last-sync-disconnect-unknown", /since the last sync/, new RegExp(KEY));
shows("last-sync-move", /and 2 more/, /go to the new place/);
shows("moved-server", /“Desktop” now syncs somewhere else/, /uses your own server now/, /notes and encryption key are on this device/, /no longer exchanges changes/, /Change it back on “Desktop”.*choose “Check again” here/, /different places/);
shows("moved-folder", /uses another shared folder now/);
shows("kept-old-place", /Everything is synced/, /now syncs somewhere else/);
shows("simple-moved", /uses Google Drive now/);
shows("empty-folder", /We looked in Z:/, /another folder, or it hasn't synced yet/, /Go on as the first device/);
shows("empty-drive", /signed in as jan@example\.com/, /Use another account/);
shows("full-folder", /out of space/);
shows("simple-folder-limit", /change the place to Google Drive on all/);
shows("first-place", /on a NAS or network drive/, /one place at a time/);
shows("simple-start", /on a NAS or network drive/, /one place at a time/);
shows("first-server", /Set the NAS up on the server/);
shows("clock", /This computer's clock, or the one on “Desktop”, looks wrong/, /Compare the date and time here and on “Desktop”/, /arrive by themselves after/, /also from the Trash/, /Nothing was deleted/);
hides("clock-unnamed", /by themselves after/);
shows("everything", /Written with a wrong clock/, /“Friday meeting”/, /arrive by themselves after/);
shows("too-large", /over 64 MB/, /this device sends nothing/, /Your notes are on this device/, /still arrive/, /Not everything is synced/);
hides("too-large", /out of space|Can't reach/);
// The limits in the texts are Core's.
const limitIn = (file) => readFileSync(new URL(file, import.meta.url), "utf8").match(/const MAX_FILE(?:: usize)? = (.*);/)[1];
assert.equal(limitIn("../notible-sync/main.js"), "64 * 1024 * 1024");
assert.equal(limitIn("../../src-tauri/src/sync_http.rs"), "64 * 1024 * 1024", "what a device reads is what it may send");
const core = readFileSync(new URL("../../src-tauri/src/sandbox.rs", import.meta.url), "utf8");
for (const [id, text, limit] of [["folder-limit", /up to 1 GB/, "SHARED_MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;"], ["folder-limit-files", /20,000 files/, "SHARED_MAX_FILES: usize = 20_000;"], ["folder-limit-notes", /64 MB/, "SHARED_MAX_BYTES: u64 = 64 * 1024 * 1024;"]]) {
  shows(id, text, /even when the drive has more room/);
  assert.ok(core.includes(limit), `Core's limit changed: ${limit}`);
  assert.doesNotMatch(open(STATES.find((s) => s.id === id).state).text(), /out of space/, id);
}

// --------------------------------------------------- setting up, step by step
{
  const setup = STATES[0].state;
  const it = open(setup);
  it.act("pickRole", "other");
  // Every way in is on the first screen, without a scroll or a dead end.
  assert.deepEqual([...doc.querySelectorAll("[data-act=pickWay]")].map((node) => node.dataset.arg), ["server", "drive", "folder"]);
  assert.equal(doc.activeElement.tagName, "H3", "focus follows the step");
  assert.equal(it.find("button[type=submit]").disabled, true);
  it.type("link", LINK);
  it.next();
  assert.deepEqual(it.calls.at(-1), ["checkServer", { place: "server", role: "other", link: LINK, address: null, code: null, key: null, access: null, deviceName: "Laptop" }]);
  assert.equal(it.find("button[type=submit]").getAttribute("aria-disabled"), "true", "busy while it checks");
  await settle();
  it.page.update({ ...setup, setup: { server: { name: "Home server", origin: "https://x", matchesLink: true } } });
  assert.ok(it.find("[data-k=step-notes]"), "goes on by itself");
  assert.ok(it.find("[data-slot=leading-version]").hidden, "room for the leading version, not built");
  it.next();
  assert.equal(it.calls.at(-1)[0], "connect");
  await settle();
  // A used code leads back to the field, and typing clears the message.
  it.page.update({ ...setup, setup: { problem: { code: "bad-code" } } });
  assert.ok(it.find("[data-k=step-connect]") && it.find("[data-problem=bad-code]"));
  it.type("link", LINK);
  assert.equal(it.calls.at(-1)[0], "dismissProblem");
  await settle();
  // Connected: nothing typed is kept, the key least of all.
  it.page.update(STATES.find((s) => s.id === "synced").state);
  assert.ok(!JSON.stringify(it.memory).includes("notible://"), "the link stays in memory");
  it.page.dispose();
}
for (const id of ["empty-folder", "simple-empty-folder"]) {
  // Nothing at the chosen place: back to the choice, look again, or go on knowingly.
  const s = STATES.find((x) => x.id === id);
  const clean = { ...s.state, setup: { ...s.state.setup, problem: null } };
  const it = open(clean, { memory: { ...structuredClone(s.memory), step: "notes" } });
  it.page.update(s.state);
  assert.ok(it.find("[data-k=step-connect] [data-act=chooseFolder]"), `${id}: back at the folder`);
  it.next();
  it.page.update({ ...s.state });
  assert.ok(it.find("[data-k=step-notes]"), `${id}: Next goes on, not back again`);
  await settle();
  it.next();
  assert.equal(it.calls.at(-1)[0], "connect");
  await settle();
  assert.ok(it.find("[data-k=step-connect]"), `${id}: the same answer leads back again`);
  it.act("goFirst");
  const [name, form] = it.calls.at(-1);
  assert.deepEqual([name, form.role, form.place, form.key], ["connect", "first", "folder", id === "empty-folder" ? KEY : null], "with the key that was typed");
  it.page.dispose();
}
{
  // Sync Simple: the first computer can say so at once, and the notes are counted again on that step.
  const s = STATES.find((x) => x.id === "simple-folder");
  const it = open(s.state, { memory: structuredClone(s.memory) });
  it.next();
  assert.deepEqual(it.calls.at(-1)[0], "count");
  assert.match(it.text(), /first computer you sync/);
  it.act("goFirst");
  const [name, form] = it.calls.at(-1);
  assert.deepEqual([name, form.role, form.place], ["connect", "first", "folder"]);
  it.page.dispose();
}
{
  // Another place is another question: the old answer goes.
  const s = STATES.find((x) => x.id === "empty-folder");
  const it = open(s.state, { memory: structuredClone(s.memory) });
  it.act("pickWay", "drive");
  assert.equal(it.calls.at(-1)[0], "dismissProblem");
  it.page.dispose();
}
{
  // From outside: one line until it is opened, and the token goes with the form.
  const it = open(STATES[0].state, { memory: { role: "first", place: "server", step: "connect" } });
  it.act("toggleOutside");
  assert.equal(it.find("#spage-accessId"), null, "no token fields before they are asked for");
  it.act("toggleAccess");
  it.type("accessId", "id");
  it.type("accessSecret", "secret");
  it.type("address", "https://notes.example.com");
  it.type("code", "K7QM-4XRD");
  it.next();
  assert.deepEqual(it.calls.at(-1)[1].access, { id: "id", secret: "secret" });
  it.page.dispose();
}
for (const [via, field, value] of [["code", "address", "https://notes.example.com"], ["link", "link", LINK]]) {
  // Something else answered: the token fields open by themselves and stay while the user types.
  const setup = STATES[0].state;
  const it = open(setup, { memory: { role: "other", place: "server", step: "connect", via, [field]: value } });
  assert.equal(it.find("#spage-accessId"), null);
  it.page.update({ ...setup, setup: { problem: { code: "no-server" } } });
  it.type("accessId", "a");
  it.page.update({ ...setup, setup: {} });
  assert.equal(doc.activeElement.id, "spage-accessId", `${via}: the field stays`);
  await settle();
  it.page.dispose();
}
for (const [id, name] of [["last-sync-disconnect", "disconnect"], ["last-sync-move", "changePlace"]]) {
  // The last sync failed: try again, go on anyway, or leave all as it is.
  const it = open(STATES.find((x) => x.id === id).state);
  it.act(name);
  assert.deepEqual(it.calls.at(-1), [name, { anyway: false }]);
  await settle();
  it.act(name, "anyway");
  assert.deepEqual(it.calls.at(-1), [name, { anyway: true }]);
  await settle();
  it.act("dismissProblem");
  assert.equal(it.calls.at(-1)[0], "dismissProblem");
  it.page.dispose();
}
{
  // Another key: the new setup asks for it, though this device has one.
  const s = STATES.find((x) => x.id === "unread-key");
  const it = open(s.state);
  it.act("connectAgain");
  await settle();
  it.page.update({ ...STATES[0].state, key: s.state.key, setup: { start: { role: "other", place: "folder", otherKey: true }, folder: { path: "Z:" }, canCancel: true } });
  assert.ok(it.find("#spage-key") && it.find("[data-act=cancelSetup]"), "asks for the other key, and can go back");
  it.page.dispose();
}
for (const s of STATES.filter((x) => ["synced", "auto-off", "simple-synced"].includes(x.id))) {
  // NO-509: a mouse lands on the drawn knob, not on the input under it.
  const it = open(s.state, { memory: { tab: "me" } });
  const ids = [...it.place.querySelectorAll("[role=switch]")].map((n) => n.id);
  assert.deepEqual(ids, ["spage-auto", "spage-notices"], `${s.id}: every switch`);
  for (const id of ids) {
    const was = it.find(`#${id}`).checked;
    it.find(`#${id} + span`).click();
    assert.deepEqual(it.calls.at(-1), ["setSetting", { [id.slice(6)]: !was }], `${s.id}: a click on the knob of ${id}`);
    await settle();
  }
  it.page.dispose();
}
{
  // The place moved: look again, both ways out, and the new setup starts clean.
  const s = STATES.find((x) => x.id === "moved-server");
  const it = open(s.state, { memory: { tab: "place" } });
  assert.deepEqual([...it.find("[data-problem=moved] .spage-acts").querySelectorAll("button")].map((b) => b.textContent), ["Connect to the new place", "Check again", "Keep the old place"]);
  it.act("retry");
  assert.equal(it.calls.at(-1)[0], "retry");
  await settle();
  it.act("keepOldPlace");
  assert.equal(it.calls.at(-1)[0], "keepOldPlace");
  await settle();
  it.act("connectNewPlace");
  assert.equal(it.calls.at(-1)[0], "connectNewPlace");
  await settle();
  it.page.update({ ...STATES[0].state, key: s.state.key, setup: { start: { role: "other", place: "server" }, canCancel: true } });
  assert.ok(it.find("#spage-link") && it.find("[data-act=cancelSetup]"), "asks for the link, and can go back");
  it.page.dispose();
}
{
  // The first device: an untrusted certificate needs the comparison.
  const setup = STATES[0].state;
  const it = open(setup);
  it.act("pickRole", "first");
  const pick = it.find("#spage-place-server");
  pick.click();
  it.next();
  it.type("address", "https://notible.local:7443");
  it.type("code", "k7qm4xrd");
  assert.equal(it.find("#spage-code").value, "K7QM-4XRD");
  assert.equal(doc.activeElement.id, "spage-code", "typing keeps the focus");
  it.next();
  await settle();
  it.page.update({ ...setup, setup: { server: { origin: "https://notible.local:7443", fingerprint: "AA:BB" } } });
  assert.ok(it.find("[data-k=step-check]"));
  assert.equal(it.find("button[type=submit]").disabled, true, "not before the fingerprints are compared");
  it.find("#spage-same").click();
  it.next();
  assert.ok(it.find("[data-k=step-notes]"));
  // Leaving Settings and coming back: the answers are still there.
  const memory = it.memory;
  it.page.dispose();
  const again = open({ ...setup, setup: { server: { origin: "https://notible.local:7443", fingerprint: "AA:BB" } } }, { memory });
  assert.ok(again.find("[data-k=step-notes]"));
  again.act("back");
  assert.equal(again.find("#spage-same").checked, false, "Back asks for the comparison again");
  again.page.dispose();
}
// Nothing is "waiting to be sent" before the first connection: everything is.
{
  const { state, memory } = STATES.find((x) => x.id === "simple-empty-folder");
  assert.doesNotMatch(open({ ...state, pending: true }, { memory: structuredClone(memory) }).text(), /waiting to be sent/);
}

// ------------------------------------------------------------------- connected
{
  const synced = STATES.find((s) => s.id === "synced").state;
  const it = open(synced);
  it.type("device-name", "Work lap");
  const input = doc.activeElement;
  it.page.update({ ...synced, problem: { code: "offline" }, pending: 1 });
  assert.equal(doc.activeElement, input, "a new problem above doesn't steal the focus");
  assert.equal(input.value, "Work lap", "or the text");
  input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.deepEqual(it.calls.at(-1), ["setSetting", { name: "Work lap" }]);
  await settle();
  it.find("#spage-auto").click();
  assert.deepEqual(it.calls.at(-1), ["setSetting", { auto: false }]);
  // Disconnect only from its dialog, and Cancel has the focus.
  it.act("openDisconnect");
  assert.equal(doc.activeElement.id, "spage-cancel");
  assert.ok(!it.calls.some(([name]) => name === "disconnect"));
  it.act("disconnect");
  assert.equal(it.calls.at(-1)[0], "disconnect");
  assert.equal(it.find("[role=dialog]"), null);
  it.page.dispose();
}
{
  // One press, one call; a failure nobody described still gets a message.
  let fail;
  const it = open(STATES.find((s) => s.id === "synced").state, { on: { syncNow: () => new Promise((_, reject) => { fail = reject; }) } });
  it.act("syncNow");
  it.act("syncNow");
  assert.equal(it.calls.length, 1);
  fail(new Error("HTTP 500"));
  await settle();
  assert.match(it.find("[data-problem=unknown]").textContent, /HTTP 500/);
  it.page.dispose();
}
{
  // Names come from other devices: they are text, never markup.
  const it = open({ ...STATES.find((s) => s.id === "synced").state, devices: [{ id: "x", name: "<img src=x onerror=1>" }], waiting: [{ name: "**<b>x</b>**", reason: "constructor" }] });
  assert.equal(it.find("img"), null);
  assert.ok(it.text().includes("<img src=x onerror=1>"));
  it.page.dispose();
}
{
  // A last sync that fails while a new place is being connected keeps the form.
  const { state, memory } = STATES.find((s) => s.id === "moving-last-sync");
  const it = open(state, { memory: structuredClone(memory) });
  it.act("connectAnyway");
  assert.deepEqual(it.calls.at(-1)[0], "connect");
  assert.equal(it.calls.at(-1)[1].anyway, true);
  assert.equal(it.calls.at(-1)[1].place, "folder");
  it.page.dispose();
}
{
  // The browser was closed: the user needn't wait three minutes for the button.
  const it = open(STATES.find((s) => s.id === "google-signed-out").state, { on: { signIn: () => new Promise(() => {}) } });
  it.act("signIn");
  assert.match(it.text(), /Finish signing in in your browser/);
  it.act("stopSignIn");
  assert.equal(it.calls.at(-1)[0], "stopSignIn");
  it.page.dispose();
}
// A text that says which button to press uses the button's own name, in Polish too.
const buttonNames = [...source.matchAll(/\[t\("([^"]+)"\), (?:"|act|during)/g)].map((m) => m[1]);
for (const [en, text] of Object.entries(pl)) for (const [, name] of en.matchAll(/“([^”{]+)”/g))
  if (buttonNames.includes(name)) assert.ok(text.includes(`„${pl[name]}”`), `“${pl[name]}” is called something else in: ${text}`);
assert.ok(buttonNames.includes("I renewed the certificate"));
// Every button is a page command or an action the caller has to supply.
const commands = source.slice(source.indexOf("const commands = {"), source.indexOf("/** A new setup starts"));
for (const act of pluginActs) assert.ok(ACTIONS.includes(act) || new RegExp(`^ {6}${act}\\b`, "m").test(commands), `nobody handles ${act}`);
const readme = readFileSync(new URL("./sync-page.md", import.meta.url), "utf8");
for (const act of ACTIONS) assert.ok(readme.includes(`\`${act}`), `sync-page.md doesn't describe ${act}`);
for (const code of seen) assert.ok(readme.includes(`\`${code.replace("wait:", "")}\``), `sync-page.md doesn't describe ${code}`);

// ------------------------------------------------------------- the inline copy
const inlined = withPage("top();\n// <sync-page>\nold\n// </sync-page>\nend();\n");
assert.equal(inlined, `top();\n// <sync-page>\n${pageBlock()}// </sync-page>\nend();\n`);
assert.throws(() => withPage("nothing"), /markers/);
const { readFileSync: read } = await import("node:fs");
const { inlinedPage } = await import("../../scripts/sync-page-inline.mjs");
for (const plugin of ["notible-sync", "notible-sync-simple"]) for (const name of ["sync-page", "sync-panel"])
  assert.ok(inlinedPage(read(new URL(`../${plugin}/main.js`, import.meta.url), "utf8").replace(/\r\n/g, "\n"), name) === pageBlock(name), `${plugin}: ${name} is out of date, run node scripts/sync-page-inline.mjs`);
const merged = mergedStrings({ Kept: "Zostaje", Gone: "Znika" }, `t("Kept")\n${inlined}`);
assert.equal(merged.Kept, "Zostaje");
assert.equal(merged.Gone, undefined);
assert.equal(merged["Sync now"], pl["Sync now"]);

const { checkPanel } = await import("./sync-panel.check.mjs");
await checkPanel(await import("../notible-sync/main.js"), false);
await checkPanel(await import("../notible-sync-simple/main.js"), true);

console.log(`sync page: ${STATES.length} states in 2 languages, ${keys.length} texts, steps, focus and warnings OK`);
process.exit(0);
