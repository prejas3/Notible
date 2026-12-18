import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { once } from "node:events";
import { request } from "node:https";
import { X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { temporary, fixture } from "./fixture.ts";
// @ts-expect-error standalone deployment script
import { gateway } from "../deploy/mtls.mjs";

test("pinned LAN TLS, own TLS and mutually authenticated sync gateway", async (t) => {
  const data = temporary();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const file = (name: string) => join(data, name);
  const read = (name: string) => readFileSync(file(name));
  const get = (
    port: number,
    ca: Buffer,
    identity = {},
    path = "/v1/info",
    token = "",
  ) =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          servername: "notes.example.com",
          port,
          ca,
          agent: false,
          path,
          headers: { Authorization: "Bearer " + token },
          ...identity,
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end();
    });
  const domain = "notes.example.com";
  const lan = await fixture({ tls: "self-signed", domain, data });
  try {
    const cert = Buffer.from(
      JSON.parse(read("tls/self-signed.json").toString()).cert,
    );
    assert.equal(new X509Certificate(cert).fingerprint256, lan.fingerprint);
    assert.equal(await get(lan.port, cert), 200);
    writeFileSync(file("wrong.pem"), cert);
  } finally {
    await lan.stop();
  }

  const gitSSL = "C:/Program Files/Git/usr/bin/openssl.exe";
  const ssl = (...args: string[]) =>
    execFileSync(existsSync(gitSSL) ? gitSSL : "openssl", args, {
      cwd: data,
      stdio: "pipe",
    });
  for (const name of ["clients", "other", "origin-ca"]) {
    ssl(
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=" + name,
      "-keyout",
      name + ".key",
      "-out",
      name + ".pem",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
    );
  }
  for (const [name, issuer] of [
    ["fullchain", "origin-ca"],
    ["client", "clients"],
    ["retained", "clients"],
    ["untrusted", "other"],
  ]) {
    const key = name === "fullchain" ? "key.pem" : name + ".key";
    ssl(
      "req",
      "-new",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-subj",
      "/CN=" + name,
      "-keyout",
      key,
      "-out",
      "req.csr",
    );
    writeFileSync(
      file("ext"),
      name === "fullchain"
        ? "subjectAltName=DNS:" + domain + "\nextendedKeyUsage=serverAuth"
        : "extendedKeyUsage=clientAuth",
    );
    ssl(
      "x509",
      "-req",
      "-in",
      "req.csr",
      "-CA",
      issuer + ".pem",
      "-CAkey",
      issuer + ".key",
      "-CAcreateserial",
      "-days",
      "1",
      "-extfile",
      "ext",
      "-out",
      name + ".pem",
    );
  }
  const own = await fixture({
    data,
    domain,
    tls: "own",
    certFile: file("fullchain.pem"),
    keyFile: file("key.pem"),
  });
  const proxy = gateway(data, "127.0.0.1", domain, own.port);
  try {
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const port = proxy.address().port;
    const ca = read("origin-ca.pem");
    assert.equal(await get(own.port, ca), 200);
    await assert.rejects(get(own.port, read("wrong.pem")));
    const creds = (name: string) => ({
      cert: read(name + ".pem"),
      key: read(name + ".key"),
    });
    await assert.rejects(get(port, ca));
    await assert.rejects(get(port, ca, creds("untrusted")));
    const valid = creds("client");
    assert.equal(await get(port, ca, valid), 200);
    assert.equal(await get(port, ca, valid, "/v1/vaults/v/blobs"), 401);
    assert.equal(await get(port, ca, valid, "/v1/vaults/v/blobs", "A"), 200);

    writeFileSync(file("index.txt"), "");
    writeFileSync(
      file("client-ca.conf"),
      readFileSync(new URL("../deploy/client-ca.conf", import.meta.url)),
    );
    ssl("ca", "-config", "client-ca.conf", "-revoke", "client.pem");
    ssl("ca", "-config", "client-ca.conf", "-gencrl", "-out", "clients.crl");
    const filtered = gateway(data, "127.0.0.1", domain, own.port);
    try {
      filtered.listen(0, "127.0.0.1");
      await once(filtered, "listening");
      const next = filtered.address().port;
      await assert.rejects(get(next, ca, valid));
      assert.equal(await get(next, ca, creds("retained")), 200);
    } finally {
      filtered.close();
    }
  } finally {
    proxy.close();
    await own.stop();
  }
});
