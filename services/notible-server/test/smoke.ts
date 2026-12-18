// NO-381: smoke test for a running container (or any running instance).
//
//   node test/smoke.ts https://127.0.0.1:7443 -- docker exec notible-smoke
//
// Everything after `--` is the prefix that runs a command inside the
// container; the CLI and the HEALTHCHECK script run through it. The server
// must have been started with NOTIBLE_ADMIN_PASSWORD_FILE so that an owner
// exists. The test checks health, info, the non-root user and the
// HEALTHCHECK, then pairs a device with a CLI code and round-trips a blob.
import { request } from "node:https";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const [base, separator, ...exec] = process.argv.slice(2);
const identity = process.env.SMOKE_CLIENT_CERT ? {
  cert: readFileSync(process.env.SMOKE_CLIENT_CERT),
  key: readFileSync(process.env.SMOKE_CLIENT_KEY!),
} : {};
const labName = process.env.SMOKE_SERVER_NAME;
if (!base || separator !== "--" || !exec.length) {
  console.error("Usage: node test/smoke.ts BASE_URL -- EXEC_PREFIX...");
  process.exit(2);
}

function call(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: Buffer,
) {
  return new Promise<{ status: number; body: Buffer; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const url = new URL(path, base);
      const req = request(
        url,
        {
          method,
          // The image's own self-signed certificate; a smoke test, not pairing.
          ...identity,
          servername: labName,
          rejectUnauthorized: !!process.env.SMOKE_CA,
          ca: process.env.SMOKE_CA ? readFileSync(process.env.SMOKE_CA) : undefined,
          agent: false,
          headers: {
            ...(labName ? { Host: labName } : {}),
            "X-Notible-Protocol": "1",
            "User-Agent": "Notible/smoke",
            ...(body ? { "Content-Length": String(body.length) } : {}),
            ...headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({ status: res.statusCode!, body: Buffer.concat(chunks), headers: res.headers }),
          );
        },
      );
      req.on("error", reject);
      req.end(body);
    },
  );
}
const inside = (...args: string[]) =>
  execFileSync(exec[0], [...exec.slice(1), ...args], { encoding: "utf8" }).trim();
const step = (name: string) => console.log("ok -", name);

// 1. Ready within a minute (first start tunes argon2 and makes a certificate).
let health = 0;
for (let i = 0; i < 60 && health !== 200; i++) {
  health = await call("GET", "/health").then((r) => r.status, () => 0);
  if (health !== 200) await new Promise((r) => setTimeout(r, 1000));
}
assert.equal(health, 200, "health never became ready");
step("GET /health is 200");

const info = JSON.parse((await call("GET", "/v1/info")).body.toString());
assert.equal(info.protocol.max >= 1, true);
assert.equal(info.onboarded, true, "start the container with NOTIBLE_ADMIN_PASSWORD_FILE");
step(`GET /v1/info: ${info.name} ${info.version}, onboarded`);

// 2. The process runs as the image's service user and the HEALTHCHECK passes.
// SMOKE_UID: only for a rootless rootfs run that cannot map uid 10001.
const uid = process.env.SMOKE_UID ?? "10001";
assert.equal(inside("id", "-u"), uid);
step("runs as uid " + uid);
inside("node", "/app/src/healthcheck.ts");
step("HEALTHCHECK script exits 0");

// 3. Pair through a CLI code, then write, list and read back a blob.
const users = JSON.parse(inside("notible-server", "user", "list"));
const vault = users[0].vaults[0];
assert.ok(vault, "the owner has a vault");
const { code } = JSON.parse(inside("notible-server", "device", "pair", vault));
const pairing = await call("POST", "/v1/pair", { "Content-Type": "application/json" },
  Buffer.from(JSON.stringify({ code, name: "Smoke test" })));
assert.equal(pairing.status, 200, pairing.body.toString());
const paired = JSON.parse(pairing.body.toString());
const auth = { Authorization: "Bearer " + paired.token };
step("paired a device with a CLI code");

const name = `device-${paired.device}.json`;
const bytes = randomBytes(4096);
const put = await call("PUT", `/v1/vaults/${vault}/blobs/${name}`, { ...auth, "If-None-Match": "*" }, bytes);
assert.equal(put.status, 200, put.body.toString());
const get = await call("GET", `/v1/vaults/${vault}/blobs/${name}`, auth);
assert.equal(get.status, 200);
assert.ok(get.body.equals(bytes), "downloaded bytes differ");
const changes = JSON.parse((await call("GET", `/v1/vaults/${vault}/changes?since=0`, auth)).body.toString());
assert.ok(changes.items.some((c: { name: string }) => c.name === name));
step("uploaded, downloaded and saw the change for a 4 KiB blob");

const leave = await call("DELETE", "/v1/devices/me", auth);
assert.equal(leave.status, 200);
step("device left");
console.log("smoke test passed");
