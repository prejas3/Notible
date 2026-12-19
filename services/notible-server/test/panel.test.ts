import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { rmSync, readFileSync } from "node:fs";
import { temporary } from "./fixture.ts";
import { start } from "../src/server.ts";
import { Accounts } from "../src/accounts.ts";
import { defaults } from "../src/config.ts";
import { checkRelease, lastCheck } from "../src/panel.ts";
import { random } from "../src/password.ts";
import { remaining, alerts } from "../panel/setup.ts";

test("owner setup follows current state and clears completed hints", () => {
  const fresh = { mfa: false, saved: false, paired: false, backup: false, tested: false };
  assert.equal(remaining(fresh).length, 6);
  const done = { mfa: true, saved: true, plan: "lan", paired: true, backup: true, tested: true };
  assert.deepEqual(remaining(done), []);
  assert.deepEqual(remaining({ ...done, tested: false }).map(s => s.page), ["Backups"]);
  assert.equal(remaining({ ...done, saved: false })[0].confirm, true);
  const update = { available: true, important: false, latest: "1.2.0" };
  assert.match(alerts(null, update)[0].text, /Optional/);
  const hints = alerts("2026-01-05", { ...update, important: true, security: "1.1.0" }, Date.parse("2026-01-01"));
  assert.equal(hints[0].page, "Exposure");
  assert.match(hints[1].text, /security fixes in Server 1.1.0/);
  assert.deepEqual(alerts("2026-06-01", { ...update, available: false }, Date.parse("2026-01-01")), []);
});

test("owner routes enforce session, CSRF, locks and audited atomic settings", async (t) => {
  const data = temporary(),
    password = random();
  const app = await start(
    {
      ...defaults,
      data,
      backupDir: join(data, "backup"),
      tls: "off",
      port: 0,
      adminPort: 0,
      locked: { port: "environment", dnsTokenFile: "secret" },
      dnsTokenFile: "private-filename",
      mdns: false,
      backupTime: "off",
    },
    undefined,
    { NOTIBLE_ADMIN_PASSWORD: password },
  );
  t.after(async () => {
    await app.stop();
    rmSync(data, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + app.adminPort;
  let cookie = "";
  const api = (path: string, body?: object, headers = {}) =>
    fetch(base + "/admin/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, "X-Notible-Admin": "1", ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  for (const path of ["overview", "history", "events", "logs", "settings"])
    assert.equal((await api(path)).status, 401);
  assert.equal(
    (await fetch("http://127.0.0.1:" + app.port + "/panel.js")).status,
    401,
  );
  const login = await api("login", { username: "owner", password });
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  const a = new Accounts(app.store);
  const overview = async () => (await api("overview")).json();
  const initial = await overview();
  assert.equal((await api("checklist", { plan: "public-admin" })).status, 400);
  assert.equal((await api("checklist", { plan: "serve" })).status, 200);
  assert.equal((await api("checklist", { codes: initial.codes })).status, 200);
  assert.equal((await overview()).codes, "saved");
  assert.equal((await api("recovery", {})).status, 200);
  assert.notEqual((await overview()).codes, "saved");
  assert.equal((await api("checklist", { codes: initial.codes })).status, 409);
  assert.equal((await overview()).plan, "serve");
  assert.equal(
    app.store.one(
      "SELECT count(*) n FROM throttles WHERE bucket LIKE 'login:%'",
    ).n,
    0,
  );
  await t.test("the last recovery login requires a new sheet before acknowledgement", async () => {
    const { recovery } = await (await api("recovery", {})).json();
    const sheet = (await overview()).codes;
    assert.equal((await api("checklist", { codes: sheet })).status, 200);
    for (const code of recovery) {
      assert.equal((await overview()).codes, "saved");
      const response = await api("login", { username: "owner", recovery: code });
      assert.equal(response.status, 200);
      cookie = response.headers.get("set-cookie")!.split(";")[0];
    }
    const { codes } = await overview();
    assert.equal(codes, null);
    const steps = remaining({ mfa: true, saved: false, exhausted: codes === null,
      plan: "serve", paired: true, backup: true, tested: true });
    assert.equal(steps[0].title, "Generate new recovery codes");
    assert.ok(!steps[0].confirm);
    for (const stale of [sheet, "saved", null])
      assert.equal((await api("checklist", { codes: stale })).status, 409);
    assert.equal((await api("recovery", {})).status, 200);
    assert.equal((await api("checklist", { codes: (await overview()).codes })).status, 200);
    assert.equal((await overview()).codes, "saved");
  });
  const fakeRegistry: typeof fetch = async (url, options) => {
    assert.equal(options?.redirect, "error");
    return Response.json(
      String(url).includes("/token?")
        ? { token: "temporary" }
        : { tags: ["edge", "v1.9", "v1.10.2", "2.0-beta"] },
    );
  };
  await checkRelease(a, a.users()[0].id, fakeRegistry);
  assert.equal(lastCheck(a).latest, "1.10.2");
  assert(lastCheck(a).available);
  assert.equal(lastCheck(a).important, false);
  await checkRelease(a, a.users()[0].id, async (url) =>
    Response.json(String(url).includes("/token?")
      ? { token: "temporary" }
      : { tags: ["1.10.2", "1.9.1", "security-1.9.1", "security-8.0.0"] }),
  );
  assert.equal(lastCheck(a).security, "1.9.1");
  assert.equal(lastCheck(a).important, true);
  const endpoint = "https://ghcr.io/v2/prejas3/notible-server/tags/list";
  await checkRelease(a, a.users()[0].id, async (url) => {
    if (String(url).includes("/token?")) return Response.json({ token: "temporary" });
    if (String(url) === endpoint)
      return Response.json({ tags: ["1.0.0", "1.0.1"] }, {
        headers: { Link: '<?last=1.0.1>; rel="next"' },
      });
    assert.equal(String(url), endpoint + "?last=1.0.1");
    return Response.json({ tags: ["1.1.0", "security-1.0.1"] });
  });
  assert.equal(lastCheck(a).latest, "1.1.0");
  assert.equal(lastCheck(a).security, "1.0.1");
  assert.equal(lastCheck(a).important, true);
  for (const next of ["https://example.com/tags", endpoint + "?loop=1"]) {
    let pages = 0;
    await assert.rejects(checkRelease(a, a.users()[0].id, async (url) => {
      if (String(url).includes("/token?")) return Response.json({ token: "temporary" });
      pages++;
      return Response.json({ tags: ["2.0.0"] }, {
        headers: { Link: '<' + next + '>; rel="next"' },
      });
    }), /Could not read stable tags/);
    assert.equal(pages, next.startsWith(endpoint) ? 20 : 1);
    assert.equal(lastCheck(a).latest, "1.1.0");
  }
  assert(!JSON.stringify(a.events()).includes("temporary"));
  const admin = a.api(a.users()[0].id, "server:admin", 30);
  assert.equal(
    (
      await api("settings", undefined, {
        Authorization: "Bearer " + admin.token,
      })
    ).status,
    403,
  );
  assert.equal(
    (await api("settings", {}, { "X-Notible-Admin": "" })).status,
    403,
  );
  assert.equal(
    (await api("settings", {}, { Origin: "https://other.invalid" })).status,
    403,
  );
  const settings = await (await api("settings")).json();
  assert(!JSON.stringify(settings).includes("private-filename"));
  const save = (changes: object) =>
    api("settings", { revision: settings.revision, changes });
  for (const changes of [
    { port: 4000 },
    { storageTargets: "/" },
    { dnsTokenFile: "/tmp/other" },
    { unknown: 1 },
  ])
    assert.equal((await save(changes)).status, 403);
  assert.equal((await save({ days: 0 })).status, 400);
  assert.equal((await save({ days: 18 })).status, 200);
  assert.equal((await save({ days: 19 })).status, 409);
  assert.match(
    readFileSync(join(data, "config.toml"), "utf8"),
    /days\s*=\s*18/,
  );
  assert.equal(app.store.c.days, defaults.days);
  const events = a.events().filter((e) => e.event === "setting.saved");
  assert.equal(events.length, 1);
  assert.equal(events[0].actor, a.users()[0].id);
  assert.equal(events[0].detail.previous, defaults.days);
  assert.equal((await api("history/restore", { name: "media/a" })).status, 400);
  const member = await a.create("member", random(), "test");
  const password2 = random();
  assert.equal(
    (await api("users/reset", { id: member.id, password: password2 })).status,
    200,
  );
  const memberCookie =
    "__Host-notible=" +
    (await a.login({ username: "member", password: password2 }));
  assert.equal(
    (await api("overview", undefined, { cookie: memberCookie })).status,
    403,
  );
  assert.equal(
    (await api("password/change", { current: "bad", password: random() }))
      .status,
    403,
  );
  assert.equal(
    (await api("password/change", { current: password, password: random() }))
      .status,
    200,
  );
  assert.equal((await api("me")).status, 401);
});
