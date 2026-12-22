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
    code: `notible://pair?u=${origin}&fp=sha256:${fingerprint.replace("AA", "BB")}&c=OLD#k=OLDKEY`,
  };
  const sent: string[] = [];
  const api = { async pair(_origin: string, _pin: string, code: string) { sent.push(code); } };
  await assert.rejects(pairChecked(api, state, "desktop"), { code: "certificate-changed" });
  assert.deepEqual(sent, []);
  state.code = state.code.replace("BB", "AA");
  assert.equal((await pairChecked(api, state, "desktop")).key, "OLDKEY");
  state.code = "NEW";
  assert.equal((await pairChecked(api, state, "desktop")).key, undefined);
  assert.deepEqual(sent, ["OLD", "NEW"]);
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

function core(base: string, tokens: Record<string, string>) {
  return {
    async request(id: string, method: string, path: string, data?: string, revision?: string) {
      if (!route(method, path)) throw new Error("Invalid sync route");
      const headers: Record<string, string> = { Authorization: "Bearer " + tokens[id] };
      if (revision) headers[revision === "*" ? "If-None-Match" : "If-Match"] = revision;
      const response = await fetch(base + "/v1/vaults/v/" + path, {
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
