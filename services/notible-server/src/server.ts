import { Backups } from "./backups.ts";
import * as http from "node:http";
import * as https from "node:https";
import { X509Certificate } from "node:crypto";

import { open, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Problem, requireThat, validate, type Settings } from "./config.ts";
import { Store, authorize, validName, type Device } from "./store.ts";
import { location, readRange, stage } from "./files.ts";
import { listen, material } from "./tls.ts";
import { advertise, lanAddresses } from "./mdns.ts";

import { Accounts } from "./accounts.ts";
import { addresses, local, wildcard } from "./network.ts";
import { statSync } from "node:fs";
import { version as serverVersion } from "./panel.ts";
import { adminHandler } from "./admin.ts";
import { passwordSource, random } from "./password.ts";

export type Auth = {
  onboarded: () => boolean;
  authenticate: (token: string) => Device | undefined;
  pair?: (code: string, name?: string, ip?: string) => Promise<unknown>;
  rotate?: (device: Device) => Promise<unknown>;
  // NO-383: the app shows its own name, leaves on Disconnect and adds a device.
  describe?: (device: Device) => { name?: string };
  leave?: (device: Device) => void;
  invite?: (device: Device) => unknown;
};
function integer(
  s: string | null,
  fallback: number,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (s === null) return fallback;
  const n = Number(s);
  requireThat(
    /^\d+$/.test(s) && Number.isSafeInteger(n) && n >= min && n <= max,
    400,
    "Invalid integer",
  );
  return n;
}
export function range(header: string | undefined, size: number) {
  if (header === undefined) return [0, size - 1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  requireThat(m && (m[1] || m[2]), 416, "Invalid range");
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  requireThat(start <= end, 416, "Unsatisfiable range");
  return [start, end];
}
function length(req: http.IncomingMessage, max: number) {
  requireThat(
    req.headers["content-length"] !== undefined,
    411,
    "Content-Length required",
  );
  const size = integer(req.headers["content-length"], 0);
  requireThat(size <= max, 413, "Too large");
  return size;
}
async function json(req: http.IncomingMessage) {
  length(req, 4096);
  const chunks: Buffer[] = [];
  for await (const buf of req) chunks.push(buf);
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString());
    if (result && typeof result === "object") return result;
  } catch {}
  throw new Problem(400, "Invalid JSON");
}
const identity = /^[a-zA-Z0-9_-]{1,128}$/;
function principal(auth: Auth, req: http.IncomingMessage) {
  const token = /^Bearer ([!-~]{1,1024})$/.exec(
    req.headers.authorization ?? "",
  )?.[1];
  const d = token && auth.authenticate(token);
  requireThat(
    d && identity.test(d.id) && identity.test(d.vault),
    401,
    "Device token required",
  );
  return d;
}

export async function start(
  c: Settings,
  adapter?: Auth,
  env: NodeJS.ProcessEnv = process.env,
) {
  validate(c);
  const address = addresses(c);
  if (adapter)
    requireThat(
      typeof adapter.authenticate === "function" &&
        adapter.onboarded() === true,
      503,
      "Onboarding required",
    );
  const store = new Store(c);
  const accounts = adapter ? undefined : new Accounts(store);
  const auth: Auth = adapter ?? accounts!;
  if (accounts) {
    try {
      await accounts.passwords.tune();
      if (!accounts.onboarded()) {
        const password = passwordSource(env);
        if (password !== undefined)
          await accounts.create(
            env.NOTIBLE_ADMIN_USERNAME ?? "owner",
            password,
            "bootstrap",
            true,
          );
        else {
          // In a container the published port decides who can reach setup;
          // the admin listener still answers LAN addresses only.
          requireThat(
            local(c.host) || c.behindProxy || (c.container && wildcard(c.host)),
            503,
            "Onboarding required on a LAN interface",
          );
          accounts.setupCode = random();
        }
      }
      accounts.settings();
      accounts.prune();
    } catch (e) {
      store.close();
      throw e;
    }
  }
  const pending = new Map<string, Set<() => void>>();
  const counts = new Map<string, number>();
  const rates = new Map<string, { until: number; count: number }>();
  const backups = new Backups(store);
  let paused = false;
  async function pause<T>(job: () => Promise<T>) {
    requireThat(!paused && !stopping, 409, "Storage busy");
    paused = true;
    try {
      for (const vault of pending.keys()) wake(vault);
      const end = Date.now() + 10000;
      while (active > 1 && Date.now() < end)
        await new Promise((r) => setTimeout(r, 20));
      requireThat(active === 1, 409, "Finish active requests and retry");
      return await job();
    } finally {
      paused = false;
    }
  }
  let stopping = false,
    active = 0,
    reserved = 0;
  const started = Date.now();
  const recent: object[] = [];
  const clients = new Map<string, string>();
  const log = (
    event: string,
    fields: Record<string, unknown> = {},
    error = false,
  ) => {
    if (error || c.logLevel === "info") {
      recent.push({ time: Date.now(), event, level: error ? "error" : "info", method: fields.method, status: fields.status });
      if (recent.length > 500) recent.shift();
      console.log(
        JSON.stringify({ time: new Date().toISOString(), event, ...fields }),
      );
    }
  };
  function limit(id: string, cap: number) {
    const now = Date.now();
    let item = rates.get(id);
    if (!item || item.until <= now)
      rates.set(id, (item = { until: now + 60000, count: 0 }));
    requireThat(++item.count <= cap, 429, "Slow down");
  }
  function wake(vault: string) {
    for (const finish of pending.get(vault) ?? []) finish();
  }
  function wait(d: Device, res: http.ServerResponse, seconds: number) {
    const key = d.vault + ":" + d.id;
    requireThat((counts.get(key) ?? 0) < c.polls, 429, "Too many polls");
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return new Promise<void>((resolve) => {
      const set = pending.get(d.vault) ?? new Set();
      pending.set(d.vault, set);
      const timer = setTimeout(done, seconds * 1000);
      function done() {
        clearTimeout(timer);
        res.off("close", done);
        set.delete(done);
        if (!set.size) pending.delete(d.vault);
        const n = counts.get(key)! - 1;
        if (n) counts.set(key, n);
        else counts.delete(key);
        resolve();
      }
      set.add(done);
      res.once("close", done);
    });
  }
  let fingerprint: string | null = null;
  async function route(req: http.IncomingMessage, res: http.ServerResponse) {
    const method = req.method;
    const send = (data: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    requireThat(!stopping && !paused, 503, "Unavailable");
    const [path, query] = (req.url ?? "").split("?");
    const params = new URLSearchParams(query);
    if (method === "GET" && path === "/health") {
      let ready = false;
      try {
        ready = store.health();
      } catch {
        log("health_failed", {}, true);
      }
      return send({ ready }, ready ? 200 : 503);
    }
    const ip = address(req);
    const protocol = req.headers["x-notible-protocol"];
    const supported = { min: 1, max: 1 };
    if (protocol !== undefined && protocol !== "1") {
      requireThat(typeof protocol === "string" && /^(0|[1-9]\d{0,5})$/.test(protocol), 400, "Invalid protocol");
      const action = Number(protocol) > supported.max ? "Update the server" : "Update Notible";
      return send({
        error: `${action}. Notible protocol ${protocol}, Notible Server ${serverVersion} supports protocol ${supported.min}–${supported.max}.`,
        protocol: supported,
        version: serverVersion,
      }, 426);
    }
    if (method === "GET" && path === "/v1/info")
      return send({
        name: c.name,
        version: serverVersion,
        protocol: supported,
        features: auth.invite ? ["device-invite"] : [],
        fingerprint,
        onboarded: auth.onboarded(),
      });
    requireThat(auth.onboarded() === true, 503, "Onboarding required");
    if (path === "/v1/pair" && method === "POST") {
      if (accounts) accounts.throttle("pair", ip);
      else limit("pair/" + ip, 10);
      requireThat(auth.pair, 501, "Pairing unavailable");
      const input = await json(req);
      const { code, name } = input;
      requireThat(
        Object.keys(input).every((k) => k === "code" || k === "name"),
        400,
        "Only code and name are accepted",
      );
      requireThat(typeof code === "string", 400, "Missing code");
      return send(await auth.pair(code, name, ip));
    }
    const device = principal(auth, req);
    const version = /^Notible\/([0-9.]{1,32})/.exec(req.headers["user-agent"] ?? "");
    if (version && !device.readOnly) clients.set(device.id, version[1]);
    const { vault, id } = device;
    if (device.readOnly)
      requireThat(
        method === "GET" && path.startsWith("/v1/vaults/" + vault + "/"),
        403,
        "Read-only vault access",
      );
    const check = () => {
      const fresh = principal(auth, req);
      requireThat(
        !stopping &&
          !paused &&
          auth.onboarded() === true &&
          fresh.id === id &&
          fresh.vault === vault,
        403,
        "Access changed",
      );
    };
    limit(vault + ":" + id, c.requestsPerMinute);
    if (path === "/v1/devices/me" && method === "GET")
      return send({ id, vault, ...auth.describe?.(device) });
    if (path === "/v1/devices/me" && method === "DELETE") {
      requireThat(auth.leave && !device.readOnly, 501, "Leaving unavailable");
      auth.leave(device);
      return send({ ok: true });
    }
    if (path === "/v1/devices/me/pair" && method === "POST") {
      requireThat(auth.invite && !device.readOnly, 501, "Pairing unavailable");
      limit("invite/" + vault + ":" + id, 5);
      return send(auth.invite(device), 201);
    }
    if (path === "/v1/devices/me/rotate" && method === "POST") {
      requireThat(auth.rotate, 501, "Rotation unavailable");
      return send(await auth.rotate(device));
    }
    const base = "/v1/vaults/" + vault + "/";
    requireThat(path.startsWith(base), 404, "Unknown route");
    const route = path.slice(base.length);
    if (route === "changes" && method === "GET") {
      const since = integer(params.get("since"), 0),
        seconds = Math.min(30, integer(params.get("wait"), 0));
      const result = store.changes(vault, since);
      if (result.items.length || !seconds) return send(result);
      await wait(device, res, seconds);
      if (!res.destroyed) {
        check();
        send(store.changes(vault, since));
      }
      return;
    }
    if (route === "leases" && method === "POST") {
      const { name, ttl = 30 } = await json(req);
      requireThat(
        typeof name === "string" &&
          Number.isInteger(ttl) &&
          ttl >= 1 &&
          ttl <= 60,
        400,
        "Invalid lease",
      );
      check();
      return send(store.lease(device, name, ttl), 201);
    }
    if (route.startsWith("leases/") && method === "DELETE") {
      store.release(device, route.slice(7));
      return send({ ok: true });
    }
    if (route === "blobs" && method === "GET") {
      const prefix = params.get("prefix") ?? "",
        cursor = params.get("cursor") ?? "";
      requireThat(
        (!prefix || validName(prefix)) && (!cursor || validName(cursor)),
        400,
        "Invalid filter",
      );
      return send(
        store.list(
          vault,
          prefix,
          cursor,
          integer(params.get("limit"), 100, 1, 1000),
        ),
      );
    }
    requireThat(route.startsWith("blobs/"), 404, "Unknown route");
    let name: string;
    try {
      name = decodeURIComponent(route.slice(6));
    } catch {
      throw new Problem(400, "Invalid encoding");
    }
    requireThat(validName(name), 400, "Invalid name");
    if (method === "GET") {
      const file = store.head(vault, name);
      requireThat(file && !file.deleted, 404, "Missing blob");
      const partial = req.headers.range !== undefined;
      if (partial) res.setHeader("Content-Range", "bytes */" + file.size);
      const [start, end] = range(req.headers.range, file.size);
      const fd = await open(location(store.root, file.hash), "r");
      if (partial)
        res.setHeader(
          "Content-Range",
          "bytes " + start + "-" + end + "/" + file.size,
        );
      res.writeHead(partial ? 206 : 200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": end - start + 1,
        "Accept-Ranges": "bytes",
        ETag: '"' + file.revision + '"',
      });
      try {
        await pipeline(readRange(fd, file, start, end, store.key), res);
      } finally {
        await fd.close();
      }
      return;
    }
    requireThat(
      method === "PUT" || method === "DELETE",
      405,
      "Unsupported method",
    );
    const none = req.headers["if-none-match"],
      prior = req.headers["if-match"];
    requireThat(
      !(prior && none) && (!none || none === "*"),
      400,
      "Invalid conditions",
    );
    requireThat(
      !prior || /^(?:"[a-f0-9-]{36}"|[a-f0-9-]{36})$/.test(prior),
      400,
      "Invalid revision",
    );
    const match = none ?? prior?.replace(/^"([^"]+)"$/, "$1") ?? "";
    requireThat(match, 428, "Use a revision or If-None-Match: *");
    const key = req.headers["idempotency-key"] ?? "";
    requireThat(
      typeof key === "string" && (!key || /^[!-~]{1,128}$/.test(key)),
      400,
      "Invalid key",
    );
    const size = method === "PUT" ? length(req, c.maxBytes) : 0;
    const hash = req.headers["x-content-sha256"];
    requireThat(
      hash === undefined ||
        (typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)),
      400,
      "Invalid digest",
    );
    const write = {
      name,
      device,
      key,
      match,
      signature: JSON.stringify([method, name, match, size, hash]),
    };
    authorize(write, method === "DELETE");
    const cached = store.replay(write);
    if (cached) {
      req.resume();
      return send(cached);
    }
    if (method === "DELETE") {
      const result = store.commit(write);
      wake(vault);
      return send(result);
    }
    const bytes = size + (store.key ? Math.ceil(size / 65536) * 16 : 0);
    requireThat(store.ready(reserved + bytes), 507, "Low disk space");
    reserved += bytes;
    try {
      const file = await stage(store.root, req, size, store.key);
      try {
        requireThat(!hash || file.hash === hash, 422, "Digest mismatch");
        check();
        const result = store.commit(write, file);
        wake(vault);
        send(result);
      } finally {
        await rm(file.temp, { force: true });
      }
    } finally {
      reserved -= bytes;
    }
  }

  function handler(req: http.IncomingMessage, res: http.ServerResponse) {
    active++;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    route(req, res)
      .catch((error) => {
        const known = error instanceof Problem;
        if (!known) log("request_failed", {}, true);
        if (res.headersSent || res.destroyed) {
          res.destroy();
          return;
        }
        if (!req.complete) res.setHeader("Connection", "close");
        res.writeHead(known ? error.status : 500, {
          "Content-Type": "application/json",
        });
        res.end(
          JSON.stringify({ error: known ? error.message : "Internal error" }),
        );
      })
      .finally(() => {
        active--;
        log("request", { method: req.method, status: res.statusCode });
      });
  }
  let pair;
  try {
    pair = c.tls === "off" ? undefined : await material(c);
  } catch (e) {
    store.close();
    throw e;
  }
  let server: http.Server | https.Server;
  let admin: http.Server | https.Server | undefined;
  try {
    server = pair
      ? https.createServer({ ...pair, minVersion: "TLSv1.2" }, handler)
      : http.createServer(handler);
    if (pair) fingerprint = new X509Certificate(pair.cert).fingerprint256;
    if (accounts) {
      const handle = adminHandler(accounts, address, json, backups, pause, {
        wake, recent, clients,
        info: () => ({
          started, fingerprint, listening: server.listening,
          port: (server.address() as import("node:net").AddressInfo)?.port,
          adminPort: (admin?.address() as import("node:net").AddressInfo)?.port,
        }),
      });
      const dispatch = (
        req: http.IncomingMessage,
        res: http.ServerResponse,
      ) => {
        if (stopping || paused) {
          res.writeHead(503).end();
          return;
        }
        active++;
        void handle(req, res).finally(() => {
          active--;
        });
      };
      admin = pair
        ? https.createServer({ ...pair, minVersion: "TLSv1.2" }, dispatch)
        : http.createServer(dispatch);
      await listen(admin, c.adminHost, c.adminPort);
    }
    await listen(server, c.host, c.port);
  } catch (e) {
    admin?.close();
    admin?.closeAllConnections();
    store.close();
    throw e;
  }
  if (accounts?.setupCode)
    console.log(
      JSON.stringify({ event: "setup_code", code: accounts.setupCode }),
    );
  const addr = server.address() as import("node:net").AddressInfo;
  backups.warnIfUnsealed();
  log("listening", { port: addr.port, fingerprint });
  const lan = c.mdns && !c.behindProxy ? lanAddresses(c.host) : [];
  const mdns = lan.length
    ? advertise({ name: c.name, port: addr.port, addresses: lan }, (event) =>
        log(event, {}, true),
      )
    : undefined;
  let scheduled: Promise<void> | undefined;
  const timerBackup = setInterval(() => {
    if (accounts && !paused && !scheduled)
      scheduled = backups
        .tick()
        .catch(() => log("backup_failed", {}, true))
        .finally(() => {
          scheduled = undefined;
        });
  }, 60000);
  let renewal: Promise<void> | undefined;
  // NO-381: an own certificate (Caddy, certbot, a NAS) is reloaded in place
  // when its files change, or on reload() (SIGHUP). A half-written pair
  // fails to load and is tried again a minute later.
  const stamp = () => {
    try {
      return [c.certFile, c.keyFile]
        .map((f) => {
          const s = statSync(f);
          return s.mtimeMs + ":" + s.size;
        })
        .join("|");
    } catch {
      return "";
    }
  };
  let loaded = c.tls === "own" ? stamp() : "";
  let reloading: Promise<boolean> | undefined;
  function reload(force = false): Promise<boolean> {
    if (c.tls !== "own" || !(server instanceof https.Server)) return Promise.resolve(false);
    const now = stamp();
    if (reloading || !now || (!force && now === loaded)) return reloading ?? Promise.resolve(false);
    reloading = material(c)
      .then((next) => {
        (server as https.Server).setSecureContext(next);
        if (admin instanceof https.Server) admin.setSecureContext(next);
        fingerprint = new X509Certificate(next.cert).fingerprint256;
        loaded = now;
        log("certificate_reloaded", { fingerprint });
        return true;
      })
      .catch(() => {
        log("certificate_reload_failed", {}, true);
        return false;
      })
      .finally(() => {
        reloading = undefined;
      });
    return reloading;
  }
  const watchCertificate =
    c.tls === "own" ? setInterval(() => void reload(), 60000) : undefined;
  const maintenance = setInterval(() => {
    try {
      store.prune();
      accounts?.prune();
    } catch {
      log("prune_failed", {}, true);
    }
    for (const [key, value] of rates)
      if (value.until <= Date.now()) rates.delete(key);
    if (c.tls === "acme" && !renewal)
      renewal = material(c)
        .then((next) => {
          if (server instanceof https.Server) {
            server.setSecureContext(next);
            if (admin instanceof https.Server) admin.setSecureContext(next);
            fingerprint = new X509Certificate(next.cert).fingerprint256;
          }
        })
        .catch(() => log("renewal_failed", {}, true))
        .finally(() => {
          renewal = undefined;
        });
  }, 3600000);
  return {
    store,
    port: addr.port,
    adminPort: admin
      ? (admin.address() as import("node:net").AddressInfo).port
      : undefined,
    get fingerprint() {
      return fingerprint;
    },
    reload,
    async stop() {
      stopping = true;
      mdns?.stop();
      clearInterval(watchCertificate);
      clearInterval(maintenance);
      clearInterval(timerBackup);
      for (const vault of pending.keys()) wake(vault);
      const timer = setTimeout(() => {
        server.closeAllConnections();
        admin?.closeAllConnections();
      }, 10000);
      await Promise.all(
        [server, admin].map(
          (s) => new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())),
        ),
      );
      clearTimeout(timer);
      while (active) await new Promise((r) => setTimeout(r, 10));
      await scheduled;
      await renewal;
      await reloading;
      store.close();
      log("stopped");
    },
  };
}
