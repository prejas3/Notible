import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "smol-toml";
import { isIP } from "node:net";

export const defaults = {
  name: "Notible",
  host: "127.0.0.1",
  port: 7443,
  adminHost: "127.0.0.1",
  adminPort: 7444,
  behindProxy: false,
  trustedProxies: "",
  tls: "self-signed",
  domain: "localhost",
  certFile: "",
  keyFile: "",
  acmeEmail: "",
  acmePort: 80,
  acmeAgree: false,
  acmeChallenge: "http-01",
  dnsProvider: "cloudflare",
  dnsZone: "",
  dnsTokenFile: "",
  atRest: false,
  atRestKeyFile: "",
  logLevel: "info",
  blobDir: "",
  backupDir: "/backups",
  backupTime: "03:30",
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 6,
  storageTargets: "",
  maxBytes: 256 * 1024 ** 2,
  maxBlobs: 1000000,
  quotaBytes: 0,
  freeBytes: 64 * 1024 ** 2,
  requestsPerMinute: 120,
  polls: 4,
  days: 30,
  revisions: 50,
  mdns: true,
  // NO-381: set by the container image. The listeners may bind a wildcard
  // address before onboarding, because the port publishing decides exposure.
  container: false,
};
type Key = keyof typeof defaults;
export type Settings = typeof defaults & {
  data: string;
  locked: Partial<Record<Key, string>>;
};
export function config(
  env: NodeJS.ProcessEnv = process.env,
  secrets = "/run/secrets",
): Settings {
  const data = resolve(env.NOTIBLE_DATA || "/data");
  const file = join(data, "config.toml");
  const raw = existsSync(file) ? parse(readFileSync(file, "utf8")) : {};
  const c: Settings = { ...defaults, data, locked: {} };
  for (const name of Object.keys(raw))
    if (!Object.hasOwn(defaults, name)) throw Error("Unknown setting " + name);
  for (const name of Object.keys(defaults) as Key[]) {
    const variable =
      "NOTIBLE_" + name.replace(/[A-Z]/g, (x) => "_" + x).toUpperCase();
    const path = join(secrets, variable.toLowerCase());
    const secret = existsSync(path);
    const value = secret ? readFileSync(path, "utf8").trim() : env[variable];
    let parsed = raw[name] ?? defaults[name];
    if (value !== undefined) {
      c.locked[name] = secret ? "secret" : "environment";
      switch (typeof defaults[name]) {
        case "number":
          parsed = /^\d+$/.test(value) ? Number(value) : NaN;
          break;
        case "boolean":
          if (name === "behindProxy" && value === "1") {
            parsed = true;
            break;
          }
          if (!["true", "false"].includes(value))
            throw Error("Invalid " + variable);
          parsed = value === "true";
          break;
        default:
          parsed = value;
      }
    }
    if (
      typeof parsed !== typeof defaults[name] ||
      (typeof parsed === "number" &&
        (!Number.isSafeInteger(parsed) || parsed < 0))
    )
      throw Error("Invalid " + name);
    Object.assign(c, { [name]: parsed });
  }
  validate(c);
  return c;
}
export function validate(c: Settings) {
  if (
    c.backupTime !== "off" &&
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(c.backupTime)
  )
    throw Error("Invalid backupTime");
  if (!c.backupDir || !(c.keepDaily + c.keepWeekly + c.keepMonthly))
    throw Error("Invalid backup storage or retention");
  if (!isIP(c.host) || c.port > 65535 || c.acmePort > 65535 || !c.acmePort)
    throw Error("Invalid listener");
  if (!["off", "own", "acme", "self-signed"].includes(c.tls))
    throw Error("Invalid TLS mode");
  if (
    c.tls === "off" &&
    !c.behindProxy &&
    !["127.0.0.1", "::1"].includes(c.host)
  )
    throw Error("HTTP requires loopback behind a TLS proxy");
  if (c.tls === "own" && (!c.keyFile || !c.certFile))
    throw Error("Certificate and key required");
  if (!/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(c.domain) && !isIP(c.domain))
    throw Error("Invalid domain");
  if (
    c.tls === "acme" &&
    (!c.acmeAgree || !c.acmeEmail || !c.domain.includes(".") || isIP(c.domain))
  )
    throw Error("ACME needs DNS name, email and terms acceptance");
  if (!["dns-01", "http-01"].includes(c.acmeChallenge))
    throw Error("Invalid ACME challenge");
  if (
    c.tls === "acme" &&
    c.acmeChallenge === "dns-01" &&
    (c.dnsProvider !== "cloudflare" ||
      !/^[a-f0-9]{32}$/i.test(c.dnsZone) ||
      !c.dnsTokenFile)
  )
    throw Error("DNS requires Cloudflare zone and token file");
  if (
    !c.days ||
    !c.maxBytes ||
    c.maxBytes > 256 * 1024 ** 2 ||
    !c.revisions ||
    c.revisions > 50 ||
    !c.maxBlobs ||
    !c.polls ||
    !c.requestsPerMinute ||
    c.days > 36500
  )
    throw Error("Invalid limits");
  if (!["info", "error"].includes(c.logLevel)) throw Error("Invalid log level");
  if (c.atRest && !c.atRestKeyFile) throw Error("Missing volume key path");
}
export function volumeKey(c: Settings) {
  if (!c.atRest) return;
  const hex = readFileSync(c.atRestKeyFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw Error("Expected 32-byte hex key");
  return Buffer.from(hex, "hex");
}
export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function requireThat(
  value: unknown,
  status: number,
  message: string,
): asserts value {
  if (!value) throw new Problem(status, message);
}
