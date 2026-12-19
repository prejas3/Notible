import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { temporary } from "./fixture.ts";
import { start } from "../src/server.ts";
import { defaults, config, type Settings } from "../src/config.ts";
import { execute } from "../src/cli.ts";
import { Accounts } from "../src/accounts.ts";
import { Store } from "../src/store.ts";
import { digest, otp, random } from "../src/password.ts";
import { addresses } from "../src/network.ts";
const day = 86400000,
  password = random();
function profile(): Settings {
  const data = temporary();

  return { ...defaults, data, locked: {}, port: 0, adminPort: 0, tls: "off" };
}
const bearer = (value: string) => ({ Authorization: "Bearer " + value });
async function run(
  t: TestContext,
  env: NodeJS.ProcessEnv = {},
  options: Partial<Settings> = {},
) {
  const c = { ...profile(), ...options };
  const logs: string[] = [];
  const output = console.log;
  console.log = (s) => logs.push(s);
  try {
    const server = await start(c, undefined, env);
    t.after(async () => {
      await server.stop();
      console.log = output;
      rmSync(c.data, { recursive: true, force: true });
    });
    const call = (
      path: string,
      body?: object,
      headers: Record<string, string> = {},
      sync = false,
    ) =>
      fetch(
        "http://127.0.0.1:" + (sync ? server.port : server.adminPort) + path,
        {
          method: body ? "POST" : "GET",
          headers,
          body: body ? JSON.stringify(body) : undefined,
        },
      );
    const admin = (action: string, body?: object, cookie = "", headers = {}) =>
      call("/admin/api/" + action, body, {
        "X-Notible-Admin": "1",
        cookie,
        ...headers,
      });
    const sync = (path: string, token = "", body?: object, headers = {}) =>
      call("/v1/" + path, body, { ...bearer(token), ...headers }, true);
    const cli = (...args: string[]) => execute(c, args, {}) as Promise<any>;
    return { c, logs, server, call, sync, admin, cli };
  } catch (e) {
    console.log = output;
    throw e;
  }
}
test("a partial login reserves the last IP slot across accounts until cancellation or completion", { timeout: 30000 }, async (t) => {
  const { server, admin } = await run(t);
  const accounts = new Accounts(server.store);
  await accounts.create("owner", password, "test", true);
  await accounts.create("member", password, "test");
  for (let i = 0; i < 9; i++) {
    const failed = await admin("login", { username: "missing", password });
    assert.equal(failed.status, 401);
  }
  const owner = () => admin("login", { username: "owner", password });
  const original = Accounts.prototype.reserveLogin;
  for (const cancel of [true, false]) {
    const reserved = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const hook = t.mock.method(Accounts.prototype, "reserveLogin", function (this: Accounts, ip: string) {
      const release = original.call(this, ip);
      reserved.resolve();
      return () => {
        release();
        released.resolve();
      };
    });
    const body = JSON.stringify({ username: "member", password: "wrong" });
    const pending = httpRequest({
      host: "127.0.0.1", port: server.adminPort, method: "POST",
      path: "/admin/api/login",
      headers: { "X-Notible-Admin": "1", "Content-Length": Buffer.byteLength(body) },
    });
    pending.on("error", () => {}); // expected when cancelling mid-body
    try {
      pending.write(body.slice(0, -1));
      await reserved.promise;
      assert.equal((await owner()).status, 429);
      if (cancel) pending.destroy();
      else pending.end(body.slice(-1));
      await released.promise;
    } finally {
      pending.destroy();
      hook.mock.restore();
    }
    if (cancel) {
      assert.equal((await owner()).status, 200);
      assert.equal((await owner()).status, 200);
    }
  }
  assert.equal((await owner()).status, 429);
});

test("LAN bootstrap, session isolation, owner, accounts, pairing, vault and token scope", async (t) => {
  const { logs, call, admin, sync, cli, server, c } = await run(t);
  const setup = logs
    .map((x) => JSON.parse(x))
    .find((l) => l.event === "setup_code").code;
  assert.equal((await (await sync("info")).json()).onboarded, false);
  assert.equal((await call("/health", undefined, {}, true)).status, 200);
  assert.equal((await sync("devices/me")).status, 503);
  assert.match(await (await call("/")).text(), /Set up Notible/);
  const input = { username: "Owner", password, code: setup };
  assert.equal((await call("/admin/api/setup", input)).status, 403);
  assert.equal(
    (await admin("setup", { ...input, code: "invalid" })).status,
    401,
  );
  const owner = await (await admin("setup", input)).json();
  assert.equal(owner.recovery.length, 10);
  assert.equal((await admin("setup", input)).status, 409);
  assert.equal((await (await sync("info")).json()).onboarded, true);
  assert.equal((await sync("devices/me")).status, 401);
  const login = await admin("login", input);
  assert.equal(login.status, 200);
  const full = login.headers.get("set-cookie")!;
  assert.match(full, /HttpOnly; Secure; SameSite=Strict; Path=\//);
  const cookie = full.split(";")[0];
  assert.equal(
    (await call("/admin/api/me", undefined, { cookie }, true)).status,
    401,
  );
  assert.equal(
    (await admin("users", {}, cookie, { Origin: "https://other.invalid" }))
      .status,
    403,
  );
  const second = await (
    await admin("users", { username: "Reader", password }, cookie)
  ).json();
  const reader = (
    await admin("login", { username: "Reader", password })
  ).headers
    .get("set-cookie")!
    .split(";")[0];
  assert.equal((await admin("users", undefined, reader)).status, 403);
  assert.equal(
    (await admin("pair", { vault: owner.vault }, reader)).status,
    403,
  );
  assert.equal((await admin("vaults", {}, reader)).status, 201);
  const { code } = await (
    await admin("pair", { vault: second.vault }, reader)
  ).json();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(
    (await sync("pair", "", { code, key: "forbidden" })).status,
    400,
  );
  const device = await (await sync("pair", "", { code, name: "Test" })).json();
  assert.match(device.token, /^nts_d_[\w-]{43}$/);
  assert.equal((await sync("pair", "", { code })).status, 401);
  assert.equal(
    (await sync("vaults/" + owner.vault + "/blobs", device.token)).status,
    404,
  );
  const vaultPath = "vaults/" + second.vault + "/blobs";
  assert.equal((await sync(vaultPath, device.token)).status, 200);
  const read = await (
    await admin(
      "tokens",
      { scope: "vault:" + second.vault + ":read-ciphertext", days: 30 },
      cookie,
    )
  ).json();
  assert.equal((await sync(vaultPath, read.token)).status, 200);
  assert.equal((await sync("devices/me/rotate", read.token, {})).status, 403);
  // A read-ciphertext token authenticates as a device: it must never write.
  const readMe = await (await sync("devices/me", read.token)).json();
  assert.equal(
    (
      await fetch(
        "http://127.0.0.1:" +
          server.port +
          "/v1/vaults/" +
          second.vault +
          "/blobs/device-" +
          readMe.id +
          ".json",
        {
          method: "PUT",
          body: "x",
          headers: { ...bearer(read.token), "If-None-Match": "*" },
        },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await sync("vaults/" + second.vault + "/leases", read.token, {
        name: "x",
      })
    ).status,
    403,
  );
  const service = await cli("token", "create", "server:read", "90");
  assert.equal((await sync(vaultPath, service.token)).status, 403);
  assert.equal(
    (await admin("status", undefined, "", bearer(service.token))).status,
    200,
  );
  assert.equal(
    (await admin("tokens", {}, "", bearer(service.token))).status,
    403,
  );
  const newService = await cli("token", "rotate", service.id);
  assert.equal(
    (await admin("status", undefined, "", bearer(service.token))).status,
    401,
  );
  await cli("token", "revoke", newService.id);
  assert.equal(
    (await admin("status", undefined, "", bearer(newService.token))).status,
    401,
  );
  const next = await (await sync("devices/me/rotate", device.token, {})).json();
  assert.equal((await sync("devices/me", device.token)).status, 200);
  let now = Date.now() + 301000;
  server.store.now = () => now;
  assert.equal((await sync("devices/me", device.token)).status, 401);
  assert.equal((await sync("devices/me", next.token)).status, 200);
  const expired = await cli("device", "pair", owner.vault);
  now += 601000;
  assert.equal((await sync("pair", "", { code: expired.code })).status, 401);
  await cli("device", "revoke", device.device);
  assert.equal((await sync("devices/me", next.token)).status, 401);
  const member = await admin(
    "users/update",
    { user: second.id, disabled: true, quota: 100 },
    cookie,
  );
  assert.equal(member.status, 200);
  assert.equal((await admin("me", undefined, reader)).status, 401);
  const audit = await (await admin("audit", undefined, cookie)).text();
  assert.match(audit, /device.paired/);
  assert.match(audit, /device.revoked/);
  assert.match(audit, /user.changed/);
  const listings = JSON.stringify([
    await cli("device", "list"),
    await cli("token", "list"),
    await cli("user", "list"),
  ]);
  const raw = ["notible-server.db", "notible-server.db-wal"]
    .map((f) => readFileSync(join(c.data, f)).toString("latin1"))
    .join("");
  const output =
    logs.filter((l) => !l.includes("setup_code")).join("") +
    audit +
    listings +
    raw;
  for (const secret of [
    password,
    setup,
    code,
    next.token,
    read.token,
    device.token,
    service.token,
    owner.recovery[0],
    cookie.split("=")[1],
  ])
    assert(!output.includes(secret));
  assert.equal((await admin("logout", {}, cookie)).status, 200);
  assert.equal((await admin("me", undefined, cookie)).status, 401);
  now += 31 * day;
  assert.equal((await sync(vaultPath, read.token)).status, 401);
});
test("TOTP, session idle and absolute expiry, recovery replay, lockout and CLI reset", async (t) => {
  const c = profile();
  const file = join(c.data, "key");
  writeFileSync(file, randomBytes(32).toString("hex"));
  const db = new Store({ ...c, atRest: true, atRestKeyFile: file });
  t.after(() => {
    db.close();
    rmSync(c.data, { recursive: true, force: true });
  });
  const a = new Accounts(db);
  const username = "Test";
  let now = Date.now();
  db.now = () => now;
  const user = await a.create(username, password, "cli", true);
  await a.passwords.tune();
  assert.match(
    db.one("SELECT password FROM accounts").password,
    /^\$argon2id\$v=19\$m=65536,t=[3-9],p=1\$/,
  );
  const session = await a.login({ username, password });
  const totp = otp();
  const current = () => totp.generate({ timestamp: now });
  const recovery = a.enroll(
    a.session(session),
    totp.secret.base32,
    current(),
  ).recovery;
  // Assert only booleans and status, never include recovery material in diagnostics.
  assert(user.recovery.every((code) => !db.one("SELECT 1 FROM recovery WHERE hash=?", digest(code))));
  await assert.rejects(a.login({ username, password: "", recovery: user.recovery[0] }));
  assert.notEqual(db.one("SELECT totp FROM accounts").totp, totp.secret.base32);
  assert.throws(() => a.session(session));
  await assert.rejects(a.login({ username, password, totp: current() }));
  now += 30000;
  const cookie = await a.login({ username, password, totp: current() });
  assert.equal(a.session(cookie).id, user.id);
  await assert.rejects(a.login({ username, password, totp: current() }));
  now += day / 2;
  assert.throws(() => a.session(cookie));
  const reset = await a.login({
    username,
    password: "",
    recovery: recovery[0],
  });
  await assert.rejects(
    a.login({ username, password: "", recovery: recovery[0] }),
  );
  for (let i = 1; i <= 16; i++) {
    now += (day / 24) * 10;
    a.session(reset);
  }
  now += (day / 24) * 8;
  assert.throws(() => a.session(reset));
  for (let i = 0; i < 5; i++)
    await assert.rejects(a.login({ username, password: "wrong" }));
  await assert.rejects(a.login({ username, password, totp: current() }));
  now += 15 * 60000;
  const valid = await a.login({ username, password, totp: current() });
  const pass = random();
  await execute(db.c, ["admin", "reset-password"], {
    NOTIBLE_ADMIN_PASSWORD: pass,
  });
  assert.throws(() => a.session(valid));
  await assert.rejects(a.login({ username, password }));
  assert.equal(
    a.session(await a.login({ username, password: pass })).id,
    user.id,
  );
  assert(a.events().some((v) => v.event === "password.reset"));
});
test("CLI creates owner via file, pairs live, lists history, rolls back, backs up and revokes all", async (t) => {
  const c = profile(),
    file = join(c.data, "admin-secret");
  writeFileSync(file, password + "\n");
  const cli = (...args: string[]) =>
    execute(c, args, {
      NOTIBLE_ADMIN_PASSWORD_FILE: file,
      NOTIBLE_ADMIN_PASSWORD: "ignored",
    }) as Promise<any>;
  const owner = await cli("admin", "set-password", "owner");
  const server = await start({ ...c, logLevel: "error" }, undefined, {});
  t.after(async () => {
    await server.stop();
    rmSync(c.data, { recursive: true, force: true });
  });
  assert((await cli("status")).ready);
  const pair = await cli("device", "pair", owner.vault);
  const base = "http://127.0.0.1:" + server.port + "/v1/";
  const device = await (
    await fetch(base + "pair", { method: "POST", body: JSON.stringify(pair) })
  ).status;
  assert.equal(device, 400);
  const d = await (
    await fetch(base + "pair", {
      method: "POST",
      body: JSON.stringify({ code: pair.code }),
    })
  ).json();
  const name = "device-" + d.device + ".json";
  const path = base + "vaults/" + owner.vault + "/blobs/" + name;
  const headers = bearer(d.token);
  const put = (value: string, rev?: string) =>
    fetch(path, {
      method: "PUT",
      body: value,
      headers: { ...headers, [rev ? "If-Match" : "If-None-Match"]: rev ?? "*" },
    });
  const original = random(),
    first = await (await put(original)).json();
  assert.equal((await put(random(), first.revision)).status, 200);
  assert.equal(
    (await cli("history", owner.vault, name))[0].revision,
    first.revision,
  );
  await cli("restore", owner.vault, name, first.revision);
  const rolled = new Store({ ...c }, true);
  try {
    const event = rolled.one(
      "SELECT detail FROM audit WHERE event='blob.restored' ORDER BY seq DESC",
    );
    assert.deepEqual(JSON.parse(event.detail), {
      vault: owner.vault,
      name,
      revision: first.revision,
    });
  } finally {
    rolled.close();
  }
  assert.equal(await (await fetch(path, { headers })).text(), original);
  const { dir } = await cli("backup", join(c.data, "copies"));
  assert(existsSync(join(dir, "COMPLETE")));
  const copy = new Store({ ...c, data: dir });
  try {
    assert.equal(copy.head(owner.vault, name)?.seq, 3);
  } finally {
    copy.close();
  }
  await cli("device", "revoke-all", owner.id);
  assert.equal((await fetch(path, { headers })).status, 401);
});
test("trusted proxy chain and IP buckets, onboarding binding, setup password recovery and audit", async (t) => {
  const unsafe = profile();
  await assert.rejects(
    start({ ...unsafe, host: "0.0.0.0", tls: "self-signed" }, undefined, {}),
    /Onboarding/,
  );
  rmSync(unsafe.data, { recursive: true, force: true });
  const { sync, admin, server, c, logs } = await run(
    t,
    { NOTIBLE_ADMIN_PASSWORD: password },
    { behindProxy: true, trustedProxies: "127.0.0.1,10.10.0.0/16" },
  );
  const proxy = {
    "X-Forwarded-For": "203.0.113.1, 10.10.1.1",
    "X-Forwarded-Proto": "https",
  };
  const lan = { ...proxy, "X-Forwarded-For": "192.168.10.1" };
  assert(!logs.some((x) => x.includes("setup_code")));
  assert.equal((await sync("info")).status, 403);
  assert.equal((await admin("login", {}, "", proxy)).status, 403);
  const request = (ip: string, xff: string) =>
    ({
      socket: { remoteAddress: ip },
      headers: { "x-forwarded-for": xff, "x-forwarded-proto": "https" },
    }) as any;
  assert.throws(() => addresses(c)(request("10.9.0.1", "127.0.0.1")));
  assert.equal(
    addresses({ ...c, behindProxy: false, trustedProxies: "" })(
      request("192.168.1.7", "127.0.0.1"),
    ),
    "192.168.1.7",
  );
  for (let i = 0; i < 10; i++)
    assert.equal(
      (
        await sync(
          "pair",
          "",
          { code: "bad" },
          {
            ...proxy,
            "X-Forwarded-For": "10.0.0." + i + ", 203.0.113.1, 10.10.1.1",
          },
        )
      ).status,
      401,
    );
  assert.equal((await sync("pair", "", { code: "bad" }, proxy)).status, 429);
  assert.equal((await sync("pair", "", { code: "bad" }, lan)).status, 401);
  const login = await admin("login", { username: "owner", password }, "", lan);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const sheet = await (await admin("recovery", {}, cookie, lan)).json();
  assert.equal(sheet.recovery.length, 10);
  assert.equal(
    (await admin("password", { password: random() }, cookie, lan)).status,
    403,
  );
  const recover = await admin(
    "login",
    { username: "owner", recovery: sheet.recovery[0] },
    "",
    lan,
  );
  const sid = recover.headers.get("set-cookie")!.split(";")[0];
  const newPassword = random();
  assert.equal(
    (await admin("password", { password: newPassword }, sid, lan)).status,
    200,
  );
  assert.equal((await admin("me", undefined, sid, lan)).status, 401);
  const login2 = await admin(
    "login",
    { username: "owner", password: newPassword },
    "",
    lan,
  );
  const sid2 = login2.headers.get("set-cookie")!.split(";")[0];
  const totp = await (await admin("totp/start", {}, sid2, lan)).json();
  const token = otp(totp.secret).generate();
  assert.equal(
    (
      await admin(
        "totp/confirm",
        { secret: totp.secret, code: token },
        sid2,
        lan,
      )
    ).status,
    200,
  );
  const accounts = new Accounts(server.store);
  c.days = 14;
  accounts.settings();
  assert(
    accounts
      .events()
      .some((e) => e.event === "setting.changed" && e.detail.previous === 30),
  );
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await admin("login", { username: "absent", password: "bad" }, "", lan))
        .status,
      401,
    );
  assert.equal(
    (await admin("login", { username: "absent", password: "bad" }, "", lan))
      .status,
    429,
  );
});
test("device expiry slides, API expiry is fixed, disabled accounts lose outstanding codes and devices", async (t) => {
  const c = profile(),
    db = new Store(c),
    a = new Accounts(db);
  t.after(() => {
    db.close();
    rmSync(c.data, { recursive: true, force: true });
  });
  let now = Date.now();
  db.now = () => now;
  const owner = await a.create("owner", password, "cli", true);
  const user = await a.create("member", random(), owner.id);
  const first = await a.pair(a.issuePair(owner.id, user.vault).code);
  const second = await a.pair(a.issuePair(owner.id, user.vault).code);
  const admin = a.api(owner.id, "server:admin", 365);
  now += 179 * day;
  a.authenticate(first.token);
  now += 2 * day;
  assert.throws(() => a.authenticate(second.token));
  a.authenticate(first.token);
  const unused = a.issuePair(user.id, user.vault);
  const reader = a.api(owner.id, "vault:" + user.vault + ":read-ciphertext", 0);
  a.authenticate(reader.token);
  a.manage(owner.id, user.id, true, 10);
  assert.throws(() => a.authenticate(first.token));
  assert.throws(() => a.authenticate(reader.token));
  await assert.rejects(a.pair(unused.code));
  a.manage(owner.id, user.id, false, 10);
  assert.throws(() => a.authenticate(first.token));
  now += 185 * day;
  assert.throws(() => a.credential(admin.token));
  a.prune();
  assert(!a.events().some((e) => e.event === "owner.created"));
});
import { request } from "node:https";
import { spawnSync } from "node:child_process";

test("HTTPS admin login, scoped management, device quota and live CLI process", async (t) => {
  const c = {
    ...profile(),
    domain: "127.0.0.1",
    tls: "self-signed",
    logLevel: "error",
  };
  const app = await start(c, undefined, { NOTIBLE_ADMIN_PASSWORD: password });
  t.after(async () => {
    await app.stop();
    rmSync(c.data, { recursive: true, force: true });
  });
  const ca = JSON.parse(
    readFileSync(join(c.data, "tls", "self-signed.json"), "utf8"),
  ).cert;
  async function send(
    path: string,
    body?: object,
    headers: Record<string, string> = {},
    sync = false,
    method = body ? "POST" : "GET",
  ) {
    const content = body ? JSON.stringify(body) : "";
    return new Promise<{ status: number; value: any; cookie: string }>(
      (ok, fail) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            ca,
            agent: false,
            port: sync ? app.port : app.adminPort,
            path,
            method,
            headers: {
              "X-Notible-Admin": "1",
              "Content-Length": Buffer.byteLength(content),
              ...headers,
            },
          },
          (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (s) => (text += s));
            res.on("end", () =>
              ok({
                status: res.statusCode!,
                value: JSON.parse(text),
                cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
              }),
            );
          },
        );
        req.on("error", fail);
        req.end(content);
      },
    );
  }
  const base = "/admin/api/";
  const { cookie } = await send(base + "login", {
    username: "owner",
    password,
  });
  assert(cookie);
  const token = (
    await send(base + "tokens", { scope: "server:admin", days: 0 }, { cookie })
  ).value;
  const h = bearer(token.token);
  const mcp = bearer(
    (await send(base + "tokens", { scope: "server:mcp", days: 30 }, { cookie }))
      .value.token,
  );
  for (const action of [
    "tokens",
    "pair",
    "devices/revoke-all",
    "backups/restore",
    "storage",
    "backups/reclaim",
    "updates/install",
    "users",
  ]) {
    assert.equal((await send(base + action, {}, mcp)).status, 403);
  }
  for (const action of ["users", "tokens", "audit", "backups"]) {
    assert.equal((await send(base + action, undefined, mcp)).status, 403);
  }
  assert.equal(
    (await send(base + "status", undefined, { ...h, "X-Notible-MCP": "1" }))
      .status,
    403,
  );
  assert.equal(
    (await send("/v1/vaults/v/blobs", undefined, mcp, true)).status,
    403,
  );
  const member = (
    await send(base + "users", { username: "Sam", password: random() }, h)
  ).value;
  assert.equal(
    (
      await send(
        base + "users/update",
        { user: member.id, disabled: false, quota: 2 },
        h,
      )
    ).status,
    200,
  );
  const code = (await send(base + "pair", { vault: member.vault }, h)).value
    .code;
  const pair = await Promise.all([
    send("/v1/pair", { code }, {}, true),
    send("/v1/pair", { code }, {}, true),
  ]);
  assert.deepEqual(pair.map((p) => p.status).sort(), [200, 401]);
  const d = pair.find((p) => p.status === 200)!.value;
  const vault =
    "/v1/vaults/" + member.vault + "/blobs/device-" + d.device + ".json";
  assert.equal(
    (
      await send(
        vault,
        { opaque: random() },
        { ...bearer(d.token), "If-None-Match": "*" },
        true,
        "PUT",
      )
    ).status,
    507,
  );
  assert.equal((await send(base + "devices", undefined, h)).value.length, 1);
  assert.equal(
    (await send(base + "devices/revoke", { id: d.device }, h)).status,
    200,
  );
  assert.equal(
    (await send(base + "devices/revoke-all", { user: member.id }, h)).status,
    200,
  );
  const rotated = (
    await send(base + "tokens/rotate", { id: token.id }, { cookie })
  ).value;
  assert.equal((await send(base + "tokens", undefined, h)).status, 401);
  assert.equal(
    (await send(base + "tokens", undefined, bearer(rotated.token))).status,
    200,
  );
  assert.equal(
    (await send(base + "tokens/revoke", { id: rotated.id }, { cookie })).status,
    200,
  );
  const status = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../src/cli.ts"), "status"],
    { env: { ...process.env, NOTIBLE_DATA: c.data }, encoding: "utf8" },
  );
  assert.equal(status.status, 0);
  assert.equal(JSON.parse(status.stdout).onboarded, true);
});

test("proxy config and non-LAN administration fail closed", () => {
  const settings = config(
    { NOTIBLE_BEHIND_PROXY: "1", NOTIBLE_TRUSTED_PROXIES: "127.0.0.1" },
    temporaryPath(),
  );
  assert(settings.behindProxy);
  assert.throws(() => addresses({ ...settings, adminHost: "0.0.0.0" }));
  assert.throws(() => addresses({ ...settings, trustedProxies: "0.0.0.0/0" }));
  assert.throws(() => addresses({ ...settings, trustedProxies: "" }));
  function temporaryPath() {
    return join(import.meta.dirname, "not-a-secret-dir");
  }
});
test("the admin panel answers a Tailscale address as LAN", async () => {
  const { local } = await import("../src/network.ts");
  assert.equal(local("100.101.102.103"), true);
  assert.equal(local("8.8.8.8"), false);
});
