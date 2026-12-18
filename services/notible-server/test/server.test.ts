import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { fixture, temporary, media, auth, own } from "./fixture.ts";
import { demo } from "./client.ts";
import { config, defaults } from "../src/config.ts";
import { start, range } from "../src/server.ts";
import { validName, Store } from "../src/store.ts";
import { location } from "../src/files.ts";
import { material } from "../src/tls.ts";

test("pinned encrypted device round trip", demo);
test("precedence, locks and refusal before opening a listener", async (t) => {
  const data = temporary();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const env = { NOTIBLE_DATA: data, NOTIBLE_PORT: "1234" };
  writeFileSync(join(data, "config.toml"), 'port=4567\nname="Station"');
  const c = config(env, data);
  assert.equal(c.port, 1234);
  assert.equal(c.name, "Station");
  assert.equal(c.locked.port, "environment");
  assert.equal(c.locked.name, undefined);
  writeFileSync(join(data, "notible_port"), "5678\n");
  assert.equal(config(env, data).port, 5678);
  assert.equal(config(env, data).locked.port, "secret");
  for (const host of ["::", "0.0.0.0", "192.168.1.1", "localhost"]) {
    await assert.rejects(start({ ...c, tls: "off", host }, auth));
  }
  await assert.rejects(
    start(c, { ...auth, onboarded: () => false }),
    /Onboarding/,
  );
  assert(!readdirSync(data).includes("notible-server.db"));
  assert.throws(() => config({ ...env, NOTIBLE_AT_REST: "true" }, data));
  assert.throws(() => config({ ...env, NOTIBLE_DAYS: "-1" }, data));
});
test("own certificate and ACME cache with an injected issuer", async (t) => {
  const data = temporary();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const c = {
    ...defaults,
    data,
    locked: {},
    domain: "test.example",
    port: 0,
    logLevel: "error",
  };
  const pair = await material(c);
  assert.equal((await material(c)).cert, pair.cert);
  const certFile = join(data, "cert"),
    keyFile = join(data, "key");
  writeFileSync(certFile, pair.cert);
  writeFileSync(keyFile, pair.key);
  const app = await start({ ...c, tls: "own", certFile, keyFile }, auth);
  await app.stop();
  const ac = {
    ...c,
    tls: "acme",
    acmeAgree: true,
    acmeEmail: "test@example.org",
  };
  let orders = 0;
  const issue = async () => {
    orders++;
    return pair;
  };
  await material(ac, issue);
  await material(ac, issue);
  assert.equal(orders, 1);
});
test("name and range boundaries", () => {
  for (const bad of [
    "",
    "/a",
    "..",
    "a..b",
    "a\\b",
    "a\u0000",
    "a\n",
    "💧",
    "%20",
    "a".repeat(201),
  ])
    assert(!validName(bad));
  assert(validName("a".repeat(200)));
  assert.deepEqual(range("bytes=-3", 5), [2, 4]);
  assert.throws(() => range("bytes=1-0", 4));
  assert.throws(() => range("bytes=0-1,3-4", 4));
});
test("ownership, vault scope, conditional writes, retries, protocol", async (t) => {
  const a = await fixture();
  t.after(a.cleanup);
  const { call, put } = a;
  assert.equal((await call("/health")).status, 200);
  const info = await (await call("/v1/info")).json();
  assert.equal(info.version, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
  assert.deepEqual(info.protocol, { min: 1, max: 1 });
  assert.deepEqual(info.features, []);
  for (const [header, action] of [["0", "Update Notible"], ["2", "Update the server"]]) {
    const response = await call("/v1/info", "GET", "", undefined, { "X-Notible-Protocol": header });
    const details = await response.json();
    assert.equal(response.status, 426);
    assert.ok(details.error.startsWith(action));
    assert.equal(details.version, info.version);
    assert.deepEqual(details.protocol, info.protocol);
  }
  assert.equal(
    (
      await call("/v1/info", "GET", "", undefined, {
        "X-Notible-Protocol": "2",
      })
    ).status,
    426,
  );
  assert.equal((await call("blobs", "GET", "unknown")).status, 401);
  assert.equal((await call("blobs", "GET", "C")).status, 404);
  assert.equal((await call("blobs/..%2Fetc")).status, 400);
  assert.equal((await put(own, "x", "*", "B")).status, 403);
  assert.equal((await put("media/original.jpg", "x")).status, 403);
  const headers = { "Idempotency-Key": "retry" };
  const first = await (await put(own, "a", "*", "A", headers)).json();
  assert(first.revision);
  assert.deepEqual(
    await (await put(own, "a", "*", "A", headers)).json(),
    first,
  );
  assert.equal((await put(own, "ab", "*", "A", headers)).status, 409);
  assert.equal((await put(own, "b")).status, 412);
  const foreign = { "If-Match": first.revision };
  assert.equal((await put(own, "b", first.revision, "B")).status, 403);
  assert.equal(
    (await call("blobs/" + own, "DELETE", "B", undefined, foreign)).status,
    403,
  );
  const both = await Promise.all([
    put(own, "c", first.revision),
    put(own, "d", first.revision),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 412]);
  const name = media();
  const r = await (await put(name, "media")).json();
  assert.equal((await put(name, "other", "*", "B")).status, 412);
  assert.equal((await put(name, "other", r.revision)).status, 403);
  assert.equal(
    (
      await call("blobs/" + name, "DELETE", "A", undefined, {
        "If-Match": r.revision,
      })
    ).status,
    403,
  );
  assert.equal((await (await call("changes")).json()).cursor, 3);
  assert.equal(
    (await (await call("blobs?prefix=media/")).json()).items[0].name,
    name,
  );
});
test("retire from replacement time, cap history, restore after delete, expire feed", async (t) => {
  const a = await fixture({ revisions: 2 });
  t.after(a.cleanup);
  const { store, call, put } = a;
  let clock = Date.now();
  store.now = () => clock;
  let rev = (await (await put(own, "first")).json()).revision;
  const first = rev;
  clock += 31 * 86400000;
  for (const body of ["second", "third"])
    rev = (await (await put(own, body, rev)).json()).revision;
  store.prune();
  assert.equal(store.one("SELECT count(*) n FROM history").n, 2);
  assert.equal((await call("changes?since=0")).status, 410);
  const deletion = await call("blobs/" + own, "DELETE", "A", undefined, {
    "If-Match": rev,
  });
  assert.equal(deletion.status, 200);
  assert.equal((await call("blobs/" + own)).status, 404);
  assert.throws(() => store.restore("v", own, first));
  assert.equal(store.restore("v", own, rev).seq, 5);
  assert.equal(await (await call("blobs/" + own)).text(), "third");
  clock += 30 * 86400000;
  store.prune();
  assert.equal(store.one("SELECT count(*) n FROM history").n, 0);
  assert.equal(store.one("SELECT count(*) n FROM files").n, 1);
});
test("long poll wakes on commit, leases expire and release by owner", async (t) => {
  const a = await fixture({ polls: 1 });
  t.after(a.cleanup);
  const { call, put, store } = a;
  const lease = () =>
    call("leases", "POST", "A", JSON.stringify({ name: "sync", ttl: 1 }));
  for (const name of ["media.test.png.bin", "arbitrary"]) {
    assert.equal((await call("leases", "POST", "A", JSON.stringify({ name }))).status, 403);
  }
  const id = (await (await lease()).json()).id;
  assert.equal((await lease()).status, 409);
  assert.equal((await call("leases/" + id, "DELETE", "B")).status, 404);
  assert.equal((await call("leases/" + id, "DELETE")).status, 200);
  assert.equal((await lease()).status, 201);
  store.now = () => Date.now() + 2000;
  assert.equal((await lease()).status, 201);
  const pending = call("changes?wait=5");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await call("changes?wait=1")).status, 429);
  await put(own, "x");
  assert.equal((await (await pending).json()).cursor, 1);
  assert.deepEqual(await (await call("changes?since=1&wait=1")).json(), {
    items: [],
    cursor: 1,
  });
});
test("limits, hash failures, low space and rate limits", async (t) => {
  const a = await fixture({ maxBytes: 4, maxBlobs: 1, quotaBytes: 3 });
  t.after(a.cleanup);
  assert.equal((await a.put(own, "abcde")).status, 413);
  assert.equal((await a.put(own, "abcd")).status, 507);
  assert.equal(
    (await a.put(own, "abc", "*", "A", { "X-Content-SHA256": "0".repeat(64) }))
      .status,
    422,
  );
  assert.equal((await a.put(own, "abc")).status, 200);
  assert.equal((await a.put(media(), "")).status, 507);
  a.settings.freeBytes = Number.MAX_SAFE_INTEGER;
  assert.equal((await a.call("/health")).status, 503);
  a.settings.requestsPerMinute = 1;
  assert.equal((await a.call("blobs")).status, 429);
});
test("sealed chunks, deduplication, restart, exclusive writer and key mismatch", async (t) => {
  const data = temporary(),
    atRestKeyFile = join(data, "secret");
  t.after(() => rmSync(data, { recursive: true, force: true }));
  writeFileSync(atRestKeyFile, randomBytes(32).toString("hex"));
  const options = { data, atRest: true, atRestKeyFile };
  const a = await fixture(options);
  const bytes = randomBytes(151000);
  try {
    assert.throws(() => new Store(a.settings));
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(
      (await a.put(own, bytes, "*", "A", { "X-Content-SHA256": digest }))
        .status,
      200,
    );
    assert.equal((await a.put(media(), bytes)).status, 200);
    assert.equal(a.store.one("SELECT count(*) n FROM files").n, 1);
    assert(
      !readFileSync(location(a.store.root, digest)).includes(
        bytes.subarray(0, 40),
      ),
    );
  } finally {
    await a.stop();
  }
  assert.throws(() => new Store({ ...a.settings, atRest: false }), /mismatch/);
  const b = await fixture(options);
  try {
    const path = "blobs/" + own;
    const r = await b.call(path, "GET", "A", undefined, {
      Range: "bytes=65530-131080",
    });
    assert.equal(r.status, 206);
    assert.deepEqual(
      Buffer.from(await r.arrayBuffer()),
      bytes.subarray(65530, 131081),
    );
    assert.equal(
      (await b.call(path, "GET", "A", undefined, { Range: "bytes=999999-" }))
        .status,
      416,
    );
  } finally {
    await b.stop();
  }
});
import { dnsProof } from "../src/tls.ts";
import { stage, readRange } from "../src/files.ts";
import { open } from "node:fs/promises";
import { request } from "node:http";

test("DNS proof uses TXT and removes only the returned record", async (t) => {
  const data = temporary(),
    dnsTokenFile = join(data, "token");
  t.after(() => rmSync(data, { recursive: true, force: true }));
  writeFileSync(dnsTokenFile, "temporary");
  const calls: string[] = [];
  const proof = dnsProof(
    {
      ...defaults,
      domain: "test.example",
      data,
      dnsTokenFile,
      dnsZone: "a".repeat(32),
      locked: {},
    },
    async (url, init) => {
      calls.push(init!.method + " " + url);
      if (init?.method === "POST")
        assert.deepEqual(JSON.parse(String(init.body)), {
          name: "_acme-challenge.test.example",
          type: "TXT",
          ttl: 120,
          content: "proof",
        });
      return Response.json({ success: true, result: { id: "b".repeat(32) } });
    },
  );
  await proof.create("proof");
  await proof.remove();
  await proof.remove();
  assert.equal(calls.length, 2);
  assert(calls[1].endsWith("/" + "b".repeat(32)));
});
test("incomplete upload cleanup, authenticated read and orphan sweep", async (t) => {
  const data = temporary();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const input = async function* () {
    yield Buffer.alloc(80000);
  };
  const key = randomBytes(32);
  await assert.rejects(stage(data, input(), 90000, key));
  assert.deepEqual(readdirSync(data), []);
  const file = await stage(data, input(), 80000, key);
  const bytes = readFileSync(file.temp);
  bytes[0] ^= 1;
  writeFileSync(file.temp, bytes);
  const stream = readRange(await open(file.temp, "r"), file, 0, 10, key);
  await assert.rejects(stream.next());
  const a = await fixture({ data });
  const orphan = join(
    a.store.root,
    "incoming-12345678-1234-1234-1234-123456789012",
  );
  writeFileSync(orphan, "unfinished");
  await a.stop();
  const b = await fixture({ data });
  try {
    assert.deepEqual(readdirSync(b.store.root), []);
  } finally {
    await b.stop();
  }
});
test("missing length, no condition and foreign lock are rejected", async (t) => {
  const a = await fixture();
  t.after(a.cleanup);
  const status = await new Promise((ok, fail) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: a.port,
        path: "/v1/vaults/v/blobs/" + own,
        method: "PUT",
        headers: {
          Authorization: "Bearer A",
          "If-None-Match": "*",
          "Transfer-Encoding": "chunked",
        },
      },
      (res) => {
        res.resume();
        ok(res.statusCode);
      },
    );
    req.on("error", fail);
    req.write("example");
    req.end();
  });
  assert.equal(status, 411);
  assert.equal((await a.call("blobs/" + own, "PUT", "A", "abc")).status, 428);
  assert.equal(
    (await a.call("leases", "POST", "B", JSON.stringify({ name: own }))).status,
    403,
  );
  assert.equal(
    (
      await a.call(
        "leases",
        "POST",
        "A",
        JSON.stringify({ name: "sync", ttl: 61 }),
      )
    ).status,
    400,
  );
});
test("shutdown releases pending requests", { timeout: 5000 }, async () => {
  const a = await fixture();
  const pending = a.call("changes?wait=30").then(
    (r) => r.status,
    () => 0,
  );
  await new Promise((r) => setTimeout(r, 100));
  await a.cleanup();
  assert([0, 403, 503].includes(await pending));
});
test("self-signed pin outlives the install and startup failures say why", async (t) => {
  const data = temporary();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  // Devices pin the fingerprint, so a yearly expiry would re-key on restart.
  const pair = await material({
    ...defaults,
    data,
    locked: {},
    tls: "self-signed",
  });
  const { X509Certificate } = await import("node:crypto");
  const years =
    (Date.parse(new X509Certificate(pair.cert).validTo) - Date.now()) /
    (365 * 86400000);
  assert(
    years > 19,
    "self-signed certificate lasts " + years.toFixed(1) + " years",
  );
  // A setting error is named in `detail`; no value or path is logged.
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../src/main.ts")],
    {
      env: {
        ...process.env,
        NOTIBLE_DATA: data,
        NOTIBLE_TLS: "off",
        NOTIBLE_HOST: "0.0.0.0",
      },
      encoding: "utf8",
    },
  );
  assert.equal(run.status, 1);
  const line = JSON.parse(run.stderr.trim().split("\n").at(-1)!);
  assert.equal(line.event, "startup_failed");
  assert.equal(line.detail, "HTTP requires loopback behind a TLS proxy");
  assert(
    !run.stderr.includes(data),
    "startup failure must not log the data path",
  );
});
