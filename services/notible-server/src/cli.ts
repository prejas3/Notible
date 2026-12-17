#!/usr/bin/env node
import { config, type Settings, Problem, requireThat } from "./config.ts";
import { Store } from "./store.ts";
import { Accounts } from "./accounts.ts";
import { passwordSource } from "./password.ts";
import { backup, DatabaseSync } from "node:sqlite";
import { location } from "./files.ts";
import { join, dirname, resolve } from "node:path";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

async function snapshot(db: Store, parent: string) {
  requireThat(!!parent, 400, "Supply a private backup directory");
  const dir = join(resolve(parent), randomUUID());
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "notible-server.db");
  await backup(db.db, path);
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    const files = copy.prepare("SELECT hash FROM files").iterate();
    for (const row of files) {
      const hash = String(row.hash),
        dest = location(join(dir, "blobs"), hash);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      copyFileSync(location(db.root, hash), dest);
    }
    writeFileSync(join(dir, "COMPLETE"), "Notible data snapshot v1\n", {
      flag: "wx",
      mode: 0o600,
    });
    return { dir };
  } finally {
    copy.close();
  }
}

export async function execute(
  c: Settings,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  const [group, action, id, option] = args;
  const db = new Store(c, true),
    a = new Accounts(db);
  try {
    if (group === "status")
      return {
        ready: db.health(),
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
    if (group === "backup") {
      const result = await snapshot(db, action);
      a.audit("cli", "backup.created");
      return result;
    }
    throw new Problem(
      400,
      "Unknown command or missing arguments. See docs/accounts.md",
    );
  } finally {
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
