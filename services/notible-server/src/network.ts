import ipaddr from "ipaddr.js";
import type { IncomingMessage } from "node:http";
import { requireThat, type Settings } from "./config.ts";
import { isIP } from "node:net";

export function local(ip: string) {
  if (!isIP(ip)) return false;
  // carrierGradeNat is 100.64.0.0/10, which Tailscale uses for its devices:
  // design §8.2 lets the admin panel answer a tailnet as it does the LAN.
  return [
    "private",
    "loopback",
    "uniqueLocal",
    "linkLocal",
    "carrierGradeNat",
  ].includes(ipaddr.process(ip).range());
}
/** 0.0.0.0 or ::, which a container binds; its published ports decide exposure. */
export function wildcard(ip: string) {
  return ip === "0.0.0.0" || ip === "::";
}
export function addresses(c: Settings) {
  if (
    !(local(c.adminHost) || (c.container && wildcard(c.adminHost))) ||
    c.adminPort > 65535
  )
    throw Error("Admin requires a LAN address");
  if (
    c.tls === "off" &&
    !c.behindProxy &&
    !["127.0.0.1", "::1"].includes(c.adminHost)
  )
    throw Error("Admin HTTP requires loopback");
  const proxies = c.trustedProxies
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (c.behindProxy !== !!proxies.length)
    throw Error("Set behindProxy and trustedProxies together");
  const ranges = proxies.map((s) => {
    try {
      const [ip, bits] = ipaddr.parseCIDR(
        s.includes("/") ? s : s + (isIP(s) === 4 ? "/32" : "/128"),
      );
      if (!bits) throw Error();
      return { ip, bits };
    } catch {
      throw Error("Invalid trustedProxies");
    }
  });
  function trusted(ip: string) {
    const addr = ipaddr.process(ip);
    return ranges.some(
      (r) => addr.kind() === r.ip.kind() && addr.match(r.ip, r.bits),
    );
  }
  return (req: IncomingMessage, admin = false) => {
    let ip = ipaddr.process(req.socket.remoteAddress!).toString();
    if (c.behindProxy) {
      requireThat(trusted(ip), 403, "Trusted proxy required");
      const chain = String(req.headers["x-forwarded-for"] ?? "")
        .split(",")
        .map((s) => s.trim());
      requireThat(
        chain.length <= 16 &&
          chain.every((s) => isIP(s)) &&
          req.headers["x-forwarded-proto"] === "https",
        403,
        "Invalid proxy headers",
      );
      while (chain.length && trusted(ip))
        ip = ipaddr.process(chain.pop()!).toString();
    }
    if (admin) requireThat(local(ip), 403, "LAN only");
    return ip;
  };
}
