import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  X509Certificate,
} from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { request } from "node:https";
import assert from "node:assert/strict";
import { fixture, own } from "./fixture.ts";

// Client-only E2E key, never passed to server configuration.
export async function demo() {
  const key = randomBytes(32),
    nonce = randomBytes(12);
  const text = Buffer.from(
    ("Sample private title " + randomUUID() + "\n").repeat(3000),
  );
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const payload = Buffer.concat([
    nonce,
    cipher.update(text),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const app = await fixture({ tls: "self-signed", domain: "127.0.0.1" });
  try {
    const dir = app.settings.data;
    const ca = JSON.parse(
      readFileSync(join(dir, "tls", "self-signed.json"), "utf8"),
    ).cert;
    const pin = new X509Certificate(ca).fingerprint256;
    assert.equal(app.fingerprint, pin);
    const send = (method: string) =>
      new Promise<Buffer>((resolve, reject) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            port: app.port,
            method,
            ca,
            agent: false,
            checkServerIdentity(_, cert) {
              return cert.fingerprint256 === pin
                ? undefined
                : Error("Fingerprint mismatch");
            },
            path: "/v1/vaults/v/blobs/" + own,
            headers: {
              Authorization: "Bearer A",
              ...(method === "PUT"
                ? { "Content-Length": payload.length, "If-None-Match": "*" }
                : {}),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (b) => chunks.push(b));
            res.on("end", () =>
              res.statusCode === 200
                ? resolve(Buffer.concat(chunks))
                : reject(Error("Status " + res.statusCode)),
            );
          },
        );
        req.on("error", reject);
        req.end(method === "PUT" ? payload : undefined);
      });
    await send("PUT");
    const bytes = await send("GET");
    assert.deepEqual(bytes, payload);
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(0, 12),
    );
    decipher.setAuthTag(bytes.subarray(-16));
    assert.deepEqual(
      Buffer.concat([
        decipher.update(bytes.subarray(12, -16)),
        decipher.final(),
      ]),
      text,
    );
    let found = false;
    for (const entry of readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const raw = readFileSync(join(entry.parentPath, entry.name));
      assert(!raw.includes(text.subarray(0, 45)) && !raw.includes(key));
      if (raw.equals(payload)) found = true;
    }
    assert(found);
    const bins = new Uint32Array(256);
    for (const b of bytes) bins[b]++;
    assert(
      bins.reduce((sum, n) => {
        const p = n / bytes.length;
        return n ? sum - p * Math.log2(p) : sum;
      }, 0) > 7.95,
    );
    console.log("Pinned HTTPS round trip and ciphertext inspection passed");
  } finally {
    await app.cleanup();
  }
}
if (import.meta.main) await demo();
