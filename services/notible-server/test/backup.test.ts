import test, { type TestContext } from "node:test";
import promises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  writeFileSync,
  rmSync,
  readFileSync,
  statSync,
  existsSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { temporary } from "./fixture.ts";
import { upload, read } from "./recovery.ts";
import { defaults } from "../src/config.ts";
import { execute } from "../src/cli.ts";
import { Store } from "../src/store.ts";
import { Backups, keep } from "../src/backups.ts";
import { Accounts } from "../src/accounts.ts";
import { location } from "../src/files.ts";
import { localData, paths } from "../src/storage.ts";
import { start } from "../src/server.ts";
function fixture(t: TestContext) {
  const root = temporary();
  const settings = {
    ...defaults,
    data: join(root, "data"),
    backupDir: join(root, "backups"),
    locked: {},
    logLevel: "error",
    port: 0,
    adminPort: 0,
    tls: "off",
  };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, settings };
}

test("offline rollback verifies independent blobs and never revives a revoked device", async (t) => {
  const { root, settings: c } = fixture(t);
  const bytes = randomBytes(4096);
  const before = new Store(c);
  const { id, token, blob } = await (async () => {
    try {
      const a = new Accounts(before);
      const owner = await a.create("owner", "fixture-password", "test", true);
      const device = await a.pair(a.issuePair(owner.id, owner.vault).code);
      await upload(before, bytes, "*", owner.vault);
      const saved = await new Backups(before).save();
      const hash = before.head(owner.vault, "device-A.json")!.hash;
      return { id: saved.id, token: device.token, blob: location(join(saved.dir, "blobs"), hash) };
    } finally {
      before.close();
    }
  })();
  const upgraded = new Store(c);
  let vault: string;
  try {
    const accounts = new Accounts(upgraded);
    const device = accounts.authenticate(token);
    vault = device.vault;
    accounts.revoke("owner", device.id);
    assert.throws(() => accounts.authenticate(token), { status: 401 });
    const backups = new Backups(upgraded);
    const target = join(root, "external");
    mkdirSync(target);
    upgraded.c.storageTargets = target;
    await backups.choose("blobDir", target, "owner");
    assert.equal((await backups.reclaim()).removed, 1);
  } finally {
    upgraded.close();
  }
  const args = ["backup", "rollback", id];
  await assert.rejects(execute(c, args, {}), /fresh data volume/);
  const fresh = { ...defaults, ...c, blobDir: "", data: join(root, "rollback") };
  await execute(fresh, args, {});
  const restored = new Store(fresh);
  try {
    assert.throws(() => new Accounts(restored).authenticate(token), { status: 401 });
    assert.deepEqual(await read(restored, vault), bytes);
  } finally {
    restored.close();
  }
  writeFileSync(blob, Buffer.alloc(bytes.length));
  const bad = { ...fresh, data: join(root, "bad") };
  await assert.rejects(execute(bad, args, {}), /hash mismatch/);
  const rejected = new Store(bad);
  try {
    assert.equal(new Accounts(rejected).onboarded(), false);
    assert.equal(rejected.head(vault, "device-A.json"), undefined);
  } finally {
    rejected.close();
  }
});

test("online snapshot, safety version, generation switch, rollback, restore on a fresh encrypted volume", async (t) => {
  const { root, settings: c } = fixture(t);
  c.atRest = true;
  c.atRestKeyFile = join(root, "key");
  writeFileSync(c.atRestKeyFile, randomBytes(32).toString("hex"));
  const s = new Store(c);
  const first = randomBytes(130000),
    second = randomBytes(80000);
  let id: string;
  try {
    const a = new Accounts(s);
    await a.create("owner", "fixture-password", "test", true);
    const b = new Backups(s);
    const old = await upload(s, first);
    const one = await b.save();
    id = one.id;
    const two = await b.save();
    const hash = s.head("vault", "device-A.json")!.hash;
    const file = location(join(one.dir, "blobs"), hash);
    assert.notEqual(statSync(file).ino, statSync(location(s.root, hash)).ino);
    assert.equal(
      statSync(file).ino,
      statSync(location(join(two.dir, "blobs"), hash)).ino,
    );
    const manifest = JSON.parse(
      readFileSync(join(one.dir, "manifest.json"), "utf8"),
    );
    assert.equal(manifest.files.length, 2);
    assert.equal(manifest.schema, 2);
    assert(manifest.version);
    assert(!b.status().warnings.some((w) => w.includes("TOTP")));
    // A drill stages SQLite locally, never the encrypted payload.
    const copy = t.mock.method(promises, "copyFile");
    syncBuiltinESMExports();
    try {
      await b.verify(id, true);
      assert.equal(copy.mock.calls.length, 1);
      assert.equal(
        copy.mock.calls[0].arguments[0],
        join(one.dir, "notible-server.db"),
      );
    } finally {
      copy.mock.restore();
      syncBuiltinESMExports();
    }
    const originalFile = location(s.root, hash);
    await upload(s, second, old.revision);
    const result = await b.restore(id);
    assert(result.safety);
    assert.deepEqual(await read(s), first);
    const intermediate = location(s.root, hash);
    await b.restore(result.safety);
    assert.equal(b.status().retired, 2);
    assert(existsSync(originalFile) && existsSync(intermediate));
    assert.deepEqual(await b.reclaim(), { removed: 3, pending: 0 });
    assert(!existsSync(originalFile) && !existsSync(intermediate));
    assert.deepEqual(await b.reclaim(), { removed: 0, pending: 0 });
    await b.verify(result.safety, true);
    assert.deepEqual(await read(s), second);
    assert(b.prepare().checkpointed);
    assert.throws(() => new Store(c));
  } finally {
    s.close();
  }
  const dest = { ...c, data: join(root, "fresh"), blobDir: join(root, "usb") };
  await execute(dest, ["backup", "restore", id], {});
  const next = new Store(dest);
  try {
    assert.deepEqual(await read(next), first);
    assert.equal(new Accounts(next).users().length, 1);
    await new Backups(next).verify(id, true);
  } finally {
    next.close();
  }
});
test("corruption, wrong key and unsafe IDs fail before replacement", async (t) => {
  const { root, settings: c } = fixture(t);
  const s = new Store(c);
  const bytes = randomBytes(1024);
  try {
    const b = new Backups(s);
    await upload(s, bytes);
    const warning = t.mock.method(console, "warn", () => {});
    const { id, dir } = await b.save();
    assert.equal(
      JSON.parse(warning.mock.calls[0].arguments[0]).event,
      "backup_totp_unsealed",
    );
    warning.mock.restore();
    for (const name of ["..", "../escape", "invalid"])
      await assert.rejects(b.restore(name));
    const key = join(root, "key");
    writeFileSync(key, randomBytes(32).toString("hex"));
    const other = new Store({
      ...c,
      data: join(root, "other"),
      atRest: true,
      atRestKeyFile: key,
    });
    try {
      await assert.rejects(new Backups(other).restore(id), /key mismatch/);
    } finally {
      other.close();
    }
    writeFileSync(
      location(join(dir, "blobs"), s.head("vault", "device-A.json")!.hash),
      randomBytes(1024),
    );
    await assert.rejects(b.verify(id), /hash mismatch/);
    await assert.rejects(b.verify(id, true), /hash mismatch/);
    await assert.rejects(b.restore(id), /hash mismatch/);
    assert.deepEqual(await read(s), bytes);
    writeFileSync(join(dir, "manifest.json"), "{}");
    await assert.rejects(b.verify(id), /manifest digest/);
    assert.deepEqual(await b.list(), []);
  } finally {
    s.close();
  }
});
test("reclaim requires intact active blobs and refuses a replaced source until remounted", async (t) => {
  const { root, settings: c } = fixture(t);
  const target = join(root, "target");
  mkdirSync(target);
  c.storageTargets = target;
  const s = new Store(c);
  try {
    const b = new Backups(s);
    await upload(s, randomBytes(1024));
    const hash = s.head("vault", "device-A.json")!.hash;
    const source = s.root;
    await b.choose("blobDir", target, "admin");
    const file = location(s.root, hash);
    const bytes = readFileSync(file);
    writeFileSync(file, randomBytes(bytes.length));
    await assert.rejects(b.reclaim(), /Blob index mismatch/);
    assert(existsSync(location(source, hash)));
    writeFileSync(file, bytes);
    renameSync(source, source + ".offline");
    mkdirSync(source);
    assert.deepEqual(await b.reclaim(), { removed: 0, pending: 1 });
    renameSync(source, source + ".replacement");
    renameSync(source + ".offline", source);
    assert.deepEqual(await b.reclaim(), { removed: 1, pending: 0 });
    assert.deepEqual(await read(s), bytes);
  } finally {
    s.close();
  }
});

test("daily scheduling, weekly drills, keep buckets and protected manual versions", async (t) => {
  const { settings: c } = fixture(t);
  c.keepDaily = 1;
  c.keepWeekly = 0;
  c.keepMonthly = 0;
  const s = new Store(c);
  try {
    await new Accounts(s).create("owner", "fixture-password", "test", true);
    const b = new Backups(s);
    let now = new Date(2026, 0, 1, 3, 29).getTime();
    s.now = () => now;
    await upload(s, randomBytes(70000));
    const manual = await b.save();
    await b.tick();
    assert.equal((await b.list()).length, 1);
    now += 60000;
    await b.tick();
    assert.equal(b.status().lastTest, now);
    await b.tick();
    assert.equal((await b.list()).length, 2);
    const old = b.status().tested!;
    now += 86400000;
    await b.tick();
    assert.equal(b.status().tested, old);
    assert(!existsSync(join(c.backupDir, old, "COMPLETE")));
    assert(existsSync(join(manual.dir, "COMPLETE")));
    now += 6 * 86400000;
    await b.tick();
    assert.equal(b.status().lastTest, now);
    assert.equal((await b.list()).length, 2);
    const versions = Array.from({ length: 400 }, (_, i) => ({
      ...manual,
      id: String(i),
      kind: "scheduled" as const,
      created: now - i * 86400000,
    }));
    const kept = keep(versions, defaults);
    assert(kept.has("6") && kept.size >= 12 && kept.size <= 17);
    // A failing weekly drill must not turn the hourly retry into a new full
    // backup every hour.
    now += 7 * 86400000;
    const drill = (b as any).stage;
    (b as any).stage = async (...args: any[]) => {
      if (args[2] === "test") throw Error("Insufficient storage space");
      return drill.apply(b, args);
    };
    const before = (await b.list()).length;
    await assert.rejects(b.tick());
    now += 3600000;
    await b.tick();
    now += 3600000;
    await b.tick();
    assert.equal((await b.list()).length, before + 1);
    assert.match(b.status().error ?? "", /failed/);
    (b as any).stage = drill;
  } finally {
    s.close();
  }
});
test("local path guard, lock enforcement, verified storage migration and restart", async (t) => {
  const { root, settings: c } = fixture(t);
  assert.throws(() => localData("//fileserver/nas/data"));
  assert.throws(() =>
    paths({ ...c, backupDir: join(c.data, "blobs", "copies") }),
  );
  const target = join(root, "second"),
    backup = join(root, "nas");
  mkdirSync(target);
  mkdirSync(backup);
  c.storageTargets = [target, backup].join(";");
  const s = new Store({ ...c });
  const bytes = randomBytes(4096);
  try {
    const b = new Backups(s);
    await upload(s, bytes);
    await assert.rejects(b.choose("blobDir", root, "admin"));
    s.c.locked.backupDir = "environment";
    await assert.rejects(b.choose("backupDir", backup, "admin"));
    delete s.c.locked.backupDir;
    writeFileSync(join(s.root, "unrelated"), "keep");
    await b.choose("blobDir", target, "admin");
    assert.equal(b.status().retired, 1);
    await b.choose("backupDir", backup, "admin");
    assert.equal(b.parent, backup);
    assert.deepEqual(await read(s), bytes);
  } finally {
    s.close();
  }
  await assert.rejects(execute(c, ["backup", "reclaim"], {}), /confirm/);
  assert.deepEqual(await execute(c, ["backup", "reclaim", "--confirm"], {}), {
    removed: 1,
    pending: 0,
  });
  assert.equal(
    readFileSync(join(c.data, "blobs", "unrelated"), "utf8"),
    "keep",
  );
  const live = new Store(c);
  try {
    assert.deepEqual(await read(live), bytes);
    assert(live.root.startsWith(target));
  } finally {
    live.close();
  }
});
test("owner restore pauses sync, invalidates credentials, and resumes with a safety copy", async (t) => {
  const { settings: c } = fixture(t);
  c.backupTime = "off";
  const password = "local-fixture-password";
  const app = await start(c, undefined, { NOTIBLE_ADMIN_PASSWORD: password });
  try {
    const { store } = app;
    const a = new Accounts(store);
    const owner = a.users()[0];
    const member = await a.create("member", password, owner.id);
    const session = async (username: string) =>
      "__Host-notible=" + (await a.login({ username, password }));
    const cookie = await session("owner");
    const request = (path: string, data?: object, token = cookie) =>
      fetch("http://127.0.0.1:" + app.adminPort + "/admin/api/" + path, {
        method: data ? "POST" : "GET",
        headers: { cookie: token, "X-Notible-Admin": "1" },
        body: data ? JSON.stringify(data) : undefined,
      });
    assert.equal(
      (await request("backups", undefined, await session("member"))).status,
      403,
    );
    const issued = await a.pair(
      a.issuePair(owner.id, a.vaults(member.id)[0]).code,
    );
    const original = randomBytes(32768);
    const old = await upload(store, original);
    const saved = await (await request("backups", {})).json();
    assert(saved.id);
    assert.equal(
      (await request("backups/verify", { id: saved.id })).status,
      200,
    );
    assert.equal((await request("backups/test", { id: saved.id })).status, 200);
    const changed = randomBytes(131072);
    await upload(store, changed, old.revision);
    assert.equal(
      (await request("backups/restore", { id: saved.id })).status,
      403,
    );
    const restored = await (
      await request("backups/restore", { id: saved.id, confirm: saved.id })
    ).json();
    assert(restored.safety);
    const fresh = await session("owner");
    const status = (await (await request("backups", undefined, fresh)).json())
      .status;
    assert.equal(status.retired, 1);
    assert(status.warnings.some((w: string) => w.includes("plaintext TOTP")));
    assert.equal((await request("backups/reclaim", {}, fresh)).status, 403);
    assert.deepEqual(
      await (
        await request("backups/reclaim", { confirm: "reclaim" }, fresh)
      ).json(),
      { removed: 2, pending: 0 },
    );
    assert.deepEqual(await read(store), original);
    assert.equal((await request("me")).status, 401);
    const url = "http://127.0.0.1:" + app.port;
    assert.equal((await fetch(url + "/health")).status, 200);
    assert.equal(
      (
        await fetch(url + "/v1/devices/me", {
          headers: { Authorization: "Bearer " + issued.token },
        })
      ).status,
      401,
    );
    const next = await session("owner");
    assert.equal((await request("backups", undefined, next)).status, 200);
    assert.equal(
      (await request("storage", { key: "blobDir", target: "arbitrary" }, next))
        .status,
      403,
    );
  } finally {
    await app.stop();
  }
});
test("a failed safety backup cannot replace live data", async (t) => {
  const { settings: c } = fixture(t);
  const s = new Store(c);
  try {
    const b = new Backups(s);
    const first = await upload(s, randomBytes(1024));
    const { id } = await b.save();
    const current = await upload(s, randomBytes(2048), first.revision);
    const path = location(s.root, s.head("vault", "device-A.json")!.hash);
    writeFileSync(path, randomBytes(2048));
    await assert.rejects(b.restore(id), /index mismatch/);
    assert.equal(s.head("vault", "device-A.json")!.revision, current.revision);
    assert.equal((await b.list()).length, 1);
    assert.equal(
      ((await execute(c, ["backup", "prepare"], {})) as any).checkpointed,
      true,
    );
  } finally {
    s.close();
  }
});
