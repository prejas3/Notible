import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:https";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { temporary } from "./fixture.ts";
import { Accounts } from "../src/accounts.ts";
import { Backups } from "../src/backups.ts";
import { defaults } from "../src/config.ts";
import { start } from "../src/server.ts";
import { random } from "../src/password.ts";

test(
  "management MCP over stdio and verified HTTPS",
  { timeout: 30000 },
  async (t) => {
    const data = temporary();
    const server = await start(
      {
        ...defaults,
        data,
        locked: {},
        port: 0,
        adminPort: 0,
        domain: "127.0.0.1",
        backupDir: join(data, "copies"),
        backupTime: "off",
        quotaBytes: 4096,
        tls: "self-signed",
        logLevel: "error",
      },
      undefined,
      { NOTIBLE_ADMIN_PASSWORD: random() },
    );
    t.after(async () => {
      await server.stop();
      rmSync(data, { recursive: true, force: true });
    });
    const a = new Accounts(server.store);
    const owner = a.users()[0];
    const device = await a.pair(
      a.issuePair(owner.id, a.vaults(owner.id)[0]).code,
      "Laptop",
    );
    const token = a.api(owner.id, "server:mcp", 30);
    const ca = join(data, "ca.pem"),
      secret = join(data, "token");
    writeFileSync(
      ca,
      JSON.parse(readFileSync(join(data, "tls", "self-signed.json"), "utf8"))
        .cert,
    );
    writeFileSync(secret, token.token);
    const child = spawn(process.execPath, ["src/mcp.mjs"], {
      cwd: join(import.meta.dirname, ".."),
      windowsHide: true,
      env: {
        ...process.env,
        NOTIBLE_ADMIN_URL: "https://127.0.0.1:" + server.adminPort,
        NOTIBLE_MCP_TOKEN_FILE: secret,
        NOTIBLE_MCP_CA_FILE: ca,
      },
    });
    const closed = once(child, "close");
    t.after(async () => {
      child.stdin.end();
      await closed;
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    let id = 0;
    function send(method: string, params: object = {}) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
      );
      return id;
    }
    async function receive(expected: number) {
      const line = (await lines.next()).value!;
      assert(!line.includes(token.token));
      const reply = JSON.parse(line);
      assert.equal(reply.id, expected);
      return reply;
    }
    const rpc = (method: string, params = {}) => receive(send(method, params));
    const call = async (name: string, args = {}) => {
      const { result } = await rpc("tools/call", { name, arguments: args });
      assert(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    assert(
      (await rpc("initialize", { protocolVersion: "2025-11-25" })).result
        .capabilities.tools,
    );
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    assert.deepEqual(
      (await rpc("tools/list")).result.tools.map(
        (v: { name: string }) => v.name,
      ),
      ["status", "devices", "storage", "check_updates", "revoke", "backup"],
    );
    assert.equal(
      (await rpc("tools/call", { name: "pair" })).error.code,
      -32602,
    );
    assert.equal(
      (
        await rpc("tools/call", {
          name: "backup",
          arguments: { path: "elsewhere" },
        })
      ).error.code,
      -32602,
    );
    const status = await call("status");
    assert(status.ready);
    assert.deepEqual(Object.keys(status).sort(), [
      "backupBusy",
      "lastBackup",
      "ready",
      "version",
    ]);
    const [peer] = await call("devices");
    assert.equal(peer.id, device.device);
    assert.deepEqual(Object.keys(peer).sort(), [
      "id",
      "name",
      "revoked",
      "seen",
    ]);
    const vault = a.vaults(owner.id)[0];
    await new Promise<void>((resolve, reject) => {
      const req = request({
        host: "127.0.0.1", port: server.port, ca: readFileSync(ca),
        method: "PUT", path: `/v1/vaults/${vault}/blobs/device-${peer.id}.json`,
        headers: { Authorization: "Bearer " + device.token, "If-None-Match": "*", "Content-Length": 16 },
      }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else reject(Error("Fixture upload failed: " + res.statusCode));
      });
      req.on("error", reject);
      req.end(Buffer.alloc(16));
    });
    const storage = await call("storage");
    assert.deepEqual(Object.keys(storage).sort(), [
      "backupTime", "blobs", "freeBytes", "largestVaultBytes",
      "maxBlobsPerVault", "quotaBytesPerVault", "usedBytes", "warnings",
    ]);
    assert.equal(storage.usedBytes, 16);
    assert.equal(storage.largestVaultBytes, 16);
    assert.equal(storage.blobs, 1);
    assert.equal(storage.quotaBytesPerVault, 4096);
    assert.equal(storage.backupTime, "off");
    assert(!JSON.stringify(storage).includes(vault));
    assert(!JSON.stringify(storage).includes("copies"));
    for (const name of ["storage", "check_updates"]) {
      const invalid = await rpc("tools/call", { name, arguments: { target: "other" } });
      assert.equal(invalid.error.code, -32602);
    }
    // Keep the bridge and server real. Only GHCR is simulated.
    const registry = t.mock.method(globalThis, "fetch", async (url: string) => {
      if (url.startsWith("https://ghcr.io/token?")) return Response.json({ token: "fixture" });
      assert.equal(url, "https://ghcr.io/v2/prejas3/notible-server/tags/list");
      return Response.json({ tags: ["1.0.1", "security-1.0.1", "1.1.0"] });
    });
    const update = await call("check_updates");
    assert.equal(update.version, status.version);
    assert.equal(update.latest, "1.1.0");
    assert.equal(update.security, "1.0.1");
    assert(update.available && update.important);
    assert.equal(registry.mock.callCount(), 2);
    registry.mock.restore();
    // Hold the real HTTPS request open until the same bridge answers other IDs.
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const save = Backups.prototype.save;
    const held = t.mock.method(Backups.prototype, "save", async function (
      this: Backups, ...args: Parameters<typeof save>
    ) {
      started.resolve();
      await release.promise;
      return save.apply(this, args);
    });
    const backupId = send("tools/call", { name: "backup" });
    const safety = setTimeout(() => release.resolve(), 5000);
    try {
      await started.promise;
      assert.deepEqual((await rpc("ping")).result, {});
      assert((await call("status")).ready);
      const duplicate = await rpc("tools/call", { name: "backup" });
      assert(duplicate.result.isError);
      assert.match(duplicate.result.content[0].text, /already in progress/);
      assert.equal(held.mock.callCount(), 1);
    } finally {
      clearTimeout(safety);
      release.resolve();
    }
    const backup = JSON.parse((await receive(backupId)).result.content[0].text);
    assert(backup.id);
    assert.deepEqual(Object.keys(backup), ["id"]);
    const afterBackup = await call("storage");
    assert.equal(typeof afterBackup.freeBytes.backups, "number");
    assert(afterBackup.warnings.includes("Backups share the data filesystem"));
    assert((await call("revoke", { id: peer.id })).ok);
    assert.throws(() => a.authenticate(device.token));
    const events = server.store.all(
      "SELECT event FROM audit WHERE actor=? ORDER BY seq",
      token.id,
    );
    assert.deepEqual(
      events.map((row) => row.event),
      ["mcp.status", "mcp.devices", "mcp.storage", "release.checked",
        "mcp.status", "backup.created", "mcp.storage", "device.revoked"],
    );
    a.revokeToken(owner.id, token.id);
    assert.equal(
      (await rpc("tools/call", { name: "status" })).result.content[0].text,
      "Admin HTTP 401",
    );
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  },
);
