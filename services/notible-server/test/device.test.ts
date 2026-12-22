// NO-383: what the app needs from a paired device's side, and mDNS discovery.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync, rmSync } from "node:fs";
import { createSocket } from "node:dgram";
import { temporary } from "./fixture.ts";
import { start } from "../src/server.ts";
import { defaults, type Settings } from "../src/config.ts";
import { execute } from "../src/cli.ts";
import { random } from "../src/password.ts";
import { SERVICE, advertise, label, lanAddresses, parseQuery, respond } from "../src/mdns.ts";

const password = random();

test("a device reads its name, adds a device and removes itself", async (t) => {
  const c: Settings = { ...defaults, data: temporary(), locked: {}, port: 0, adminPort: 0, tls: "off", logLevel: "error" };
  const file = join(c.data, "admin-secret");
  writeFileSync(file, password + "\n");
  const cli = (...args: string[]) => execute(c, args, { NOTIBLE_ADMIN_PASSWORD_FILE: file }) as Promise<any>;
  const owner = await cli("admin", "set-password", "owner");
  const server = await start(c, undefined, {});
  t.after(async () => {
    await server.stop();
    rmSync(c.data, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.port + "/v1/";
  const call = (path: string, token: string, method = "GET", body?: object) =>
    fetch(base + path, {
      method,
      headers: { Authorization: "Bearer " + token },
      body: body ? JSON.stringify(body) : undefined,
    });
  const pair = async (code: string, name: string) =>
    (await fetch(base + "pair", { method: "POST", body: JSON.stringify({ code, name }) })).json();

  const first = await pair((await cli("device", "pair", owner.vault)).code, "Laptop");
  assert.deepEqual(await (await call("devices/me", first.token)).json(), {
    id: first.device,
    vault: owner.vault,
    name: "Laptop",
  });

  // "Add a device": a one-time code for the device's own vault.
  const invite = await call("devices/me/pair", first.token, "POST");
  assert.equal(invite.status, 201);
  const code = await invite.json();
  assert.equal(code.vault, owner.vault);
  assert.match(code.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const second = await pair(code.code.toLowerCase().replace("-", ""), "Phone");
  assert.equal(second.vault, owner.vault);
  assert.equal((await fetch(base + "pair", { method: "POST", body: JSON.stringify({ code: code.code }) })).status, 401);
  for (let i = 0; i < 5; i++) await call("devices/me/pair", second.token, "POST");
  assert.equal((await call("devices/me/pair", second.token, "POST")).status, 429);

  // A read-only script token can neither add devices nor leave.
  const reader = await cli("token", "create", "vault:" + owner.vault + ":read-ciphertext", "30");
  assert.equal((await call("devices/me/pair", reader.token, "POST")).status, 403);
  assert.equal((await call("devices/me", reader.token, "DELETE")).status, 403);

  // Disconnect: the device removes itself and its token stops at once,
  // with the reason the app shows.
  assert.deepEqual(await (await call("devices/me", second.token, "DELETE")).json(), { ok: true });
  const gone = await call("vaults/" + owner.vault + "/changes", second.token);
  assert.equal(gone.status, 401);
  assert.deepEqual(await gone.json(), { error: "This device was removed from the server" });
  assert.equal((await call("devices/me", first.token)).status, 200);
});

function query(name: string, type: number, id = 0x1234) {
  const labels = name.split(".").map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(1, 2);
  return Buffer.concat([head, ...labels, Buffer.from([0]), tail]);
}

test("mDNS answers only our service, echoes legacy questions and parses safely", () => {
  const advert = { instance: "Home", host: "notible-nas.local", port: 7443, addresses: ["192.168.1.20"] };
  const q = parseQuery(query(SERVICE, 12))!;
  assert.deepEqual(q.questions, [{ name: SERVICE, type: 12, unicast: false }]);
  const reply = respond(q, advert, true)!;
  assert.equal(reply.readUInt16BE(0), 0x1234);
  assert.equal(reply.readUInt16BE(2), 0x8400);
  assert.deepEqual([4, 6, 8, 10].map((o) => reply.readUInt16BE(o)), [1, 1, 0, 3]);
  assert(reply.includes(Buffer.from([192, 168, 1, 20])));
  assert(reply.includes(Buffer.from("Home")));
  assert.equal(respond(parseQuery(query("_other._tcp.local", 12))!, advert, true), null);
  // Multicast answers carry id 0 and no questions.
  assert.equal(respond(q, advert, false)!.readUInt16BE(0), 0);
  assert.equal(respond(q, advert, false)!.readUInt16BE(4), 0);
  assert.equal(respond(parseQuery(query("notible-nas.local", 1))!, advert, true)!.readUInt16BE(6), 1);
  // Responses, loops and truncation are ignored.
  const response = Buffer.from(reply);
  assert.equal(parseQuery(response), null);
  const loop = Buffer.concat([query(SERVICE, 12).subarray(0, 12), Buffer.from([0xc0, 12, 0, 12, 0, 1])]);
  assert.equal(parseQuery(loop), null);
  assert.equal(parseQuery(query(SERVICE, 12).subarray(0, 20)), null);
  assert.equal(label("a.b\u0000c"), "a b c");
  assert.equal(Buffer.byteLength(label("ż".repeat(40))), 62);
  assert.deepEqual(lanAddresses("8.8.8.8"), []);
  assert.deepEqual(lanAddresses("127.0.0.1"), []);
  assert.deepEqual(lanAddresses("192.168.1.20"), ["192.168.1.20"]);
});

test("mDNS responder answers a legacy query over loopback", async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const failures: string[] = [];
  const responder = advertise({ name: "Loop", port: 7443, addresses: ["127.0.0.1"] }, (e) => failures.push(e), {
    port,
    interfaces: ["127.0.0.1"],
  });
  t.after(() => responder.stop());
  const client = createSocket("udp4");
  t.after(() => client.close());
  await new Promise<void>((ok) => client.bind(0, "127.0.0.1", ok));
  client.setMulticastInterface("127.0.0.1");
  const answer = new Promise<Buffer>((ok) => client.once("message", ok));
  await new Promise((r) => setTimeout(r, 100));
  client.send(query(SERVICE, 12, 0x4242), port, "224.0.0.251");
  const reply = await Promise.race([
    answer,
    new Promise<null>((ok) => setTimeout(() => ok(null), 3000)),
  ]);
  assert.deepEqual(failures, []);
  assert(reply, "no mDNS answer over loopback multicast");
  assert.equal(reply.readUInt16BE(0), 0x4242);
  assert(reply.includes(Buffer.from([127, 0, 0, 1])));
});
