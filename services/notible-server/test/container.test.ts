// NO-381: what the container image relies on. Container mode for wildcard
// binds, the copy taken before a migration, a newer schema refused, an own
// certificate reloaded in place, and the HEALTHCHECK script.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { request } from "node:https";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { temporary, fixture } from "./fixture.ts";
import { defaults, type Settings } from "../src/config.ts";
import { addresses } from "../src/network.ts";
import { start } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { snapshotBeforeMigration } from "../src/upgrade.ts";

const settings = (over: Partial<Settings> = {}): Settings => ({
  ...defaults,
  data: temporary(),
  locked: {},
  port: 0,
  adminPort: 0,
  logLevel: "error",
  ...over,
});

test("container mode lets the listeners bind a wildcard address, and only then", async (t) => {
  const c = settings({ host: "0.0.0.0", adminHost: "0.0.0.0" });
  t.after(() => rmSync(c.data, { recursive: true, force: true }));
  assert.throws(() => addresses(c), /Admin requires a LAN address/);
  assert.equal(typeof addresses({ ...c, container: true }), "function");
  assert.equal(typeof addresses({ ...c, container: true, adminHost: "::" }), "function");
  assert.throws(() => addresses({ ...c, container: true, adminHost: "8.8.8.8" }), /LAN/);
  // Without container mode a wildcard sync bind still cannot onboard. (The
  // positive case binds 0.0.0.0, so it runs in the container smoke test.)
  await assert.rejects(start({ ...c, adminHost: "127.0.0.1" }), /Onboarding required on a LAN interface/);
  // HTTP stays loopback-only even in a container.
  await assert.rejects(start({ ...c, container: true, tls: "off" }), /HTTP requires loopback/);
});

test("an upgrade keeps a copy of the old database first and refuses a newer schema", (t) => {
  const c = settings({ tls: "off" });
  t.after(() => rmSync(c.data, { recursive: true, force: true }));
  new Store(c).close();
  const file = join(c.data, "notible-server.db");
  // Turn the database back into schema 1: the accounts migration undone.
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA foreign_keys=OFF");
  for (const table of ["credentials", "devices", "pairing", "sessions", "recovery", "ownership", "throttles", "audit", "applied", "accounts"])
    raw.exec(`DROP TABLE ${table}`);
  raw.exec("INSERT INTO settings VALUES('probe','kept'); PRAGMA user_version=1");
  raw.close();

  const store = new Store(c);
  assert.equal(store.one("PRAGMA user_version").user_version, 2);
  store.close();
  const copies = readdirSync(join(c.data, "pre-migration"));
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^schema-1-to-2-\d+\.db$/);
  const copy = new DatabaseSync(join(c.data, "pre-migration", copies[0]), { readOnly: true });
  assert.equal(copy.prepare("PRAGMA user_version").get()!.user_version, 1);
  assert.equal(copy.prepare("SELECT value FROM settings WHERE key='probe'").get()!.value, "kept");
  copy.close();

  // Up to date: no new copy. A newer schema (rolled back one version too
  // far): refused before anything is written.
  new Store(c).close();
  assert.equal(readdirSync(join(c.data, "pre-migration")).length, 1);
  const newer = new DatabaseSync(file);
  newer.exec("PRAGMA user_version=3");
  newer.close();
  assert.throws(() => new Store(c), /Newer schema/);
  assert.equal(readdirSync(join(c.data, "pre-migration")).length, 1);
});

test("the pre-migration copy keeps the newest three and fails closed", (t) => {
  const dir = temporary();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE t(x); INSERT INTO t VALUES(1); PRAGMA user_version=4");
  assert.equal(snapshotBeforeMigration(db, dir, 0, 2), null);
  assert.equal(snapshotBeforeMigration(db, dir, 2, 2), null);
  for (let i = 1; i <= 5; i++) snapshotBeforeMigration(db, dir, 1, 2, i);
  assert.deepEqual(readdirSync(join(dir, "pre-migration")).sort(), [
    "schema-1-to-2-3.db",
    "schema-1-to-2-4.db",
    "schema-1-to-2-5.db",
  ]);
  // A file where the folder should be: no copy, so no migration.
  const blocked = join(dir, "blocked");
  writeFileSync(blocked, "");
  assert.throws(() => snapshotBeforeMigration(db, join(blocked, "inside"), 1, 2), /Pre-migration backup failed/);
  db.close();
});

async function pair(name: string) {
  const { generate } = createRequire(import.meta.url)("selfsigned");
  const p = await generate([{ name: "commonName", value: name }], { keySize: 2048, algorithm: "sha256" });
  return { cert: p.cert as string, key: p.private as string };
}

function served(port: number) {
  return new Promise<string>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", rejectUnauthorized: false, agent: false }, (res) => {
      resolve((res.socket as any).getPeerCertificate().fingerprint256);
      res.resume();
    });
    req.on("error", reject);
    req.end();
  });
}

test("an own certificate is reloaded in place when its files change", async (t) => {
  const c = settings({ tls: "own", domain: "notible.example" });
  const certFile = join(c.data, "cert.pem"),
    keyFile = join(c.data, "key.pem");
  mkdirSync(c.data, { recursive: true });
  const first = await pair("first.example"),
    second = await pair("second.example");
  writeFileSync(certFile, first.cert);
  writeFileSync(keyFile, first.key);
  const auth = { onboarded: () => true, authenticate: () => undefined };
  const app = await start({ ...c, certFile, keyFile }, auth);
  t.after(async () => {
    await app.stop();
    rmSync(c.data, { recursive: true, force: true });
  });
  const firstPrint = new X509Certificate(first.cert).fingerprint256;
  assert.equal(await served(app.port), firstPrint);
  assert.equal(await app.reload(), false, "unchanged files are not reloaded");
  // Half-written renewal: the new certificate with the old key. Refused, the
  // old pair keeps serving.
  writeFileSync(certFile, second.cert);
  assert.equal(await app.reload(), false);
  assert.equal(await served(app.port), firstPrint);
  writeFileSync(keyFile, second.key);
  assert.equal(await app.reload(), true);
  const secondPrint = new X509Certificate(second.cert).fingerprint256;
  assert.equal(await served(app.port), secondPrint);
  assert.equal(app.fingerprint, secondPrint);
});

test("the HEALTHCHECK script reports the server's readiness", async (t) => {
  const server = await fixture();
  t.after(() => rmSync(server.settings.data, { recursive: true, force: true }));
  // Async: the server runs in this process, so a blocking spawn would starve it.
  const check = () =>
    new Promise<number | null>((done) =>
      spawn(process.execPath, ["src/healthcheck.ts"], {
        env: {
          ...process.env,
          NOTIBLE_DATA: server.settings.data,
          NOTIBLE_PORT: String(server.port),
          NOTIBLE_TLS: "off",
          NOTIBLE_HOST: "127.0.0.1",
        },
        stdio: "ignore",
      }).on("exit", done),
    );
  assert.equal(await check(), 0);
  await server.stop();
  assert.equal(await check(), 1);
});
