import assert from "node:assert/strict";

export async function checkPairing(open, recover, reconnect, plugin) {
  const values = new Map([
    ["key", "candidate"], ["syncServer", { id: "original" }],
    ["keyChange", { id: "interrupted", previous: "previous" }],
    ["pendingVaultKey:test", "pending"], ["auto", false],
  ]);
  const legacy = {
    get: key => values.get(key),
    set: (key, value) => values.set(key, value),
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
  // NO-509: a last sync with no connection reads as a Drive that signed out.
  // Only a real start over forgets it, and nothing else with it.
  for (const [k, v] of [["lastSync", 5], ["peers", { p: 1 }], ["bases:p", { n: "h" }], ["gone:n", ["h"]]]) values.set(k, v);
  assert.equal((await recover(context, true)).get("key"), "next");
  assert.equal(values.get("lastSync"), 5, "the connection was readable after all");
  api.read = async () => { throw Error("unreadable"); };
  context.ui.confirm = async () => { api.read = read; return true; };
  assert.equal((await recover(context, true)).get("key"), "next");
  api.read = async () => { throw Error("unreadable"); };
  context.ui.confirm = async () => confirmed;
  api.clear = async () => { disk = "{}"; api.read = read; };
  assert.equal(values.get("lastSync"), 5);
  assert.equal((await recover(context, true)).get("key"), undefined);
  assert.equal(disk, "{}");
  assert.deepEqual([...values.keys()], ["auto", "peers", "bases:p", "gone:n"], "only the last sync is forgotten");
  for (const k of ["peers", "bases:p", "gone:n"]) values.delete(k);
  values.set("key", "stale");
  values.set("syncServer", { id: "original" });
  const clean = await open(legacy, api);
  assert.equal(clean.get("key"), undefined);
  assert.equal(clean.get("syncServer"), undefined);
  assert.deepEqual([...values], [["auto", false]]);

  api.replace = async record => { disk = record; };
  disk = JSON.stringify({ restoredBeforeSetup: true, copied: true });
  assert.equal((await open(legacy, api)).workspaceChanged, true);
  assert.equal((await open(legacy, api)).workspaceChanged, true);
  disk = JSON.stringify({ restoredBeforeSetup: true });
  values.set("key", "recoverable");
  values.set("syncServer", { id: "legacy" });
  const changed = { workspaceChanged: true, key: "recoverable" };
  assert.deepEqual(await open(legacy, api), changed);
  assert.deepEqual(await open(legacy, api), changed);
  assert.ok(!values.has("key"));
  disk = JSON.stringify(changed);
  const old = ["peers", "bases:old", "tableBases:old", "serverCursor:old", "folderId"];
  for (const k of old) values.set(k, "stale");
  values.set("auto", true);
  let settings;
  const paused = { ...plugin, startSync() { assert.fail("restored workspace started sync"); } };
  await paused.onload({ ...context, settings: { register: options => { settings = options; } } });
  assert.equal(settings.id, "sync");
  assert.equal(paused._sync == null, true);
  confirmed = false;
  assert.equal(await reconnect(context, changed), null);
  assert.deepEqual(JSON.parse(disk), changed);
  confirmed = true;
  api.replace = async record => { disk = record; };
  const fresh = await reconnect(context, changed);
  for (const k of old) assert.equal(fresh.get(k), undefined);
  assert.equal(fresh.get("syncServer"), undefined);
  assert.equal(fresh.get("refreshToken"), undefined);
  assert.equal(fresh.get("key"), plugin.manifest.id === "notible.sync" ? changed.key : undefined);
  fresh.set("peers", "new");
  assert.equal((await open(legacy, api)).get("peers"), "new");
}

export async function checkDriveRefresh(Sync, plugin) {
  for (const reason of ["offline", "timeout", "Google token refresh failed: HTTP 503",
    "Google refused the request: invalid_grant", "Google refresh refused: invalid_grant", "Google refresh refused: invalid_client"]) {
    const storage = new Map([["refreshToken", "fixture"], ["key", "private"]]);
    let attempts = 0;
    const google = { accessToken: async () => {
      if (++attempts === 1) throw Error(reason);
      return { accessToken: "renewed" };
    } };
    const sync = new Sync({ storage, data: { sync: {} }, oauth: { google } });
    const refused = reason.startsWith("Google refresh refused: ");
    await assert.rejects(sync.remote.token(), refused ? /signed out/ : /still signed in/);
    assert.equal(sync.remote.signedIn(), !refused);
    assert.equal(storage.get("key"), "private");
    if (!refused) assert.equal(await sync.remote.token(), "renewed");
  }

  // Run the real automatic retry callback with a fake clock and provider.
  const instance = { ...plugin };
  const storage = new Map([["refreshToken", "fixture"], ["key", "fixture"]]);
  const register = () => ({ dispose() {} });
  const google = { accessToken: async () => ({ accessToken: "recovered" }) };
  const saved = globalThis.setTimeout;
  let retry, result;
  try {
    globalThis.setTimeout = (fn, delay) => { if (delay === 45000) retry = fn; };
    await instance.onload({ storage, data: { sync: {} }, oauth: { google },
      events: { on: register }, commands: { register }, settings: { register } });
    const sync = instance._sync;
    sync.run = async () => { result = await sync.remote.token(); };
    sync.retryDrive(sync.remote);
    assert.ok(retry);
    retry();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(result, "recovered");
  } finally {
    globalThis.setTimeout = saved;
    instance.onunload();
  }
}
