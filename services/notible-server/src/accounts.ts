import { randomUUID, randomBytes } from "node:crypto";
import { Problem, requireThat } from "./config.ts";
import type { Store, Device } from "./store.ts";
import {
  Passwords,
  digest,
  equal,
  random,
  step,
  seal,
  unseal,
} from "./password.ts";

const attemptLimit = 10,
  minute = 60000,
  day = 1440 * minute;
export type User = { id: string; username: string; owner: number };
export type Login = {
  username: string;
  password: string;
  totp?: string;
  recovery?: string;
};
function grouped() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const text = Array.from(randomBytes(8), (b) => chars[b % 32]).join("");
  return text.slice(0, 4) + "-" + text.slice(4);
}
function denied(): never {
  throw new Problem(401, "Invalid credentials");
}
export class Accounts {
  db: Store;
  passwords = new Passwords();
  setupCode = "";
  constructor(db: Store) {
    this.db = db;
  }
  onboarded() {
    return !!this.db.one("SELECT 1 FROM accounts WHERE owner=1");
  }
  audit(actor: string, event: string, detail: Record<string, unknown> = {}) {
    this.db.run(
      "INSERT INTO audit(at,actor,event,detail) VALUES(?,?,?,?)",
      this.db.now(),
      actor,
      event,
      JSON.stringify(detail),
    );
  }
  settings() {
    const db = this.db;
    db.transaction(() => {
      for (const name of [
        "name",
        "host",
        "port",
        "domain",
        "adminHost",
        "adminPort",
        "tls",
        "behindProxy",
        "trustedProxies",
        "atRest",
        "maxBytes",
        "maxBlobs",
        "quotaBytes",
        "freeBytes",
        "requestsPerMinute",
        "polls",
        "days",
        "revisions",
        "logLevel",
        "acmeChallenge",
        "acmePort",
        "dnsProvider",
      ] as const) {
        const value = JSON.stringify(db.c[name]);
        const old = db.one("SELECT value FROM applied WHERE name=?", name);
        if (old && old.value !== value)
          this.audit("system", "setting.changed", {
            name,
            previous: JSON.parse(old.value),
            value: db.c[name],
          });
        db.run("INSERT OR REPLACE INTO applied VALUES(?,?)", name, value);
      }
    });
  }
  prune() {
    const db = this.db,
      now = db.now();
    db.run("DELETE FROM audit WHERE at<?", now - 365 * day);
    db.run(
      "DELETE FROM sessions WHERE seen<=? OR created<=?",
      now - day / 2,
      now - 7 * day,
    );
    db.run("DELETE FROM pairing WHERE expires<=?", now);
    db.run("DELETE FROM throttles WHERE until<?", now - day);
    db.run("UPDATE devices SET ip=NULL WHERE seen<?", now - 14 * day);
  }
  // The admin listener shares one Accounts instance. Check and reserve
  // synchronously, before yielding to the body reader or password verifier.
  private pendingLogins = new Map<string, number>();
  reserveLogin(ip: string) {
    const failures = this.throttle("login", ip, true);
    const pending = this.pendingLogins.get(ip) ?? 0;
    requireThat(failures + pending < attemptLimit, 429, "Try again later");
    this.pendingLogins.set(ip, pending + 1);
    return () => {
      const remaining = this.pendingLogins.get(ip)! - 1;
      if (remaining) this.pendingLogins.set(ip, remaining);
      else this.pendingLogins.delete(ip);
    };
  }
  throttle(action: string, ip: string, checkOnly = false) {
    const db = this.db,
      bucket = action + ":" + ip,
      now = db.now();
    const b = db.one("SELECT * FROM throttles WHERE bucket=?", bucket);
    if (!b || now >= b.until) {
      if (checkOnly) return 0;
      db.run(
        "INSERT OR REPLACE INTO throttles VALUES(?,?,?,?)",
        bucket,
        1,
        now + 10 * minute,
        b && now - b.until < 10 * minute && b.level ? b.level : 0,
      );
      return 1;
    }
    if (b.attempts >= attemptLimit) {
      if (b.attempts === attemptLimit)
        db.run(
          "UPDATE throttles SET attempts=11,level=min(level+1,6),until=? WHERE bucket=?",
          Math.max(b.until, now + 10 * minute * 2 ** Math.min(b.level, 5)),
          bucket,
        );
      throw new Problem(429, "Try again later");
    }
    if (checkOnly) return Number(b.attempts);
    db.run("UPDATE throttles SET attempts=attempts+1 WHERE bucket=?", bucket);
    return Number(b.attempts) + 1;
  }
  recovery(user: string) {
    const codes = Array.from({ length: 10 }, () =>
      randomBytes(16).toString("hex"),
    );
    this.db.run("DELETE FROM recovery WHERE user=?", user);
    // Invalidate the owner's acknowledgement whenever a new set is issued.
    this.db.run(
      "INSERT OR REPLACE INTO settings VALUES(?,?)",
      "panel.codes." + user,
      randomUUID(),
    );
    for (const code of codes)
      this.db.run("INSERT INTO recovery VALUES(?,?)", digest(code), user);
    return codes;
  }
  async create(
    username: string,
    password: string,
    actor: string,
    owner = false,
  ) {
    requireThat(
      typeof username === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(username),
      400,
      "Invalid username",
    );
    const encoded = await this.passwords.encode(password);
    const db = this.db,
      id = randomUUID(),
      vault = randomUUID();
    return db.transaction(() => {
      requireThat(
        owner !== this.onboarded() &&
          !db.one("SELECT 1 FROM accounts WHERE username=?", username),
        409,
        "Account unavailable",
      );
      db.run(
        "INSERT INTO accounts(id,username,owner,password) VALUES(?,?,?,?)",
        id,
        username,
        Number(owner),
        encoded,
      );
      db.run("INSERT INTO ownership VALUES(?,?)", vault, id);
      this.audit(actor, owner ? "owner.created" : "user.created", {
        user: id,
        vault,
      });
      return { id, vault, recovery: this.recovery(id) };
    });
  }
  async setup(code: string, username: string, password: string) {
    requireThat(!this.onboarded(), 409, "Already configured");
    if (
      !this.setupCode ||
      typeof code !== "string" ||
      !equal(this.setupCode, code)
    ) {
      this.audit("anonymous", "setup.failed");
      denied();
    }
    const created = await this.create(username, password, "setup", true);
    this.setupCode = "";
    return created;
  }
  async reset(
    username: string,
    password: string,
    actor = "cli",
    session?: string,
  ) {
    const db = this.db,
      hash = await this.passwords.encode(password);
    return db.transaction(() => {
      const user = db.one("SELECT id FROM accounts WHERE username=?", username);
      if (session)
        requireThat(
          this.session(session).id === user?.id,
          403,
          "Invalid session",
        );
      requireThat(user, 404, "Unknown user");
      db.run(
        "UPDATE accounts SET password=?,totp=NULL,failures=0,locked=0,lastStep=-1 WHERE id=?",
        hash,
        user.id,
      );
      db.run("DELETE FROM sessions WHERE user=?", user.id);
      db.run("DELETE FROM pairing WHERE user=?", user.id);
      this.audit(actor, "password.reset", { user: user.id });
      return { recovery: this.recovery(user.id) };
    });
  }
  async login(input: Login) {
    const db = this.db;
    const name = typeof input.username === "string" ? input.username : "";
    const before = db.one(
      "SELECT id,password FROM accounts WHERE username=?",
      name,
    );
    const ok = await this.passwords.verify(input.password, before?.password);
    const token = random();
    const success = db.transaction(() => {
      const now = db.now();
      const row = db.one("SELECT * FROM accounts WHERE username=?", name);
      if (
        !row ||
        row.disabled ||
        row.password !== before?.password ||
        row.locked > now
      ) {
        this.audit(row?.id ?? "anonymous", "login.failed");
        return false;
      }
      const recovery =
        typeof input.recovery === "string" &&
        !!db.run(
          "DELETE FROM recovery WHERE user=? AND hash=?",
          row.id,
          digest(input.recovery),
        ).changes;
      const counter =
        ok && row.totp && typeof input.totp === "string"
          ? step(unseal(row.totp, row.id, db.key), input.totp, now)
          : -1;
      if (!recovery && (!ok || (row.totp && counter <= row.lastStep))) {
        const count = row.failures + 1;
        db.run(
          "UPDATE accounts SET failures=?,locked=? WHERE id=?",
          count >= 5 ? 0 : count,
          count >= 5 ? now + 15 * minute : 0,
          row.id,
        );
        this.audit(row.id, count >= 5 ? "login.locked" : "login.failed");
        return false;
      }
      db.run(
        "UPDATE accounts SET failures=0,locked=0,lastStep=max(lastStep,?) WHERE id=?",
        counter,
        row.id,
      );
      if (recovery) db.run("DELETE FROM sessions WHERE user=?", row.id);
      db.run(
        "INSERT INTO sessions VALUES(?,?,?,?,?)",
        digest(token),
        row.id,
        now,
        now,
        Number(recovery),
      );
      this.audit(row.id, recovery ? "login.recovered" : "login.success");
      return true;
    });
    if (!success) denied();
    return token;
  }
  session(token: string): User {
    const db = this.db,
      now = db.now(),
      hash = digest(token);
    const row = db.one(
      "SELECT s.hash,a.id,a.username,a.owner FROM accounts a JOIN sessions s ON a.id=s.user WHERE s.hash=? AND a.disabled=0 AND s.created>? AND s.seen>?",
      hash,
      now - 7 * day,
      now - day / 2,
    );
    if (!row || !equal(hash, row.hash)) denied();
    db.run("UPDATE sessions SET seen=? WHERE hash=?", now, hash);
    return { id: row.id, username: row.username, owner: row.owner };
  }
  async changePassword(sid: string, current: string, password: string) {
    const u = this.session(sid);
    const previous = this.db.one(
      "SELECT password FROM accounts WHERE id=?",
      u.id,
    ).password;
    requireThat(
      typeof current === "string" &&
        (await this.passwords.verify(current, previous)),
      403,
      "Incorrect current password",
    );
    const hash = await this.passwords.encode(password);
    this.db.transaction(() => {
      requireThat(this.session(sid).id === u.id, 403, "Invalid session");
      requireThat(
        this.db.run(
          "UPDATE accounts SET password=? WHERE id=? AND password=?",
          hash,
          u.id,
          previous,
        ).changes,
        409,
        "Password changed",
      );
      this.db.run("DELETE FROM sessions WHERE user=?", u.id);
      this.audit(u.id, "password.changed");
    });
  }
  async recover(sid: string, password: string) {
    const u = this.session(sid);
    requireThat(
      this.db.one("SELECT recovered FROM sessions WHERE hash=?", digest(sid))
        ?.recovered,
      403,
      "Log in with a recovery code first",
    );
    return this.reset(u.username, password, u.id, sid);
  }
  renewCodes(sid: string) {
    const u = this.session(sid);
    requireThat(
      this.db.one("SELECT created FROM sessions WHERE hash=?", digest(sid))
        .created >
        this.db.now() - 5 * minute,
      403,
      "Sign in again",
    );
    return this.db.transaction(() => {
      this.audit(u.id, "recovery.replaced");
      return { recovery: this.recovery(u.id) };
    });
  }
  logout(token: string) {
    this.db.run("DELETE FROM sessions WHERE hash=?", digest(token));
  }
  enroll(user: User, secret: string, code: string) {
    requireThat(
      typeof code === "string" &&
        typeof secret === "string" &&
        /^[A-Z2-7]{32}$/.test(secret),
      400,
      "Invalid enrollment",
    );
    const counter = step(secret, code, this.db.now());
    requireThat(counter >= 0, 400, "Incorrect verification code");
    return this.db.transaction(() => {
      requireThat(
        this.db.run(
          "UPDATE accounts SET totp=?,lastStep=? WHERE id=? AND totp IS NULL",
          seal(secret, user.id, this.db.key),
          counter,
          user.id,
        ).changes,
        409,
        "Already enrolled",
      );
      this.db.run("DELETE FROM sessions WHERE user=?", user.id);
      this.audit(user.id, "totp.enabled");
      return { recovery: this.recovery(user.id) };
    });
  }
  users() {
    return this.db.all(
      "SELECT id,username,owner,disabled,quota,totp IS NOT NULL AS mfa FROM accounts",
    );
  }
  vaults(user: string) {
    return this.db
      .all("SELECT vault FROM ownership WHERE user=?", user)
      .map((r) => r.vault as string);
  }
  vault(user: string) {
    const vault = randomUUID();
    requireThat(
      this.db.one("SELECT 1 FROM accounts WHERE id=? AND disabled=0", user),
      404,
      "Unknown user",
    );
    this.db.run("INSERT INTO ownership VALUES(?,?)", vault, user);
    this.audit(user, "vault.created", { vault });
    return { vault };
  }
  manage(actor: string, user: string, disabled: boolean, quota: number) {
    requireThat(
      typeof disabled === "boolean" &&
        Number.isSafeInteger(quota) &&
        quota >= 0,
      400,
      "Invalid policy",
    );
    const db = this.db;
    db.transaction(() => {
      const old = db.one(
        "SELECT quota,disabled FROM accounts WHERE id=? AND owner=0",
        user,
      );
      requireThat(old, 404, "Unknown member");
      db.run(
        "UPDATE accounts SET disabled=?,quota=? WHERE id=?",
        Number(disabled),
        quota,
        user,
      );
      if (disabled) {
        this.revokeAll(actor, user);
        db.run("DELETE FROM sessions WHERE user=?", user);
        // API tokens are not tied to a device: revoke the ones that read
        // this member's vaults too, or they would outlive the account.
        for (const vault of this.vaults(user))
          db.run(
            "UPDATE credentials SET revoked=? WHERE device IS NULL AND revoked IS NULL AND scope=?",
            db.now(),
            "vault:" + vault + ":read-ciphertext",
          );
      }
      this.audit(actor, "user.changed", {
        user,
        previous: old,
        disabled,
        quota,
      });
    });
  }
  issuePair(actor: string, vault: string) {
    const db = this.db,
      code = grouped(),
      expires = db.now() + 10 * minute;
    const row = db.one(
      "SELECT o.user FROM ownership o JOIN accounts a ON o.user=a.id WHERE o.vault=? AND a.disabled=0",
      vault,
    );
    requireThat(row, 404, "Unknown vault");
    db.run(
      "INSERT INTO pairing VALUES(?,?,?,?)",
      digest(code),
      row.user,
      vault,
      expires,
    );
    this.audit(actor, "pair.created", { vault });
    return { code, vault, expires };
  }
  async pair(code: string, name = "Device", ip = "") {
    requireThat(
      typeof name === "string" && /^[^\x00-\x1f]{1,64}$/.test(name),
      400,
      "Invalid device name",
    );
    const db = this.db,
      now = db.now();
    const result = db.transaction(() => {
      const row = db.one(
        "DELETE FROM pairing WHERE hash=? AND expires>? RETURNING user,vault",
        digest(code.toUpperCase().replace(/[-\s]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2")),
        now,
      );
      if (!row) {
        this.audit("anonymous", "pair.failed");
        return;
      }
      const id = randomUUID();
      db.run(
        "INSERT INTO devices VALUES(?,?,?,?,?,?,?,NULL)",
        id,
        row.user,
        row.vault,
        name,
        now,
        now,
        ip,
      );
      this.audit(row.user, "device.paired", { device: id, vault: row.vault });
      return {
        ...this.mint(id, "device", now + 180 * day),
        device: id,
        vault: row.vault,
      };
    });
    if (!result) denied();
    return result;
  }

  private mint(device: string | null, scope: string, expires: number | null) {
    const token = (device ? "nts_d_" : "nts_a_") + random(),
      id = randomUUID();
    this.db.run(
      "INSERT INTO credentials VALUES(?,?,?,?,?,NULL,NULL)",
      digest(token),
      id,
      device,
      scope,
      expires,
    );
    return { id, token, scope, expires };
  }
  api(actor: string, scope: string, days: number) {
    requireThat([0, 30, 90, 365].includes(days), 400, "Invalid token lifetime");
    const vault =
      typeof scope === "string" &&
      /^vault:([a-zA-Z0-9_-]+):read-ciphertext$/.exec(scope);
    requireThat(
      scope === "server:admin" ||
        scope === "server:mcp" ||
        scope === "server:read" ||
        (vault &&
          this.db.one("SELECT 1 FROM ownership WHERE vault=?", vault[1])),
      400,
      "Invalid scope",
    );
    const result = this.mint(
      null,
      scope,
      days ? this.db.now() + days * day : null,
    );
    this.audit(actor, "token.created", { id: result.id, scope, days });
    return result;
  }
  tokens() {
    return this.db.all(
      "SELECT id,scope,expires,revoked FROM credentials WHERE device IS NULL",
    );
  }
  revokeToken(actor: string, id: string) {
    requireThat(
      this.db.run(
        "UPDATE credentials SET revoked=? WHERE id=? AND device IS NULL AND revoked IS NULL",
        this.db.now(),
        id,
      ).changes,
      404,
      "Unknown token",
    );
    this.audit(actor, "token.revoked", { id });
  }
  rotateToken(actor: string, id: string) {
    return this.db.transaction(() => {
      const row = this.db.one(
        "SELECT * FROM credentials WHERE id=? AND device IS NULL AND revoked IS NULL AND (expires IS NULL OR expires>?)",
        id,
        this.db.now(),
      );
      requireThat(row, 404, "Unknown token");
      this.revokeToken(actor, id);
      const result = this.mint(null, row.scope, row.expires);
      this.audit(actor, "token.rotated", { id, replacement: result.id });
      return result;
    });
  }
  credential(token: string) {
    const db = this.db,
      now = db.now();
    const row = db.one(
      "SELECT c.hash,c.id,c.device,c.scope,c.grace,c.revoked,c.expires,d.vault,d.revoked AS removed,a.disabled FROM credentials c LEFT JOIN devices d ON c.device=d.id LEFT JOIN accounts a ON d.user=a.id WHERE c.hash=?",
      digest(token),
    );
    if (row?.device && (row.removed != null || row.disabled))
      throw new Problem(401, "This device was removed from the server");
    if (
      !row ||
      !equal(row.hash, digest(token)) ||
      row.revoked != null ||
      (row.expires != null && row.expires <= now) ||
      (row.grace != null && row.grace <= now)
    )
      denied();
    return row;
  }
  authenticate(token: string): Device {
    const row = this.credential(token);
    if (!row.device) {
      const vault = /^vault:([a-zA-Z0-9_-]+):read-ciphertext$/.exec(row.scope);
      requireThat(vault, 403, "Vault scope required");
      return { id: row.id, vault: vault[1], readOnly: true };
    }
    const now = this.db.now();
    if (row.grace == null)
      this.db.run(
        "UPDATE credentials SET expires=? WHERE id=?",
        now + 180 * day,
        row.id,
      );
    this.db.run("UPDATE devices SET seen=? WHERE id=?", now, row.device);
    return { id: row.device, vault: row.vault, credential: row.id };
  }
  async rotate(device: Device) {
    const db = this.db,
      now = db.now();
    return db.transaction(() => {
      const row = db.one(
        "SELECT * FROM credentials WHERE id=? AND device=? AND revoked IS NULL AND expires>?",
        device.credential!,
        device.id,
        now,
      );
      requireThat(
        row && (row.grace == null || row.grace > now),
        401,
        "Invalid token",
      );
      // A retry with the previous token cannot extend its original grace window.
      db.run(
        "UPDATE credentials SET grace=? WHERE device=? AND grace IS NULL AND revoked IS NULL",
        now + 5 * minute,
        device.id,
      );
      const result = this.mint(device.id, "device", now + 180 * day);
      this.audit(device.id, "device.rotated");
      return result;
    });
  }
  describe(device: Device) {
    const row = this.db.one("SELECT name FROM devices WHERE id=?", device.id);
    return { name: row?.name as string | undefined };
  }
  /** Disconnect in the app: a device removes itself. */
  leave(device: Device) {
    this.revoke(device.id, device.id);
  }
  /** "Add a device" on a paired device: a code for its own vault. */
  invite(device: Device) {
    return this.issuePair(device.id, device.vault);
  }
  devices(user?: string) {
    return this.db.all(
      "SELECT id,user,vault,name,seen,paired,ip,revoked FROM devices WHERE (? IS NULL OR user=?)",
      user ?? null,
      user ?? null,
    );
  }
  revoke(actor: string, id: string, user?: string) {
    requireThat(
      this.db.run(
        "UPDATE devices SET revoked=? WHERE id=? AND revoked IS NULL AND (? IS NULL OR user=?)",
        this.db.now(),
        id,
        user ?? null,
        user ?? null,
      ).changes,
      404,
      "Unknown device",
    );
    this.audit(actor, "device.revoked", { device: id });
  }
  revokeAll(actor: string, user: string) {
    this.db.run(
      "UPDATE devices SET revoked=? WHERE user=? AND revoked IS NULL",
      this.db.now(),
      user,
    );
    this.db.run("DELETE FROM pairing WHERE user=?", user);
    this.audit(actor, "devices.revoked", { user });
  }
  events(since = 0) {
    return this.db
      .all("SELECT * FROM audit WHERE seq>? ORDER BY seq LIMIT 1000", since)
      .map((row) => ({ ...row, detail: JSON.parse(row.detail) }));
  }
}
