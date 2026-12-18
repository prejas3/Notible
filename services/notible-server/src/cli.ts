#!/usr/bin/env node
import { config, type Settings, Problem, requireThat } from "./config.ts";
import { Store } from "./store.ts";
import { Accounts } from "./accounts.ts";
import { passwordSource } from "./password.ts";
import { Backups } from "./backups.ts";
import { storageLock } from "./storage.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";

export async function execute(
  c: Settings,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  const [group, action, id, option] = args;
  const rollback = group === "backup" && action === "rollback";
  if (rollback) {
    requireThat(id, 400, "Specify the pre-upgrade backup ID");
    requireThat(
      !existsSync(join(c.data, "notible-server.db")),
      409,
      "Rollback requires a fresh data volume",
    );
  }
  const offline = rollback || (group === "backup" && ["restore", "reclaim"].includes(action));
  const db = new Store(c, !offline),
    a = new Accounts(db);
  const b = new Backups(db);
  const unlock = group === "backup" ? undefined : storageLock(c);
  try {
    if (group === "backup") {
      if (action === "reclaim") {
        requireThat(
          id === "--confirm",
          400,
          "Verify the switch first, then use backup reclaim --confirm",
        );
        return await b.reclaim();
      }
      if (action === "list") return b.list();
      if (action === "prepare") return b.prepare();
      if (action === "verify" || action === "test")
        return await b.verify(id, action === "test");
      if (action === "restore") return await b.restore(id);
      if (rollback) return await b.restore(id, "cli", true);
      requireThat(a.onboarded(), 503, "Onboarding required");
      return await b.save("cli", action === "create" ? undefined : action);
    }
    requireThat(unlock, 409, "Storage busy");
    if (group === "status")
      return {
        ready: db.health(),
        backups: b.status(),
        onboarded: a.onboarded(),
        devices: a.devices().length,
      };
    if (
      group === "admin" &&
      (action === "set-password" || action === "reset-password")
    ) {
      const pass = passwordSource(env);
      requireThat(
        pass,
        400,
        "Set NOTIBLE_ADMIN_PASSWORD_FILE or NOTIBLE_ADMIN_PASSWORD",
      );
      await a.passwords.tune();
      const current = db.one("SELECT username FROM accounts WHERE owner=1");
      if (!current) {
        requireThat(action === "set-password", 404, "No owner");
        return await a.create(
          id ?? env.NOTIBLE_ADMIN_USERNAME ?? "owner",
          pass,
          "cli",
          true,
        );
      }
      return await a.reset(id ?? current.username, pass);
    }
    requireThat(a.onboarded(), 503, "Onboarding required");
    if (group === "device") {
      if (action === "list") return a.devices();
      if (action === "pair" && id) return a.issuePair("cli", id);
      if (action === "revoke" && id) {
        a.revoke("cli", id);
        return { ok: true };
      }
      if (action === "revoke-all" && id) {
        a.revokeAll("cli", id);
        return { ok: true };
      }
    }
    if (group === "user" && action === "list")
      return a.users().map((u) => ({ ...u, vaults: a.vaults(u.id) }));
    if (group === "token") {
      if (action === "list") return a.tokens();
      if (action === "create" && id)
        return a.api("cli", id, Number(option ?? 30));
      if (action === "rotate" && id) return a.rotateToken("cli", id);
      if (action === "revoke" && id) {
        a.revokeToken("cli", id);
        return { ok: true };
      }
    }
    if (group === "history" && action && id)
      return db.all(
        "SELECT revision,mtime,retired,size FROM history WHERE vault=? AND name=? AND retired>? ORDER BY seq DESC",
        action,
        id,
        db.now() - c.days * 86400000,
      );
    if (group === "restore" && action && id && option) {
      const result = db.restore(action, id, option);
      // A rollback changes what every device syncs next: record who did it.
      a.audit("cli", "blob.restored", {
        vault: action,
        name: id,
        revision: option,
      });
      return result;
    }
    throw new Problem(
      400,
      "Unknown command or missing arguments. See docs/accounts.md",
    );
  } finally {
    unlock?.();
    db.close();
  }
}
if (import.meta.main) {
  try {
    console.log(
      JSON.stringify(
        await execute(config(), process.argv.slice(2), process.env),
      ),
    );
  } catch (error) {
    console.error(
      error instanceof Problem
        ? error.message
        : "Command failed. Check configuration and storage.",
    );
    process.exitCode = 1;
  }
}
