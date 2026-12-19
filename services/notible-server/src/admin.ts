import type { Backups } from "./backups.ts";
import {
  page,
  asset,
  settings,
  saveSettings,
  version,
  recordRelease,
  checkRelease,
  lastCheck,
} from "./panel.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Accounts, type User } from "./accounts.ts";
import { requireThat, Problem } from "./config.ts";
import { connect } from "node:net";
import { otp } from "./password.ts";

const cookie = "__Host-notible=";
const flags = "; HttpOnly; Secure; SameSite=Strict; Path=/";
export function adminHandler(
  a: Accounts,
  address: (req: IncomingMessage, admin: boolean) => string,
  read: (req: IncomingMessage) => Promise<any>,
  backups: Backups,
  pause: <T>(fn: () => Promise<T>) => Promise<T>,
  runtime: {
    wake: (vault: string) => void;
    recent: object[];
    clients: Map<string, string>;
    info: () => { port?: number; listening: boolean };
  },
) {
  recordRelease(a);
  return async function (req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    function send(data: unknown = {}, status = 200) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    }
    let releaseLogin: (() => void) | undefined;
    try {
      const ip = address(req, true);
      const [path, query] = (req.url ?? "").split("?");
      const post = req.method === "POST";
      requireThat(post || req.method === "GET", 405, "Unsupported method");
      if (!post && path === "/favicon.ico") {
        res.writeHead(204).end();
        return;
      }
      if (
        !post &&
        ["/", "/backups", "/panel.css", "/panel.js"].includes(path)
      ) {
        const js = path === "/panel.js",
          style = path === "/panel.css";
        const body = js || style ? asset(js) : page(!a.onboarded());
        res.writeHead(200, {
          "Content-Type":
            (style ? "text/css" : js ? "application/javascript" : "text/html") +
            "; charset=utf-8",
        });
        res.end(body);
        return;
      }
      requireThat(path.startsWith("/admin/api/"), 404, "Unknown route");
      const action = path.slice(11);
      if (post) {
        requireThat(
          req.headers["x-notible-admin"] === "1" &&
            (!req.headers.origin ||
              req.headers.origin === "https://" + req.headers.host),
          403,
          "Same-origin request required",
        );
        if (action === "setup") a.throttle(action, ip);
        if (action === "login") releaseLogin = a.reserveLogin(ip);
      }
      const input = post ? await read(req) : {};
      if (post && action === "setup")
        return send(
          await a.setup(input.code, input.username, input.password),
          201,
        );
      requireThat(a.onboarded(), 503, "Onboarding required");
      if (post && action === "login") {
        const value = await a.login(input).catch((error) => {
          if (error instanceof Problem && error.status === 401)
            a.throttle("login", ip);
          throw error;
        });
        res.setHeader("Set-Cookie", cookie + value + flags);
        return send({ ok: true });
      }
      const bearer = /^Bearer ([!-~]+)$/.exec(
        req.headers.authorization ?? "",
      )?.[1];
      const sid =
        req.headers.cookie
          ?.split(/;\s*/)
          .find((x) => x.startsWith(cookie))
          ?.slice(cookie.length) ?? "";
      let user: User;
      if (bearer) {
        const row = a.credential(bearer);
        if (req.headers["x-notible-mcp"])
          requireThat(row.scope === "server:mcp", 403, "MCP token required");
        // Never promote the management bridge to the generic owner path.
        if (row.scope === "server:mcp") {
          if (!post && action === "status") {
            a.audit(row.id, "mcp.status");
            const { busy, last } = backups.status();
            return send({
              ready: a.db.health(),
              version,
              backupBusy: busy,
              lastBackup: last?.created ?? null,
            });
          }
          if (!post && action === "storage") {
            const { freeBytes, warnings, backupTime } = backups.status();
            const usage = a.db.one(
              "SELECT coalesce(sum(bytes),0) AS usedBytes, coalesce(max(bytes),0) AS largestVaultBytes, coalesce(sum(total),0) AS blobs FROM vaults",
            );
            a.audit(row.id, "mcp.storage");
            // Omit paths, configured targets, account identities and vault IDs.
            return send({
              ...usage,
              quotaBytesPerVault: a.db.c.quotaBytes,
              maxBlobsPerVault: a.db.c.maxBlobs,
              freeBytes,
              backupTime,
              warnings,
            });
          }
          if (post && action === "updates/check") {
            await checkRelease(a, row.id);
            return send({ version, ...lastCheck(a) });
          }
          if (!post && action === "devices") {
            a.audit(row.id, "mcp.devices");
            return send(
              a
                .devices()
                .map(({ id, name, seen, revoked }) => ({
                  id,
                  name,
                  seen,
                  revoked,
                })),
            );
          }
          if (post && action === "devices/revoke") {
            requireThat(typeof input.id === "string", 400, "Missing device");
            a.revoke(row.id, input.id);
            return send({ ok: true });
          }
          if (post && action === "backups") {
            const { id } = await backups.save(row.id);
            return send({ id }, 201);
          }
          throw new Problem(403, "Insufficient scope");
        }
        requireThat(
          row.scope === "server:admin" ||
            (row.scope === "server:read" &&
              !post &&
              ["status", "devices", "users"].includes(action)),
          403,
          "Insufficient scope",
        );
        user = { id: row.id, username: "service", owner: 1 };
      } else user = a.session(sid);
      const actor = user.id;
      if (!post && action === "status")
        return send({
          ready: a.db.health(),
          onboarded: true,
          ...(user.owner ? { backups: backups.status() } : {}),
        });
      if (!post && action === "devices")
        return send(a.devices(user.owner ? undefined : actor));
      if (!post && action === "me" && !bearer)
        return send({ ...user, vaults: a.vaults(actor) });
      if (post && action === "logout" && !bearer) {
        a.logout(sid);
        res.setHeader("Set-Cookie", cookie + flags + "; Max-Age=0");
        return send({ ok: true });
      }
      if (post && action === "recovery" && !bearer)
        return send(a.renewCodes(sid));
      if (post && action === "password/change" && !bearer) {
        a.throttle("change", ip);
        await a.changePassword(sid, input.current, input.password);
        return send({ ok: true });
      }
      if (post && action === "password" && !bearer)
        return send(await a.recover(sid, input.password));
      if (post && action === "totp/start" && !bearer) {
        const generator = otp();
        generator.label = user.username;
        return send({
          secret: generator.secret.base32,
          uri: generator.toString(),
        });
      }
      if (post && action === "totp/confirm" && !bearer) {
        a.throttle("totp", ip);
        return send(a.enroll(user, input.secret, input.code));
      }
      if (post && action === "vaults" && !bearer)
        return send(a.vault(actor), 201);
      if (post && action === "pair") {
        requireThat(
          typeof input.vault === "string" &&
            (user.owner || a.vaults(actor).includes(input.vault)),
          403,
          "Unknown vault",
        );
        return send(a.issuePair(actor, input.vault), 201);
      }
      if (post && action === "devices/revoke") {
        requireThat(typeof input.id === "string", 400, "Missing device");
        a.revoke(actor, input.id, user.owner ? undefined : actor);
        return send({ ok: true });
      }
      if (post && action === "devices/revoke-all") {
        const target = user.owner ? input.user : actor;
        requireThat(typeof target === "string", 400, "Missing user");
        a.revokeAll(actor, target);
        return send({ ok: true });
      }
      requireThat(user.owner, 403, "Owner required");
      if (
        bearer &&
        [
          "overview",
          "logs",
          "events",
          "settings",
          "users/reset",
          "devices/rename",
          "history",
          "history/restore",
          "listener",
        ].includes(action)
      )
        throw new Problem(403, "Owner session required");
      if (!bearer) {
        const db = a.db,
          c = db.c;
        const codesKey = "panel.codes." + actor;
        const codes = () =>
          db.one("SELECT 1 FROM recovery WHERE user=? LIMIT 1", actor)
            ? (db.one("SELECT value FROM settings WHERE key=?", codesKey)?.value ?? "legacy")
            : null;
        if (post && action === "checklist") {
          if (input.plan !== undefined) {
            requireThat(["lan", "serve", "advanced"].includes(input.plan), 400, "Invalid plan");
            db.run("INSERT OR REPLACE INTO settings VALUES('panel.plan',?)", input.plan);
          } else {
            requireThat(input.codes != null && input.codes === codes(), 409, "Refresh and check your current recovery codes.");
            db.run("INSERT OR REPLACE INTO settings VALUES(?,?)", codesKey, "saved");
          }
          return send({ ok: true });
        }
        if (!post && action === "overview")
          return send({
            version,
            codes: codes(),
            plan: db.one("SELECT value FROM settings WHERE key='panel.plan'")?.value,
            release: lastCheck(a),
            ...runtime.info(),
            certificateExpiry:
              (
                (
                  req.socket as import("node:tls").TLSSocket
                ).getCertificate?.() as
                  import("node:tls").PeerCertificate | undefined
              )?.valid_to ?? null,
            host: c.host,
            adminHost: c.adminHost,
            tls: c.tls,
            domain: c.domain,
            behindProxy: c.behindProxy,
            name: c.name,
            atRest: !!db.key,
            days: c.days,
            revisions: c.revisions,
            retention: [c.keepDaily, c.keepWeekly, c.keepMonthly],
            schema: db.one("PRAGMA user_version").user_version,
            clients: Object.fromEntries(runtime.clients),
            ready: db.health(),
            snapshots: Object.fromEntries(
              db
                .all(
                  "SELECT d.id,h.mtime FROM devices d JOIN heads h ON d.vault=h.vault AND h.name='device-'||d.id||'.json' WHERE h.deleted=0",
                )
                .map((row) => [row.id, row.mtime]),
            ),
            vaults: db.all(
              "SELECT v.vault,v.bytes,v.total,o.user FROM vaults v LEFT JOIN ownership o USING(vault)",
            ),
            backups: backups.status(),
          });
        if (post && action === "updates/check")
          return send(await checkRelease(a, actor));
        if (!post && action === "updates")
          return send(
            db.all(
              "SELECT at,event,detail FROM audit WHERE event IN ('release.changed','setting.saved','setting.changed','storage.changed') ORDER BY seq DESC LIMIT 100",
            ),
          );
        if (!post && action === "listener") {
          const { port, listening } = runtime.info();
          requireThat(port && listening, 503, "Sync listener unavailable");
          const reachable = await new Promise<boolean>((resolve) => {
            const socket = connect({
              host:
                c.host === "0.0.0.0"
                  ? "127.0.0.1"
                  : c.host === "::"
                    ? "::1"
                    : c.host,
              port,
            });
            const finish = (ok: boolean) => {
              socket.destroy();
              resolve(ok);
            };
            socket.setTimeout(3000, () => finish(false));
            socket.once("connect", () => finish(true));
            socket.once("error", () => finish(false));
          });
          return send({ listening: reachable, ready: db.health() });
        }
        if (!post && action === "logs") return send(runtime.recent);
        if (!post && action === "events")
          return send(
            db.all("SELECT * FROM audit ORDER BY seq DESC LIMIT 500"),
          );
        if (action === "settings")
          return send(post ? saveSettings(a, actor, input) : settings(a));
        if (post && action === "users/reset") {
          const member = db.one(
            "SELECT username FROM accounts WHERE id=? AND owner=0",
            String(input.id),
          );
          requireThat(member, 404, "Unknown member");
          return send(await a.reset(member.username, input.password, actor));
        }
        if (post && action === "devices/rename") {
          const name = typeof input.name === "string" ? input.name.trim() : "";
          requireThat(name && name.length <= 64, 400, "Invalid name");
          db.transaction(() => {
            requireThat(
              db.run(
                "UPDATE devices SET name=? WHERE id=? AND revoked IS NULL",
                name,
                String(input.id),
              ).changes,
              404,
              "Unknown device",
            );
            a.audit(actor, "device.renamed", { device: input.id });
          });
          return send({ ok: true });
        }
        if (!post && action === "history")
          return send(
            db.all(
              "SELECT vault,name,revision,size,mtime,retired FROM history WHERE name GLOB 'device-*.json' AND retired>? ORDER BY retired DESC LIMIT 500",
              db.now() - c.days * 86400000,
            ),
          );
        if (post && action === "history/restore") {
          const { vault, name, revision, confirm } = input;
          requireThat(
            typeof vault === "string" &&
              typeof name === "string" &&
              /^device-[a-zA-Z0-9_-]+\.json$/.test(name) &&
              typeof revision === "string" &&
              confirm === revision,
            400,
            "Confirm device revision",
          );
          const result = await pause(() =>
            backups.exclusive(async () =>
              db.restore(vault, name, revision, actor),
            ),
          );
          runtime.wake(vault);
          return send(result);
        }
      }
      if (!post && action === "backups")
        return send({ status: backups.status(), items: await backups.list() });
      if (post && action === "backups")
        return send(await backups.save(actor), 201);
      if (post && ["backups/verify", "backups/test"].includes(action))
        return send(
          await backups.verify(input.id, action === "backups/test", actor),
        );
      if (post && action === "backups/reclaim") {
        requireThat(
          !bearer && input.confirm === "reclaim",
          403,
          "Confirm reclamation in an owner session",
        );
        return send(await pause(() => backups.reclaim(actor)));
      }
      if (post && action === "backups/restore") {
        requireThat(
          !bearer && input.confirm === input.id && typeof input.id === "string",
          403,
          "Confirm the backup ID in an owner session",
        );
        return send(await pause(() => backups.restore(input.id, actor)));
      }
      if (post && action === "storage") {
        requireThat(!bearer, 403, "Owner session required");
        return send(
          await pause(() => backups.choose(input.key, input.target, actor)),
        );
      }
      if (!post && action === "users")
        return send(a.users().map((u) => ({ ...u, vaults: a.vaults(u.id) })));
      if (post && action === "users")
        return send(await a.create(input.username, input.password, actor), 201);
      if (post && action === "users/update") {
        requireThat(typeof input.user === "string", 400, "Missing user");
        a.manage(actor, input.user, input.disabled, input.quota);
        return send({ ok: true });
      }
      if (!post && action === "tokens") return send(a.tokens());
      if (post && action === "tokens")
        return send(a.api(actor, input.scope, input.days), 201);
      if (post && action === "tokens/rotate")
        return send(a.rotateToken(actor, String(input.id)));
      if (post && action === "tokens/revoke") {
        a.revokeToken(actor, String(input.id));
        return send({ ok: true });
      }
      if (!post && action === "audit") {
        const since = Number(new URLSearchParams(query).get("since") ?? 0);
        requireThat(
          Number.isSafeInteger(since) && since >= 0,
          400,
          "Invalid cursor",
        );
        res.writeHead(200, { "Content-Type": "application/x-ndjson" });
        res.end(
          a
            .events(since)
            .map((x) => JSON.stringify(x) + "\n")
            .join(""),
        );
        return;
      }
      throw new Problem(404, "Unknown route");
    } catch (e) {
      if (res.destroyed) return;
      if (!req.complete) res.setHeader("Connection", "close");
      if (e instanceof Problem) send({ error: e.message }, e.status);
      else send({ error: "Internal error" }, 500);
    } finally {
      releaseLogin?.();
    }
  };
}
