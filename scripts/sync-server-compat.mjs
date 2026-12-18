// Release gate. Run on a disposable Linux Docker host with two local images.
// Exercise the shipped plugin against real HTTPS, substituting only Core IPC.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ServerRemote, canInvite, protocolProblem, seal, unseal } from "../plugins/notible-sync/main.js";

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
const [oldest, newest] = process.argv.slice(2);
assert(oldest && newest, "Usage: node scripts/sync-server-compat.mjs OLDEST_IMAGE NEWEST_IMAGE");
const ids = [oldest, newest].map(image => docker("image", "inspect", "-f", "{{.Id}}", image));
assert.notEqual(ids[0], ids[1], "Select distinct server builds");

async function verify(image, latest) {
  const dir = mkdtempSync(join(tmpdir(), "notible-compat-"));
  const file = join(dir, "owner");
  let id;
  try {
    writeFileSync(file, randomBytes(32).toString("hex"));
    chmodSync(file, 0o444); // private parent, container uid 10001
    id = docker("run", "-d", "--pull=never", "-p", "127.0.0.1::7443",
      "-e", "NOTIBLE_DOMAIN=127.0.0.1", "-e", "NOTIBLE_MDNS=false",
      "-e", "NOTIBLE_ADMIN_PASSWORD_FILE=/run/owner", "-v", file + ":/run/owner:ro", image);
    const port = Number(docker("port", id, "7443/tcp").split(":").at(-1));
    for (let i = 0; i < 75; i++) {
      const status = docker("inspect", "-f", "{{.State.Health.Status}}", id);
      if (status === "healthy") break;
      assert(i < 74 && status === "starting", "server did not become healthy");
      await sleep(1000);
    }
    const inside = (...args) => docker("exec", id, ...args);
    const ca = inside("node", "-e", 'process.stdout.write(JSON.parse(require("fs").readFileSync("/data/tls/self-signed.json")).cert)');
    let token;
    const call = (method, path, body, revision) => new Promise((resolve, reject) => {
      const headers = { "X-Notible-Protocol": "1" };
      if (token) headers.Authorization = "Bearer " + token;
      if (body) {
        headers["Content-Length"] = body.length;
        headers["Content-Type"] = method === "PUT" ? "application/octet-stream" : "application/json";
      }
      if (revision) headers[revision === "*" ? "If-None-Match" : "If-Match"] = revision;
      const req = request({ host: "127.0.0.1", port, ca, method, path, headers, agent: false }, res => {
        const chunks = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => resolve({
          status: res.statusCode, revision: res.headers.etag, data: Buffer.concat(chunks).toString("base64"),
        }));
      });
      req.on("error", reject);
      req.setTimeout(15000, () => req.destroy(new Error("request timed out")));
      req.end(body);
    });
    const json = (response, status) => {
      assert.equal(response.status, status);
      return JSON.parse(Buffer.from(response.data, "base64").toString());
    };
    const info = json(await call("GET", "/v1/info"), 200);
    assert.equal(protocolProblem(info), null);
    assert(info.onboarded);
    if (latest) assert(canInvite(info), "latest build must advertise device-invite");
    if (info.version === "0.1.0") assert(!canInvite(info), "legacy discovery must disable invitations");
    const cli = (...args) => JSON.parse(inside("notible-server", ...args));
    const vault = cli("user", "list")[0].vaults[0];
    const { code } = cli("device", "pair", vault);
    const paired = json(await call("POST", "/v1/pair", Buffer.from(JSON.stringify({ code, name: "Compatibility" }))), 200);
    token = paired.token;
    const remote = new ServerRemote({
      request: (_id, method, path, data, revision) =>
        call(method, "/v1/vaults/" + vault + "/" + path, data && Buffer.from(data, "base64"), revision),
    }, { id: "fixture", device: paired.device });
    const key = randomBytes(32);
    const payload = { v: 1, deviceId: paired.device, writtenAt: Date.now(), objects: [],
      relations: [], tombstones: [], relationTombstones: [] };
    const name = remote.ownName();
    await remote.upload(name, await seal(key, payload));
    assert((await remote.list()).some(entry => entry.name === name));
    assert.deepEqual(await unseal(key, await remote.download(name)), payload);
    assert((await remote.changes(0, 0)).items.some(item => item.name === name));
    if (canInvite(info)) assert.equal((await call("POST", "/v1/devices/me/pair", Buffer.alloc(0))).status, 201);
    assert.equal((await call("DELETE", "/v1/devices/me")).status, 200);
    await assert.rejects(remote.list(), { code: "revoked" });
    console.log(latest ? "newest" : "oldest", image, info.version, "sync passed, invite", canInvite(info));
    return info.version;
  } finally {
    try { if (id) docker("rm", "-fv", id); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
}

const floor = await verify(ids[0], false);
const current = await verify(ids[1], true);
assert.notEqual(floor, current, "Expected two server versions");
