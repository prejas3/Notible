// Optional SYNC_TLS=1 probe in sync-shared-folder.cjs. Requires the server's dev dependencies.
const assert = require("node:assert/strict");
const { X509Certificate, randomUUID } = require("node:crypto");
const { createServer } = require("node:https");
const { createRequire } = require("node:module");
const { generate } = createRequire(require.resolve("../../../services/notible-server/package.json"))("selfsigned");

module.exports = async function checkPinned(page, invoke) {
  const { cert, private: key } = await generate([{ name: "commonName", value: "localhost" }], {
    keySize: 2048, algorithm: "sha256",
  });
  const pin = new X509Certificate(cert).fingerprint256;
  const token = "nts_d_" + randomUUID();
  const requests = [];
  const server = createServer({ cert, key }, (req, res) => {
    req.resume();
    requests.push(req.url);
    if (req.url === "/v1/pair") {
      res.end(JSON.stringify({ device: "test", vault: "example", token }));
    } else if (req.headers.authorization !== "Bearer " + token) {
      res.writeHead(401).end();
    } else if (req.url.endsWith("/blobs")) {
      res.end("authenticated");
    } else {
      res.writeHead(302, { Location: "/redirect" }).end();
    }
  });
  let grant;
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const origin = "https://127.0.0.1:" + server.address().port;
    const pair = (pin) => invoke(page, "sync_pair", { origin, pin, code: "fixture", name: "sandbox" });
    await assert.rejects(pair("00".repeat(32)));
    await assert.rejects(pair(null));
    assert.deepEqual(requests, []);
    grant = await pair(pin);
    assert.deepEqual(Object.keys(grant).sort(), ["device", "id", "vault"]);
    const get = (path) => invoke(page, "sync_request", { id: grant.id, path, method: "GET" });
    const result = await get("blobs");
    assert.equal(Buffer.from(result.data, "base64").toString(), "authenticated");
    assert.equal((await get("changes")).status, 302);
    await assert.rejects(get("../devices/me/rotate"));
    assert.deepEqual(requests, ["/v1/pair", "/v1/vaults/example/blobs", "/v1/vaults/example/changes"]);
    console.log("PASS native TLS pin, Credential Manager, vault boundary and redirect refusal");
  } finally {
    server.closeAllConnections();
    server.close();
    if (grant) await invoke(page, "sync_unpair", { id: grant.id });
  }
};
