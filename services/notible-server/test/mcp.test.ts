import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { temporary } from "./fixture.ts";
import { Accounts } from "../src/accounts.ts";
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
    async function rpc(method: string, params: object = {}) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
      );
      const line = (await lines.next()).value!;
      assert(!line.includes(token.token));
      const reply = JSON.parse(line);
      assert.equal(reply.id, id);
      return reply;
    }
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
      ["status", "devices", "revoke", "backup"],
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
    const backup = await call("backup");
    assert(backup.id);
    assert.deepEqual(Object.keys(backup), ["id"]);
    assert((await call("revoke", { id: peer.id })).ok);
    assert.throws(() => a.authenticate(device.token));
    const events = server.store.all(
      "SELECT event FROM audit WHERE actor=? ORDER BY seq",
      token.id,
    );
    assert.deepEqual(
      events.map((row) => row.event),
      ["mcp.status", "mcp.devices", "backup.created", "device.revoked"],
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
