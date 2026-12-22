// NO-383: the app's server transport (plugins/notible-sync ServerRemote)
// against this server. `core` stands in for Core's sync_request: the same
// route filter, the bearer token it would hold, base64 both ways.
import nodeTest from "node:test";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture.ts";
// The plugin lives in the Notible desktop repository. In the standalone
// server repository it is absent, and these tests are skipped.
const pluginUrl = new URL("../../../plugins/notible-sync/main.js", import.meta.url);
const plugin: any = existsSync(pluginUrl) ? await import(pluginUrl.href) : null;
const test = plugin ? nodeTest : nodeTest.skip;
const { ServerRemote, pairChecked, parsePairLink, serverOrigin, serverProblem } = plugin ?? {};

test("editing a link after probing checks the current pin before sending anything", async () => {
  const origin = "https://nas.local:7443";
  const fingerprint = Array(32).fill("AA").join(":");
  const state = {
    origin, probe: { origin, fingerprint },
    code: `notible://pair?u=${origin}&fp=sha256:${fingerprint.replace("AA", "BB")}&c=abcd2345#k=OLDKEY`,
  };
  const sent: string[] = [];
  const api = { async pair(_origin: string, _pin: string, code: string) { sent.push(code); } };
  await assert.rejects(pairChecked(api, state, "desktop"), { code: "certificate-changed" });
  assert.deepEqual(sent, []);
  state.code = state.code.replace("BB", "AA");
  assert.equal((await pairChecked(api, state, "desktop")).key, "OLDKEY");
  state.code = "wxyz-6789";
  assert.equal((await pairChecked(api, state, "desktop")).key, undefined);
  assert.deepEqual(sent, ["ABCD-2345", "WXYZ-6789"]);
});

function route(method: string, path: string) {
  const endpoint = path.split("?")[0];
  if ((method === "GET" && (endpoint === "blobs" || endpoint === "changes")) || (method === "POST" && endpoint === "leases")) return true;
  if (!endpoint.startsWith("blobs/") || !["GET", "PUT", "DELETE"].includes(method)) return false;
  return endpoint
    .slice(6)
    .split("/")
    .every((part) => part && part !== "." && !part.includes("..") && /^[A-Za-z0-9._-]+$/.test(part));
}

function core(base: string, tokens: Record<string, string>, vault = "v") {
  return {
    async request(id: string, method: string, path: string, data?: string, revision?: string) {
      if (!route(method, path)) throw new Error("Invalid sync route");
      const headers: Record<string, string> = { Authorization: "Bearer " + tokens[id] };
      if (revision) headers[revision === "*" ? "If-None-Match" : "If-Match"] = revision;
      const response = await fetch(base + "/v1/vaults/" + vault + "/" + path, {
        method,
        headers,
        body: data === undefined ? undefined : Buffer.from(data, "base64"),
      });
      return {
        status: response.status,
        revision: response.headers.get("etag"),
        data: Buffer.from(await response.arrayBuffer()).toString("base64"),
      };
    },
  };
}

test("the app's server transport: snapshots, media, ownership, conflicts, feed and failures", async (t) => {
  const server = await fixture();
  t.after(() => server.cleanup());
  const base = "http://127.0.0.1:" + server.port;
  const api = core(base, { a: "A", b: "B", gone: "nobody" });
  const a = new ServerRemote(api, { id: "a", device: "A" });
  const b = new ServerRemote(api, { id: "b", device: "B" });
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 256);

  // This device's snapshot goes up under its server id and comes back intact.
  assert.equal(a.ownName(), "device-A.json");
  const id = await a.upload(a.ownName(), bytes, undefined, await a.folderId());
  assert.equal(id, "device-A.json");
  const listed = await b.list();
  assert.deepEqual(listed.map((f: any) => f.name), ["device-A.json"]);
  assert.deepEqual(await b.download(id), bytes);
  const first = listed[0].modifiedTime;
  await a.upload(a.ownName(), Uint8Array.of(1), id);
  assert.notEqual((await b.list())[0].modifiedTime, first, "a replacement is a new revision");

  // Media is create-once and named by its UUID; a second upload is done, not an error.
  const media = randomUUID() + ".png";
  const folder = await a.mediaFolderId();
  assert.equal(await a.upload(media + ".bin", Uint8Array.of(9, 9), undefined, folder), "media/" + media);
  assert.equal(await b.upload(media + ".bin", Uint8Array.of(9, 9), undefined, folder), "media/" + media);
  assert.deepEqual((await b.list(folder)).map((f: any) => f.name), [media + ".bin"]);
  assert.deepEqual((await a.list()).map((f: any) => f.name), ["device-A.json"], "media stays out of the snapshot list");
  assert.deepEqual(await b.download("media/" + media), Uint8Array.of(9, 9));

  // Another device can never write this device's snapshot.
  await assert.rejects(b.upload("device-A.json", Uint8Array.of(0), "device-A.json"), /403/);

  // A stale revision (the file changed under us) is read again and replaced once.
  const stale = a.revisions.get(id);
  await a.upload(a.ownName(), Uint8Array.of(2), id);
  a.revisions.set(id, stale);
  await a.upload(a.ownName(), Uint8Array.of(3), id);
  assert.deepEqual(await b.download(id), Uint8Array.of(3));

  // The feed: changes after a cursor, and a reset for a cursor the server
  // does not know (a restored server moved its seq back).
  const head = await b.head();
  assert(head >= 5);
  const feed = await b.changes(0, 0);
  assert(feed.items.some((item: any) => item.name === "device-A.json"));
  assert.deepEqual(await b.changes(head + 100, 0), { reset: true });
  const waiting = b.changes(head, 5);
  await a.upload(a.ownName(), Uint8Array.of(4), id);
  assert.equal((await waiting).items[0].name, "device-A.json", "a long-poll wakes on another device's upload");

  // Deleting this device's own snapshot (Disconnect).
  await a.delete(id);
  assert.deepEqual(await b.list(), []);

  // A token the server no longer knows stops sync until the device pairs again.
  const gone = new ServerRemote(api, { id: "gone", device: "G" });
  await assert.rejects(gone.list(), (e: any) => e.code === "revoked");
  assert.equal(gone.signedIn(), false);

  // Core's errors: offline keeps the pairing and retries; a changed
  // certificate stops sync.
  const offline = new ServerRemote({ request: async () => { throw "unreachable: connection refused"; } }, { id: "a", device: "A" });
  await assert.rejects(offline.list(), (e: any) => e.code === "unreachable");
  assert.equal(offline.signedIn(), true);
  assert.equal(offline.reachable, false);
  const swapped = new ServerRemote({ request: async () => { throw "certificate-changed"; } }, { id: "a", device: "A" });
  await assert.rejects(swapped.list(), (e: any) => e.code === "certificate-changed");
  assert.equal(swapped.signedIn(), false);
  assert.equal(serverProblem("pair-failed: 401 Invalid credentials").code, "http");
});

test("pairing links and typed addresses", () => {
  const fp = Array.from({ length: 32 }, () => "AB").join(":");
  const link = parsePairLink(`notible://pair?u=https%3A%2F%2Fnas.local%3A7443&fp=sha256:${fp}&c=K7QX-2M9D#k=4N8P-Q2ZT`);
  assert.deepEqual(link, {
    origin: "https://nas.local:7443",
    fingerprint: fp,
    badFingerprint: false,
    code: "K7QX-2M9D",
    key: "4N8P-Q2ZT",
  });
  assert.equal(parsePairLink("notible://pair?u=https://x&fp=sha256:AB&c=1")?.badFingerprint, true);
  assert.equal(parsePairLink("notible://pair?u=http://x&c=1"), null);
  assert.equal(parsePairLink("K7QX-2M9D"), null);
  assert.equal(parsePairLink("notible://pair?u=https://x&c=1")?.key, "");
  assert.equal(serverOrigin("nas.local:7443"), "https://nas.local:7443");
  assert.equal(serverOrigin("https://NAS.local:7443/"), "https://nas.local:7443");
  assert.equal(serverOrigin("http://nas.local"), "");
  assert.equal(serverOrigin(""), "");
});

test("first transfer shares the poll budget and resumes a throttled PUT", async t => {
  const server = await fixture();
  t.after(() => server.cleanup());
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const api = core("http://127.0.0.1:" + server.port, { a: "A" });
  const remote = new ServerRemote(api, { id: "a", device: "A" });
  let waits = 0;
  remote.wait = async (ms: number) => { now += ms; waits++; };
  // Simulate requests made before restarting the app.
  for (let i = 0; i < 30; i++) await api.request("a", "GET", "changes?since=0&wait=0");
  const calls = t.mock.method(api, "request");
  const objects = Array.from({ length: 240 }, () => ({ content: "![](media/" + randomUUID() + ".png)" }));
  let reads = 0;
  const media = {
    missing: async () => [],
    async read() {
      if (++reads % 20 === 0) await remote.changes(0, 0);
      return "AQID";
    },
  };
  const sync = { remote, context: { data: { sync: { media } } } };
  const transfer = () => plugin.Sync.prototype.syncMedia.call(sync, { objects }, new Uint8Array(32), []);
  assert.equal((await transfer()).pushed, 240);
  assert.equal((await transfer()).pushed, 0, "another sync skips accepted uploads");
  assert.equal((await remote.list("media/")).length, 240);
  assert.equal(calls.mock.calls.filter(c => c.arguments[1] === "PUT").length, 241);
  assert.equal(waits, 2);
});

for (const link of [false, true]) test("join and merge via " + (link ? "private link" : "manual entry"), async t => {
  const { temporary } = await import("./fixture.ts");
  const { start } = await import("../src/server.ts");
  const { defaults } = await import("../src/config.ts");
  const { execute } = await import("../src/cli.ts");
  const { writeFileSync, rmSync } = await import("node:fs");
  const data = temporary();
  const c = { ...defaults, data, locked: {}, port: 0, adminPort: 0, tls: "off" as const, logLevel: "error" as const };
  const file = data + "/admin-secret";
  writeFileSync(file, randomUUID() + "\n");
  const cli = (...args: string[]) => execute(c, args, { NOTIBLE_ADMIN_PASSWORD_FILE: file }) as Promise<any>;
  const owner = await cli("admin", "set-password", "owner");
  const server = await start(c, undefined, {});
  t.after(async () => { await server.stop(); rmSync(data, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.port;
  const pair = async (code: string) => {
    assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const res = await fetch(base + "/v1/pair", { method: "POST", body: JSON.stringify({ code, name: "Test" }) });
    assert.equal(res.status, 200);
    return res.json();
  };
  const remote = (grant: any) => new ServerRemote(core(base, { d: grant.token }, owner.vault), { id: "d", device: grant.device });
  const first = await pair((await cli("device", "pair", owner.vault)).code);
  const a = remote(first);
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encoded = plugin.encodeKey(key);
  const note = (id: string, content: string, updated_at = 2) => ({
    id, content, updated_at, type: "note", title: id, props: "{}", created_at: 1, archived_at: null, trashed_at: null, parent_id: null,
  });
  const snapshot = { v: 1, deviceId: first.device, writtenAt: 3, objects: [note("a", "A"), note("shared", "new", 3)], relations: [], tombstones: [], relationTombstones: [] };
  await a.upload(a.ownName(), await plugin.seal(key, snapshot));
  const invite = await fetch(base + "/v1/devices/me/pair", { method: "POST", headers: { Authorization: "Bearer " + first.token } });
  const { code } = await invite.json();
  const origin = "https://nas.local";
  const input = link ? "notible://pair?u=" + origin + "&c=" + code + "#k=" + encoded : code.toLowerCase().replace("-", "");
  let redeemed = 0;
  async function join(entered: string) {
    const selected = plugin.migrationKey(null, plugin.parsePairLink(input)?.key, entered);
    const api = { pair: (_url: string, _pin: string, value: string) => { redeemed++; return pair(value); } };
    const { grant } = await pairChecked(api, { origin, probe: { origin }, code: input }, "Test");
    const b = remote(grant);
    await plugin.verifyDestination(b, selected);
    return b;
  }
  await assert.rejects(join("ABC"), /52/);
  assert.equal(redeemed, 0);
  const b = await join(link ? "" : encoded.toLowerCase().replaceAll("-", ""));
  const peer = await plugin.unseal(key, await b.download(a.ownName()));
  const local = new Map([["b", note("b", "B")], ["shared", note("shared", "old")]]);
  const plan = plugin.planConflicts(peer.objects, local, {}, {}, "Laptop");
  for (const item of plan.objects) local.set(item.id, item);
  await b.upload(b.ownName(), await plugin.seal(key, { ...snapshot, deviceId: b.target.device, objects: [...local.values()] }));
  const result = await plugin.unseal(key, await a.download(b.ownName()));
  assert.deepEqual(result.objects.map((o: any) => o.content).sort(), ["A", "B", "new", "old"]);
});

test("poll saturation does not pause uploads", async () => {
  const api = { request: async () => ({ status: 429, data: btoa(JSON.stringify({ error: "Too many polls" })) }) };
  const remote = new ServerRemote(api, { id: "a" });
  remote.wait = () => { throw new Error("unexpected blob cooldown"); };
  await assert.rejects(remote.changes(0, 25), /Too many polls/);
  assert.equal(remote.resumeAt, 0);
});

test("unloading wakes a paused upload without retrying", async () => {
  let calls = 0;
  const remote = new ServerRemote({ request: async () => { calls++; return { status: 429 }; } }, { id: "a" });
  const result = remote.upload("device-A.json", Uint8Array.of(1));
  await new Promise(resolve => setImmediate(resolve));
  plugin.default.onunload.call({ _sync: { remote } });
  await assert.rejects(Promise.race([result, new Promise((_, reject) => setTimeout(() => reject(Error("still paused")), 500))]), /cancel/i);
  assert.equal(calls, 1);
});
