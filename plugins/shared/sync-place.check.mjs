// Both plugins must understand the same destination protocol. Real encrypted
// payloads, with a remote that can deliver notices in any order.
import assert from "node:assert/strict";

export async function checkPlaces(plugin, simple) {
  const { Sync, encodeKey, unseal, seal, folderProblem, emptyPlace, publishMove, readMoves } = plugin;
  const key = crypto.getRandomValues(new Uint8Array(32));
  const local = { v: 1, deviceId: "laptop", objects: [], relations: [], tombstones: [], relationTombstones: [] };
  const make = () => new Sync({
    storage: new Map([["key", encodeKey(key)]]),
    data: { types: { list: async () => [] }, sync: { export: async () => local } },
  });
  const blobs = new Map();
  const remote = {
    kind: "folder", mediaFolderId: async () => "media.", signedIn: () => true,
    list: async prefix => [...blobs.keys()].filter(name => prefix ? name.endsWith(".bin") : name.endsWith(".json")).map(name => ({ name, id: name })),
    download: async id => blobs.get(id),
    upload: async (name, bytes) => { blobs.set(name, bytes); },
  };
  const sync = make();
  sync.remote = remote;
  // Both devices left F. The first back must still respect the other's
  // warning, but cannot leave its own warning blocking the second return.
  const returning = (deviceId, installation) => {
    const device = make();
    device.context.data.sync.apply = async () => ({ appliedObjects: 0, skipped: [] });
    device.context.data.sync.export = async () => ({ ...local, deviceId, installation });
    device.remote = remote;
    return device;
  };
  const leave = async (id, installation, place) => {
    const device = returning(id, installation);
    device.target = { id: "f", path: "F" };
    device.context.data.sync.folder = {
      write: async (_, name, data) => blobs.set(name.slice("media.".length), new Uint8Array(Buffer.from(data, "base64"))),
    };
    await plugin.prepareNotice(device, place === "server" ? { kind: "server" } : { path: "G" })();
    return device.context.storage;
  };
  for (const place of simple ? ["folder"] : ["folder", "server"]) {
    for (const [first, second] of [["a", "b"], ["b", "a"]]) {
      blobs.clear();
      for (const id of [first, second]) await leave(id, id, place);
      const a = returning(first, first);
      const b = returning(second, second);
      if (simple) await a.run();
      else await assert.rejects(a.run(), /Another device now syncs in another place/);
      assert.equal(a.placeProblem.device, second);
      assert.equal(blobs.has(`device-${first}-${first}.json`), simple);
      const moves = await readMoves(remote, key);
      assert.equal(moves.get(first).place, null, `${place}: ${first} returned`);
      assert.equal(moves.get(second).place, place);
      await b.run();
      await a.run();
      assert(!a.placeProblem && !b.placeProblem);
    }
  }
  if (!simple) {
    blobs.clear();
    const saved = await leave("before", "same-profile", "server");
    // A disk cloned before the move shares the installation mark but
    // reconnects with a different device ID and never published this notice.
    const clone = returning("clone", "same-profile");
    await assert.rejects(clone.run(), /Another device now syncs in another place/);
    const restored = returning("after", "same-profile");
    restored.context.storage = new Map(saved);
    const peer = returning("peer", "other-profile");
    await assert.rejects(peer.run(), /Another device now syncs in another place/);
    await restored.run();
    await peer.run();
    assert.equal((await readMoves(remote, key)).get("before").place, null);
    // Remembering an earlier move by that ID must not authorize a later one.
    const later = (await readMoves(remote, key)).get("before").time + 1;
    await publishMove(remote, key, "before", "folder", later);
    await assert.rejects(restored.run(), /Another device now syncs in another place/);
    assert.equal((await readMoves(remote, key)).get("before").place, "folder");
    blobs.clear();
    await publishMove(remote, key, "after", "folder");
    await publishMove(remote, key, "peer", "server");
    restored.remote = { ...remote, upload: async () => { throw new Error("offline"); } };
    await assert.rejects(restored.run(), /offline/);
    assert.equal((await readMoves(remote, key)).get("after").place, "folder");
    assert.equal(restored.placeProblem.device, "peer");
    await assert.rejects(peer.run(), /Another device now syncs in another place/);
    restored.remote = remote;
    await restored.run();
  }
  blobs.clear();
  const put = async (device, place, time) => blobs.set(crypto.randomUUID() + ".move.bin", await seal(key, { device, place, time }));
  await put("desk", "server", 10);
  await sync.run().catch(() => {});
  assert.equal(sync.placeProblem?.code, "moved");
  assert.equal(blobs.has("device-laptop.json"), simple);
  await sync.keepOldPlace();
  await sync.run();
  assert(blobs.has("device-laptop.json"));
  await put("other", "drive", 11);
  await put("desk", null, 20);
  await put("desk", "folder", 15);
  await sync.run().catch(() => {});
  assert.equal(sync.placeProblem.device, "other");
  assert.equal(sync.moves.has("desk"), false);
  await put("other", null, 12);
  await sync.run();
  assert(!sync.placeProblem);
  const old = blobs.get("device-laptop.json");
  const count = blobs.size;
  await publishMove(remote, key, local.deviceId, "folder");
  assert.equal(blobs.size, count + 1);
  assert.equal(blobs.get("device-laptop.json"), old);
  const last = [...blobs.values()].at(-1);
  const data = await unseal(key, last);
  assert.deepEqual(Object.keys(data).sort(), ["device", "place", "time"]);
  await assert.rejects(unseal(crypto.getRandomValues(new Uint8Array(32)), last));
  await sync.run();
  assert.equal((await readMoves(remote, key)).get(local.deviceId)?.place, null);
  const before = blobs.size;
  blobs.set(crypto.randomUUID() + ".move.bin", new Uint8Array([0]));
  await sync.run();
  assert.equal(blobs.size, before + 1);
  assert(!sync.placeProblem);
  for (const [message, limit] of [["the shared folder is full (1 GB)", "size"], ["more than 20000 files in the shared folder", "files"], ["file too large for the shared folder (max 64 MB)", "file"]]) {
    assert.deepEqual(folderProblem(message), { code: "folder-limit", limit });
  }
  assert.equal(folderProblem("disk full"), null);
  assert.equal(folderProblem("Access denied (os error 5)", "share", true).access, "read");
  assert.equal(emptyPlace([], "laptop", "other", { path: "share" }).code, "empty");
  assert(!emptyPlace([], "laptop", "first", {}));
  assert(!emptyPlace([{ name: "device-peer.json" }], "laptop", "other", {}));
  assert(emptyPlace([{ name: "device-laptop.json" }], "laptop", "other", {}));
  // A move out of a server uses the same sealed media namespace.
  const calls = [];
  if (!simple) {
    const server = new plugin.ServerRemote({ request: async (...args) => {
      calls.push(args);
      return { status: 200, data: btoa(JSON.stringify({ revision: "r1" })) };
    } }, { id: "local", device: "one" });
    await publishMove(server, key, local.deviceId, "drive");
    assert.match(JSON.stringify(calls), /blobs\/media\/[\da-f-]+\.move/);
  }
  const moving = make();
  const warnings = [];
  moving.context.ui = { notice: message => warnings.push(message) };
  moving.context.data.sync.folder = { write: async () => { throw new Error("offline"); } };
  moving.target = { id: "a", path: "old" };
  moving.remote = remote;
  assert.equal(plugin.prepareNotice(moving, null, true), undefined);
  assert.equal(plugin.prepareNotice(moving, { path: "old" }), undefined);
  await plugin.prepareNotice(moving, { path: "elsewhere" })();
  assert(moving.moveFailed && warnings.length === 1);
  if (process.env.SYNC_RELEASED_CHECK) {
    const { execFileSync } = await import("node:child_process");
    const dir = simple ? "notible-sync-simple" : "notible-sync";
    const original = execFileSync("git", ["show", "dbd4833:plugins/" + dir + "/main.js"]);
    const released = await import("data:text/javascript;base64," + original.toString("base64"));
    const oldSync = new released.Sync(make().context);
    const files = new Map();
    oldSync.remote = new released.SharedFolder({
      list: async () => [...files.keys()].map(name => ({ name })),
      write: async (name, value) => files.set(name, value),
      read: async name => files.get(name),
    });
    await publishMove(oldSync.remote, key, "desktop", "folder");
    await oldSync.run();
    assert.equal(oldSync.status.state, "ok");
    assert(files.has("device-laptop.json"));
  }
}
