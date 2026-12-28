// SYNC-PANEL (NO-460): the wiring, without a window. What can't be tried
// without a real Google account is played here by a stand-in.
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

export async function checkPanel(plugin, simple) {
  const { Sync, mountPanel, problemOf, notTaken, encodeKey } = plugin;
  const { window } = new JSDOM("<body></body>");
  const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setTimeout(resolve, 1)); };
  const KEY = encodeKey(new Uint8Array(32).fill(3));
  const make = (saved = {}) => {
    const store = new Map(Object.entries({ auto: false, ...saved }));
    const google = { next: null, revoked: [], signIn: () => new Promise((resolve, reject) => { google.next = { resolve, reject }; }), accessToken: async () => { throw new Error("offline"); }, revoke: async (token) => { google.revoked.push(token); } };
    const context = {
      storage: store, oauth: { google }, i18n: { locale: "en", t: (k, v = {}) => k.replace(/\{(\w+)\}/g, (_, n) => v[n]) },
      ui: { notice() {}, modal: ({ mount }) => { const at = window.document.body.appendChild(window.document.createElement("div")); mount?.(at); return { close() { at.remove(); } }; } },
      data: { types: { list: async () => [{ name: "note" }] }, sync: { folder: { pick: async () => null, forget: async () => {} }, export: async () => ({ deviceId: "me", objects: [], relations: [], tombstones: [], relationTombstones: [], pluginData: [] }), apply: async () => ({ applied: 0, skipped: [] }), media: { missing: async () => [] } } },
    };
    const sync = new Sync(context);
    const at = window.document.body.appendChild(window.document.createElement("div"));
    const panel = mountPanel(sync, at);
    const act = async (name, arg) => { at.querySelector(`[data-act="${name}"]${arg ? `[data-arg="${arg}"]` : ""}`).click(); await settle(); };
    const problem = () => at.querySelector("[data-problem]")?.dataset.problem;
    return { store, google, sync, at, panel, act, problem };
  };
  /** From nothing to the step where Google asks. */
  const toGoogle = async (d) => {
    if (!simple) await d.act("pickRole", "first");
    d.at.querySelector("#spage-place-drive").click();
    await settle();
    d.at.querySelector("button[type=submit]").click();
    await settle();
  };

  {
    // A sign-in in the setup is only a draft: cancelling or failing changes nothing here.
    const d = make();
    await settle();
    await toGoogle(d);
    await d.act("signIn");
    assert.ok(d.at.querySelector("[data-act=stopSignIn]"), "a way out while the browser is open");
    await d.act("stopSignIn");
    assert.ok(!d.at.querySelector("[data-act=stopSignIn]"));
    d.google.next.resolve({ refreshToken: "late", accessToken: "a", expiresIn: 60 });
    await settle();
    assert.equal(d.store.get("refreshToken"), undefined, "nothing is saved before Connect");
    assert.match(d.at.textContent, /You are signed in|Use another account|Signed in/, "finishing in the browser later still counts");
    d.panel.dispose();
  }
  {
    const d = make();
    await settle();
    await toGoogle(d);
    await d.act("signIn");
    d.google.next.reject(new Error("Sign-in was declined."));
    await settle();
    assert.equal(d.problem(), "google-not-signed-in");
    d.panel.dispose();
  }
  {
    // Google refused the saved sign-in: say so, keep the notes and the key, offer one button.
    const d = make({ key: KEY, lastSync: 5, deviceName: "Desktop" });
    await settle();
    assert.equal(d.problem(), "google-signed-out");
    if (!simple) assert.ok(d.store.get("key") === KEY);
    await d.act("signIn");
    d.google.next.resolve({ refreshToken: "new", accessToken: "a", expiresIn: 60 });
    await settle();
    assert.equal(d.store.get("refreshToken"), "new");
    assert.equal(d.store.get("key"), KEY, "signing in again keeps the key");
    assert.notEqual(d.problem(), "google-signed-out");
    d.panel.dispose();
  }
  {
    // Leaving Settings and coming back: the same step.
    const d = make();
    await settle();
    await toGoogle(d);
    const step = d.at.querySelector("[data-k^=step-]").dataset.k;
    d.panel.dispose();
    const back = window.document.body.appendChild(window.document.createElement("div"));
    const again = mountPanel(d.sync, back);
    await settle();
    assert.equal(back.querySelector("[data-k^=step-]").dataset.k, step);
    again.dispose();
  }
  {
    // A device that moved is called by its name.
    const d = make({ key: KEY, refreshToken: "r", lastSync: 5, peers: { "peer-1.mark": { name: "Laptop", writtenAt: 5 } } });
    d.sync.placeProblem = { code: "moved", place: "folder", device: "peer-1", time: 5 };
    d.sync.setStatus("error", "");
    await settle();
    assert.match(d.at.querySelector("[data-problem=moved]").textContent, /“Laptop” now syncs somewhere else/);
    d.panel.dispose();
  }
  const d = make();
  const code = (message, path = "Z:\\Notible") => problemOf(d.sync, new Error(message), { path }).code;
  for (const [message, expected] of [
    ["The network path was not found. (os error 53)", "folder-missing"], ["(os error 2)", "folder-missing"], ["(os error 5)", "folder-denied"],
    ["The file is being used (os error 32)", "folder-busy"], ["(os error 112)", "full"], ["Drive returned 429", "too-many"], ["Drive returned 503", "offline"],
    ["Sign-in timed out", "google-not-signed-in"], ["something nobody knows", "unknown"],
  ]) assert.equal(code(message), expected, message);
  assert.equal(problemOf(d.sync, new Error("something nobody knows")).detail, "something nobody knows", "the message itself is kept for a report");
  d.panel.dispose();
  // What a snapshot has that this device can't take, and why.
  const row = (id, type, at = 5) => ({ id, type, title: id, created_at: 1, updated_at: at });
  const items = notTaken({ objects: [row("a", "note"), row("Costs", "table"), row("Later", "note", Date.now() + 9e9)] }, 3, new Set(["note"]), "Laptop");
  assert.deepEqual(items.map((item) => [item.name, item.reason, item.pluginId]), [["Costs", "plugin", "notible.tables"], ["Later", "clock", undefined], ["Laptop", "rejected", undefined]]);
  // NO-475: refused for their time. Deletions and links only when they would change something here.
  const day = 24 * 60 * 60 * 1000, at = Date.now() + 3 * day;
  const here = { objects: [row("n", "note"), row("m", "note")], relations: [{ from_id: "n", to_id: "m", kind: "in" }] };
  const late = (snapshot, own = here) => notTaken({ objects: [], ...snapshot }, 0, new Set(["note"]), "Laptop", own).map((item) => [item.name, item.reason, item.device, item.until]);
  const link = (kind, more) => ({ from_id: "n", to_id: "m", kind, ...more });
  assert.deepEqual(late({ tombstones: [{ object_id: "n", deleted_at: at }] }), [["n", "clock", "Laptop", at - day]]);
  assert.deepEqual(late({ relations: [link("links_to", { created_at: at })], relationTombstones: [link("in", { deleted_at: at + 5 })] }), [["", "clock", "Laptop", at + 5 - day]]);
  assert.deepEqual(late({ tombstones: [{ object_id: "unknown", deleted_at: at }], relations: [link("in", { created_at: at })], relationTombstones: [link("links_to", { deleted_at: at })] }), [], "nothing would change here");
  assert.deepEqual(late({ tombstones: [{ object_id: "n", deleted_at: Date.now() + day / 2 }, null], relations: "x" }), [], "half a day is ordinary");
  console.log(`sync panel checks passed (${simple ? "Simple" : "full"})`);
}
