// NO-383: answer "_notible._tcp" questions on the LAN (RFC 6762/6763), so the
// app can list this server. mDNS only finds an address: pairing still needs a
// code, and the app still asks the user to confirm the certificate.
import { createSocket } from "node:dgram";
import { hostname, networkInterfaces } from "node:os";
import { isIP } from "node:net";
import { local } from "./network.ts";

export const SERVICE = "_notible._tcp.local";
const GROUP = "224.0.0.251";
const PTR = 12,
  TXT = 16,
  SRV = 33,
  A = 1,
  ANY = 255;

export type Question = { name: string; type: number; unicast: boolean };
export type Advert = {
  instance: string;
  host: string;
  port: number;
  addresses: string[];
};

function readName(buf: Buffer, start: number): [string, number] {
  const labels: string[] = [];
  let offset = start,
    end = -1,
    jumps = 0;
  for (;;) {
    if (offset >= buf.length) throw Error("Truncated name");
    const len = buf[offset];
    if (len === 0) {
      offset++;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= buf.length || ++jumps > 16) throw Error("Bad pointer");
      if (end < 0) end = offset + 2;
      offset = ((len & 0x3f) << 8) | buf[offset + 1];
      continue;
    }
    if (len > 63 || offset + 1 + len > buf.length) throw Error("Bad label");
    labels.push(buf.toString("utf8", offset + 1, offset + 1 + len));
    offset += 1 + len;
  }
  return [labels.join("."), end < 0 ? offset : end];
}

/** Questions of a query, or null for a response or a malformed packet. */
export function parseQuery(buf: Buffer) {
  try {
    if (buf.length < 12 || buf.readUInt16BE(2) & 0x8000) return null;
    const count = buf.readUInt16BE(4);
    if (count > 32) return null;
    const questions: Question[] = [];
    let offset = 12;
    for (let i = 0; i < count; i++) {
      const [name, next] = readName(buf, offset);
      if (next + 4 > buf.length) return null;
      const klass = buf.readUInt16BE(next + 2);
      questions.push({
        name: name.toLowerCase(),
        type: buf.readUInt16BE(next),
        unicast: (klass & 0x8000) !== 0,
      });
      offset = next + 4;
    }
    return { id: buf.readUInt16BE(0), questions };
  } catch {
    return null;
  }
}

function name(text: string) {
  const parts = text
    .split(".")
    .map((label) => Buffer.from(label, "utf8"))
    .map((b) => Buffer.concat([Buffer.from([b.length]), b]));
  return Buffer.concat([...parts, Buffer.from([0])]);
}

function rr(owner: string, type: number, ttl: number, data: Buffer, flush = true) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  // The cache-flush bit marks unique records; PTR records are shared.
  head.writeUInt16BE(flush ? 0x8001 : 1, 2);
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([name(owner), head, data]);
}

/** Labels are at most 63 bytes and never contain a dot. */
export function label(text: string) {
  let out = text.replace(/[.\x00-\x1f]/g, " ").trim() || "Notible";
  while (Buffer.byteLength(out) > 63) out = out.slice(0, -1);
  return out;
}

/**
 * The response to one query, or null when none of its questions is ours.
 * A legacy query (not from port 5353) gets the question echoed, its id and
 * short TTLs, sent straight back (RFC 6762 §6.7).
 */
export function respond(
  query: { id: number; questions: Question[] },
  advert: Advert,
  legacy: boolean,
) {
  const instance = advert.instance + "." + SERVICE;
  const ttl = legacy ? 10 : 120;
  const srv = () => {
    const head = Buffer.alloc(6);
    head.writeUInt16BE(advert.port, 4);
    return rr(instance, SRV, ttl, Buffer.concat([head, name(advert.host)]));
  };
  const txt = () => {
    const entry = Buffer.from("v=1");
    return rr(instance, TXT, ttl, Buffer.concat([Buffer.from([entry.length]), entry]));
  };
  const a = () =>
    advert.addresses.map((ip) =>
      rr(advert.host, A, ttl, Buffer.from(ip.split(".").map(Number))),
    );
  const answers: Buffer[] = [],
    extra: Buffer[] = [],
    asked: Question[] = [];
  for (const q of query.questions) {
    const any = q.type === ANY;
    if (q.name === SERVICE && (any || q.type === PTR)) {
      answers.push(rr(SERVICE, PTR, ttl, name(instance), false));
      extra.push(srv(), txt(), ...a());
    } else if (q.name === instance.toLowerCase() && (any || q.type === SRV || q.type === TXT)) {
      if (any || q.type === SRV) answers.push(srv());
      if (any || q.type === TXT) answers.push(txt());
      extra.push(...a());
    } else if (q.name === advert.host.toLowerCase() && (any || q.type === A)) {
      answers.push(...a());
    } else continue;
    asked.push(q);
  }
  if (!answers.length) return null;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(legacy ? query.id : 0, 0);
  header.writeUInt16BE(0x8400, 2);
  const questions = legacy
    ? asked.map((q) => {
        const tail = Buffer.alloc(4);
        tail.writeUInt16BE(q.type, 0);
        tail.writeUInt16BE(1, 2);
        return Buffer.concat([name(q.name), tail]);
      })
    : [];
  header.writeUInt16BE(questions.length, 4);
  header.writeUInt16BE(answers.length, 6);
  header.writeUInt16BE(extra.length, 10);
  return Buffer.concat([header, ...questions, ...answers, ...extra]);
}

/**
 * IPv4 addresses to advertise for a listener bound to `host`. Loopback is
 * never advertised: the same PC can type the address.
 */
export function lanAddresses(host: string) {
  if (isIP(host) === 4 && host !== "0.0.0.0")
    return local(host) && !host.startsWith("127.") ? [host] : [];
  if (host !== "0.0.0.0" && host !== "::") return [];
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal && local(i.address))
    .map((i) => i!.address);
}

/**
 * Answers on every advertised interface. `port` and `interfaces` are for
 * tests; a failure (5353 taken, no multicast) is logged and never fatal.
 */
export function advertise(
  info: { name: string; port: number; addresses: string[] },
  log: (event: string) => void,
  options: { port?: number; interfaces?: string[] } = {},
) {
  const interfaces = options.interfaces ?? info.addresses;
  const advert: Advert = {
    instance: label(info.name),
    host: "notible-" + (hostname().toLowerCase().replace(/[^a-z0-9-]/g, "") || "server") + ".local",
    port: info.port,
    addresses: info.addresses,
  };
  const socket = createSocket({ type: "udp4", reuseAddr: true });
  let closed = false;
  socket.on("error", () => {
    log("mdns_failed");
    stop();
  });
  socket.on("message", (msg, rinfo) => {
    const query = parseQuery(msg);
    if (!query) return;
    const legacy = rinfo.port !== (options.port ?? 5353);
    const unicast = legacy || query.questions.some((q) => q.unicast);
    const reply = respond(query, advert, legacy);
    if (!reply) return;
    if (unicast) socket.send(reply, rinfo.port, rinfo.address);
    else socket.send(reply, options.port ?? 5353, GROUP);
  });
  // Windows delivers multicast to a socket bound to the interface address;
  // elsewhere a socket bound to a unicast address never sees the group.
  const bindTo =
    process.platform === "win32" && interfaces.length === 1 ? interfaces[0] : undefined;
  socket.bind(options.port ?? 5353, bindTo, () => {
    try {
      socket.setMulticastTTL(255);
      socket.setMulticastLoopback(true);
      for (const ip of interfaces) socket.addMembership(GROUP, ip);
    } catch {
      log("mdns_failed");
      stop();
    }
  });
  function stop() {
    if (closed) return;
    closed = true;
    try {
      socket.close();
    } catch {}
  }
  return { advert, stop };
}
