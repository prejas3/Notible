import * as http from "node:http";
import { isIP } from "node:net";
import { X509Certificate, randomUUID } from "node:crypto";
import { createSecureContext } from "node:tls";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { generate } from "selfsigned";
import acme from "acme-client";
import type { Settings } from "./config.ts";

export type Pair = { key: string; cert: string };
export function listen(server: http.Server, host: string, port: number) {
  return new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(port, host, () => {
      server.off("error", fail);
      ok();
    });
  });
}
function save(file: string, value: string) {
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, value, { mode: 0o600, flag: "wx", flush: true });
  renameSync(tmp, file);
}

export function dnsProof(c: Settings, send = fetch) {
  const url =
    "https://api.cloudflare.com/client/v4/zones/" + c.dnsZone + "/dns_records";
  const headers = {
    Authorization: "Bearer " + readFileSync(c.dnsTokenFile, "utf8").trim(),
    "Content-Type": "application/json",
  };
  let id: string | undefined;
  return {
    async create(content: string) {
      const response = await send(url, {
        method: "POST",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          type: "TXT",
          name: "_acme-challenge." + c.domain,
          content,
          ttl: 120,
        }),
      });
      const data = await response.json();
      if (
        !response.ok ||
        !data.success ||
        !/^[a-f0-9]{32}$/i.test(data.result?.id)
      )
        throw Error("Could not publish DNS proof");
      id = data.result.id;
    },
    async remove() {
      if (!id) return;
      const response = await send(url + "/" + id, {
        method: "DELETE",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok || !(await response.json()).success)
        throw Error("Could not remove DNS proof");
      id = undefined;
    },
  };
}

async function order(c: Settings, dir: string): Promise<Pair> {
  const account = join(dir, "account.pem");
  if (!existsSync(account))
    save(account, (await acme.crypto.createPrivateKey()).toString());
  const client = new acme.Client({
    directoryUrl: acme.directory.letsencrypt.production,
    accountKey: readFileSync(account),
  });
  const [key, csr] = await acme.crypto.createCsr({ commonName: c.domain });
  const tokens = new Map<string, string>();
  const challenge = http.createServer((req, res) => {
    const proof = tokens.get(req.url ?? "");
    if (req.method !== "GET" || !proof) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(proof);
  });
  const dns = c.acmeChallenge === "dns-01" ? dnsProof(c) : undefined;
  if (!dns) await listen(challenge, c.host, c.acmePort);
  try {
    const path = "/.well-known/acme-challenge/";
    const cert = await client.auto({
      csr,
      email: c.acmeEmail,
      termsOfServiceAgreed: c.acmeAgree,
      challengePriority: [c.acmeChallenge],
      async challengeCreateFn(_, ch, auth) {
        if (ch.type !== c.acmeChallenge) throw Error("Unsupported challenge");
        if (dns) return dns.create(auth);
        tokens.set(path + ch.token, auth);
      },
      async challengeRemoveFn(_, ch) {
        if (dns) return dns.remove();
        tokens.delete(path + ch.token);
      },
    });
    return { key: key.toString(), cert };
  } finally {
    if (dns) await dns.remove();
    else {
      challenge.close();
      challenge.closeAllConnections();
    }
  }
}

export async function material(c: Settings, issue = order): Promise<Pair> {
  if (c.tls === "own") {
    const pair = {
      cert: readFileSync(c.certFile, "utf8"),
      key: readFileSync(c.keyFile, "utf8"),
    };
    const certificate = new X509Certificate(pair.cert);
    if (
      Date.parse(certificate.validTo) <= Date.now() ||
      Date.parse(certificate.validFrom) > Date.now()
    )
      throw Error("Certificate outside validity period");
    return pair;
  }
  const dir = join(c.data, "tls");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, c.tls + ".json");
  if (existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, "utf8"));
    if (cached.domain === c.domain) {
      const expiry = Date.parse(new X509Certificate(cached.cert).validTo);
      if (expiry > Date.now() + (c.tls === "acme" ? 30 : 0) * 86400000)
        return cached;
    }
  }
  let pair: Pair;
  if (c.tls === "acme") pair = await issue(c, dir);
  else {
    const p = await generate([{ name: "commonName", value: c.domain }], {
      keySize: 2048,
      algorithm: "sha256",
      // Devices pin this certificate's fingerprint, so its expiry protects
      // nothing, and a new certificate on a restart after expiry would break
      // every paired device at once. Twenty years outlives the install.
      notAfterDate: new Date(Date.now() + 20 * 365 * 86400000),
      extensions: [
        { name: "basicConstraints", cA: false },
        {
          name: "subjectAltName",
          altNames: [
            isIP(c.domain)
              ? { type: 7, ip: c.domain }
              : { type: 2, value: c.domain },
          ],
        },
      ],
    });
    pair = { cert: p.cert, key: p.private };
  }
  createSecureContext(pair);
  save(file, JSON.stringify({ ...pair, domain: c.domain }));
  return pair;
}
