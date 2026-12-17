import type { Backups } from "./backups.ts";
import { panel, script, css } from "./panel.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Accounts, type User } from "./accounts.ts";
import { requireThat, Problem } from "./config.ts";
import { otp } from "./password.ts";

const setupPage =
  '<!doctype html><meta charset="utf-8"><title>Notible setup</title><main><h1>Set up Notible Server</h1><p>Use the one-time setup code from the server console. Store your workspace key separately. Only your devices have it.</p><form><label>Setup code <input name="code" required autocomplete="off"></label><label>Owner username <input name="username" required autocomplete="username"></label><label>Password <input type="password" minlength="12" name="password" autocomplete="new-password" required></label><button>Create owner</button></form><pre role="status"></pre></main><script src="/setup.js"></script>';
const setupScript =
  'document.querySelector("form").onsubmit=async e=>{e.preventDefault();const f=e.target;const r=await fetch("/admin/api/setup",{method:"POST",headers:{"X-Notible-Admin":"1","Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(f))) });const v=await r.json();if(r.ok)f.remove();document.querySelector("pre").textContent=r.ok?"Save these account recovery codes now. They are shown once.\\n"+v.recovery.join("\\n")+"\\nVault: "+v.vault+"\\nUse the accounts guide to enable TOTP and pair your first device.":v.error}';
const cookie = "__Host-notible=";
const flags = "; HttpOnly; Secure; SameSite=Strict; Path=/";
export function adminHandler(
  a: Accounts,
  address: (req: IncomingMessage, admin: boolean) => string,
  read: (req: IncomingMessage) => Promise<any>,
  backups: Backups,
  pause: <T>(fn: () => Promise<T>) => Promise<T>,
) {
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
    try {
      const ip = address(req, true);
      const [path, query] = (req.url ?? "").split("?");
      const post = req.method === "POST";
      if (
        req.method === "GET" &&
        a.onboarded() &&
        ["/", "/backups", "/backups.js", "/backups.css"].includes(path)
      ) {
        const style = path === "/backups.css",
          js = path === "/backups.js";
        res.writeHead(200, {
          "Content-Type": style
            ? "text/css"
            : js
              ? "application/javascript"
              : "text/html; charset=utf-8",
        });
        res.end(style ? css : js ? script : panel);
        return;
      }
      requireThat(post || req.method === "GET", 405, "Unsupported method");
      if (!post && (path === "/" || path === "/setup.js") && !a.onboarded()) {
        const js = path === "/setup.js";
        res.writeHead(200, {
          "Content-Type": js
            ? "application/javascript"
            : "text/html; charset=utf-8",
        });
        res.end(js ? setupScript : setupPage);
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
        if (action === "login" || action === "setup") a.throttle(action, ip);
      }
      const input = post ? await read(req) : {};
      if (post && action === "setup")
        return send(
          await a.setup(input.code, input.username, input.password),
          201,
        );
      requireThat(a.onboarded(), 503, "Onboarding required");
      if (post && action === "login") {
        const value = await a.login(input);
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
    }
  };
}
