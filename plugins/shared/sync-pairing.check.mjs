import assert from "node:assert/strict";

export async function checkPairing(open, recover) {
  const values = new Map([
    ["key", "candidate"], ["syncServer", { id: "original" }],
    ["keyChange", { id: "interrupted", previous: "previous" }],
    ["pendingVaultKey:test", "pending"], ["auto", false],
  ]);
  const legacy = {
    get: key => values.get(key),
    delete: key => values.delete(key),
    keys: () => [...values.keys()],
  };
  let disk = null;
  const api = {
    read: async () => disk,
    replace: async value => { disk = value; },
    clear: async () => { disk = "{}"; },
  };
  // Failure before commit, then death after commit but before verification.
  await assert.rejects(open(legacy, { ...api, replace: async () => { throw Error(); } }));
  assert.equal(values.size, 5);
  await assert.rejects(open(legacy, { ...api, read: async () => disk ? "{}" : null }));
  assert.equal(values.size, 5);
  const storage = await open(legacy, api);
  assert.equal(storage.get("key"), "previous");
  assert.equal(storage.get("pendingVaultKey:test"), "pending");
  assert.deepEqual([...values], [["auto", false]]);
  await Promise.all([storage.commit({ key: "next" }), storage.commit({ deviceName: "desk" })]);
  assert.equal(JSON.parse(disk).key, "next");
  assert.equal(JSON.parse(disk).deviceName, "desk");
  api.replace = async () => { throw Error("unsafe detail"); };
  await assert.rejects(storage.commit({ key: "fake-key-123" }), e =>
    e.recoveryKey === "fake-key-123" && !e.message.includes("unsafe detail") && !e.message.includes("fake-key-123"));
  assert.equal(storage.get("key"), "next");
  let confirmed = false;
  const context = { storage: legacy, data: { sync: { pairing: api } }, ui: { confirm: async () => confirmed } };
  const read = api.read;
  api.read = async () => { throw Error("locked"); };
  await assert.rejects(recover(context, false));
  assert.equal(await recover(context, true), null);
  api.read = read;
  assert.equal((await recover(context, false)).get("key"), "next");
  confirmed = true;
  assert.equal((await recover(context, true)).get("key"), undefined);
  assert.equal(disk, "{}");
  values.set("key", "stale");
  values.set("syncServer", { id: "original" });
  const clean = await open(legacy, api);
  assert.equal(clean.get("key"), undefined);
  assert.equal(clean.get("syncServer"), undefined);
  assert.deepEqual([...values], [["auto", false]]);
}
