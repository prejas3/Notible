// NO-486: one more sync before Disconnect or a change of place, and the
// server keeps this device's encrypted file.
import assert from "node:assert/strict";

export async function checkLast(plugin, simple) {
  const { Sync, encodeKey, unseal, finalSync, lastSyncLimit } = plugin;
  const key = new Uint8Array(32).fill(3);
  const note = (id, at) => ({ id, type: "note", title: id, content: id, props: "{}", parent_id: null, archived_at: null, trashed_at: null, created_at: 1, updated_at: at });
  const make = () => {
    const rows = [note("old", 5)];
    const files = new Map(simple ? [["workspace-key.txt", new TextEncoder().encode(encodeKey(key))]] : []);
    const local = { v: 1, deviceId: "desk", objects: rows, relations: [], tombstones: [], relationTombstones: [], pluginData: [] };
    const sync = new Sync({
      storage: new Map([["key", encodeKey(key)]]),
      i18n: { t: (k) => k }, ui: { notice() {} },
      data: { types: { list: async () => [{ name: "note" }] }, sync: { export: async () => structuredClone(local), apply: async () => ({ applied: 0, skipped: [] }), media: { missing: async () => [] } } },
    });
    const remote = {
      kind: "folder", signedIn: () => true, folderId: async () => "", mediaFolderId: async () => "media.", down: null,
      list: async (prefix = "") => { if (remote.down) await remote.down(); return [...files.keys()].filter((name) => prefix ? name.startsWith(prefix) : !name.startsWith("media.")).map((name) => ({ id: name, name, modifiedTime: String(files.get(name).length) + files.get(name)[3] })); },
      download: async (id) => files.get(id),
      upload: async (name, bytes) => { files.set(name, bytes); },
    };
    sync.remote = remote;
    const sent = async () => (await unseal(key, files.get("device-desk.json"))).objects.map((row) => row.id);
    return { sync, rows, local, files, remote, sent };
  };

  for (const action of ["disconnect", "move"]) {
    // The last edit goes out first, also when a sync was already running.
    const d = make();
    await d.sync.run();
    d.rows.push(note("last edit", Date.now()));
    assert.equal(await finalSync(d.sync, action), null);
    assert((await d.sent()).includes("last edit"));
    const running = d.sync.run();
    d.rows.push(note("during", Date.now()));
    assert.equal(await finalSync(d.sync, action), null);
    await running;
    assert((await d.sent()).includes("during"));

    // Offline with nothing new: just go on. With something new: say what.
    d.remote.down = async () => { throw new Error("offline"); };
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await finalSync(d.sync, action), null);
    d.rows.push(note("unsent", Date.now() + 5));
    const problem = await finalSync(d.sync, action);
    assert.equal(problem.code, "last-sync");
    assert.equal(problem.action, action);
    assert.deepEqual(problem.items, [{ id: "unsent", name: "unsent" }]);
    assert.match(problem.detail, /offline/);
    assert.equal(d.sync.context.storage.get("key"), encodeKey(key), "nothing changed");
    // A deletion has no name: known to wait, not listed as "all there is".
    d.rows.pop();
    d.local.tombstones.push({ object_id: "gone", deleted_at: Date.now() + 5 });
    assert.equal((await finalSync(d.sync, action)).items, undefined);

    // Too slow: an answer in bounded time.
    let free;
    d.remote.down = () => new Promise((resolve) => { free = resolve; });
    const limit = lastSyncLimit.ms;
    lastSyncLimit.ms = 30;
    const begun = Date.now();
    assert.equal((await finalSync(d.sync, action)).code, "last-sync");
    assert(Date.now() - begun < 2000);
    lastSyncLimit.ms = limit;
    d.remote.down = null;
    free();
    await d.sync.running;

    // A blocked Sync sends nothing.
    const blocked = make();
    await blocked.sync.run();
    const before = blocked.files.get("device-desk.json");
    blocked.rows.push(note("paused", Date.now() + 5));
    blocked.sync.context.storage.pairingFailed = true;
    assert.equal((await finalSync(blocked.sync, action)).code, "last-sync");
    assert.equal(blocked.files.get("device-desk.json"), before);

    // Set up but not synced here yet: send once, and don't hold the user up if that fails.
    const fresh = make();
    assert.equal(await finalSync(fresh.sync, action), null);
    assert(fresh.files.has("device-desk.json"));
    const dead = make();
    dead.remote.down = async () => { throw new Error("offline"); };
    assert.equal(await finalSync(dead.sync, action), null);
  }

  // Another device's file that can't be read matters for a move, not for Disconnect.
  const d = make();
  await d.sync.run();
  d.files.set("device-lap.json", new Uint8Array(60));
  assert.equal(await finalSync(d.sync, "disconnect"), null);
  assert.equal((await finalSync(d.sync, "move")).sent, true);

  if (!simple) {
    // Leaving asks the server for one thing only: to remove the device.
    const asked = [];
    const server = { request: async (...args) => { asked.push(args); return { status: 200 }; }, device: async (_, what) => { asked.push(what); return { status: 200, data: { ok: true } }; }, forget: async () => {} };
    assert.equal(await plugin.leaveServer({ context: { data: { sync: { server } }, storage: new Map(), ui: { notice() {} } } }, { id: "s", device: "desk" }), true);
    assert.deepEqual(asked, ["leave"]);
  }
}
