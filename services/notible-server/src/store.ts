import { localData, paths, storageLock } from "./storage.ts";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { join, dirname } from "node:path";
import {
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  statfsSync,
  readdirSync,
  openSync,
  closeSync,
  fsyncSync,
} from "node:fs";
import { location, type FileRef } from "./files.ts";
import { requireThat, type Settings, volumeKey } from "./config.ts";
import { snapshotBeforeMigration } from "./upgrade.ts";

export type Device = {
  vault: string;
  id: string;
  readOnly?: boolean;
  credential?: string;
};
export type Change = {
  seq: number;
  name: string;
  revision: string;
  size: number;
  mtime: number;
  deleted: number;
};
type Head = Change & FileRef;
export type Write = {
  name: string;
  device: Device;
  match: string;
  key: string;
  signature: string;
};
const day = 86400000;
const migrations = [
  String.raw`
CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE vaults(vault TEXT PRIMARY KEY,seq INTEGER DEFAULT 0,floor INTEGER DEFAULT 0,bytes INTEGER DEFAULT 0,total INTEGER DEFAULT 0);
CREATE TABLE files(hash TEXT PRIMARY KEY,salt TEXT);
CREATE TABLE heads(vault TEXT,name TEXT,revision TEXT,hash TEXT REFERENCES files,size INTEGER,mtime INTEGER,seq INTEGER,deleted INTEGER,PRIMARY KEY(vault,name));
CREATE INDEX live ON heads(vault,deleted,name);
CREATE INDEX head_hash ON heads(hash);
CREATE TABLE history(vault TEXT,name TEXT,revision TEXT,hash TEXT REFERENCES files,size INTEGER,mtime INTEGER,seq INTEGER,retired INTEGER,PRIMARY KEY(vault,name,seq));
CREATE INDEX history_hash ON history(hash);
CREATE INDEX retired ON history(retired);
CREATE TABLE feed(vault TEXT,seq INTEGER,name TEXT,revision TEXT,size INTEGER,mtime INTEGER,deleted INTEGER,PRIMARY KEY(vault,seq));
CREATE INDEX feed_time ON feed(mtime);
CREATE TABLE retries(vault TEXT,device TEXT,key TEXT,signature TEXT,result TEXT,expires INTEGER,PRIMARY KEY(vault,device,key));
CREATE INDEX retry_time ON retries(expires);
CREATE TABLE leases(vault TEXT,name TEXT,device TEXT,id TEXT UNIQUE,expires INTEGER,PRIMARY KEY(vault,name));
`,
  `
CREATE TABLE accounts(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, owner INTEGER NOT NULL, password TEXT NOT NULL, disabled INTEGER DEFAULT 0, quota INTEGER DEFAULT 0, totp TEXT, lastStep INTEGER DEFAULT -1, failures INTEGER DEFAULT 0, locked INTEGER DEFAULT 0);
CREATE UNIQUE INDEX one_owner ON accounts(owner) WHERE owner=1;
CREATE TABLE ownership(vault TEXT PRIMARY KEY, user TEXT REFERENCES accounts);
CREATE TABLE recovery(hash TEXT PRIMARY KEY,user TEXT REFERENCES accounts);
CREATE TABLE sessions(hash TEXT PRIMARY KEY,user TEXT REFERENCES accounts,created INTEGER,seen INTEGER,recovered INTEGER DEFAULT 0);
CREATE TABLE pairing(hash TEXT PRIMARY KEY,user TEXT REFERENCES accounts,vault TEXT,expires INTEGER);
CREATE TABLE devices(id TEXT PRIMARY KEY,user TEXT REFERENCES accounts,vault TEXT,name TEXT,paired INTEGER,seen INTEGER,ip TEXT,revoked INTEGER);
CREATE TABLE credentials(hash TEXT PRIMARY KEY,id TEXT UNIQUE,device TEXT REFERENCES devices,scope TEXT,expires INTEGER,grace INTEGER,revoked INTEGER);
CREATE INDEX credential_device ON credentials(device);
CREATE TABLE throttles(bucket TEXT PRIMARY KEY, attempts INTEGER,until INTEGER,level INTEGER);
CREATE TABLE audit(seq INTEGER PRIMARY KEY,at INTEGER,actor TEXT,event TEXT,detail TEXT);
CREATE INDEX audit_time ON audit(at);
CREATE TABLE applied(name TEXT PRIMARY KEY,value TEXT);
`,
];

export function validName(name: string) {
  return (
    /^[A-Za-z0-9._/-]{1,200}$/.test(name) &&
    !name.startsWith("/") &&
    !name.includes("..")
  );
}
export function authorize({ device, name, match }: Write, remove = false) {
  requireThat(validName(name), 400, "Invalid name");
  if (name === "device-" + device.id + ".json") return;
  requireThat(
    !remove &&
      match === "*" &&
      /^media\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}(?:\.[a-zA-Z0-9]{1,16})?$/.test(
        name,
      ),
    403,
    "Not a writable name",
  );
}

export class Store {
  c: Settings;
  root: string;
  db: DatabaseSync;
  lock: DatabaseSync;
  key?: Buffer;
  now = Date.now;
  constructor(c: Settings, management = false) {
    this.c = c;
    this.key = volumeKey(c);
    localData(c.data);
    mkdirSync(c.data, { recursive: true, mode: 0o700 });
    this.lock = new DatabaseSync(join(c.data, "writer.lock"));
    try {
      if (!management) this.lock.exec("BEGIN EXCLUSIVE");
      this.db = new DatabaseSync(join(c.data, "notible-server.db"));
      try {
        this.db.exec(
          "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
        );
        const version = Number(this.one("PRAGMA user_version").user_version);
        if (version > migrations.length) throw Error("Newer schema");
        snapshotBeforeMigration(this.db, c.data, version, migrations.length);
        migrations
          .slice(version)
          .forEach((sql, i) =>
            this.transaction(() =>
              this.db.exec(sql + "; PRAGMA user_version=" + (version + i + 1)),
            ),
          );
        const marker = this.key
          ? createHash("sha256").update(this.key).digest("hex")
          : "off";
        this.run("INSERT OR IGNORE INTO settings VALUES('volume',?)", marker);
        if (
          this.one("SELECT value FROM settings WHERE key='volume'").value !==
          marker
        )
          throw Error("Storage mode or key mismatch");
        for (const name of ["blobDir", "backupDir"] as const) {
          const selected = this.one(
            "SELECT value FROM settings WHERE key=?",
            "storage." + name,
          )?.value;
          if (selected && !c.locked[name]) c[name] = selected;
        }
        const generation =
          this.one("SELECT value FROM settings WHERE key='generation'")
            ?.value ?? "";
        requireThat(
          !generation || /^gen-[0-9a-f-]{36}$/.test(generation),
          500,
          "Invalid generation",
        );
        this.root = join(paths(c), generation);
        if (this.one("SELECT hash FROM files LIMIT 1"))
          requireThat(existsSync(this.root), 503, "Blob volume unavailable");
        mkdirSync(this.root, { recursive: true, mode: 0o700 });
        if (!management) {
          this.sweep();
          this.prune();
        }
      } catch (e) {
        this.db.close();
        throw e;
      }
    } catch (e) {
      this.lock.close();
      throw e;
    }
  }
  close() {
    this.db.close();
    this.lock.close();
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args);
  }
  one(sql: string, ...args: SQLInputValue[]): any {
    return this.db.prepare(sql).get(...args);
  }
  all(sql: string, ...args: SQLInputValue[]): any[] {
    return this.db.prepare(sql).all(...args);
  }
  transaction<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  ready(extra = 0) {
    const disk = statfsSync(this.root);
    const local = statfsSync(this.c.data);
    return (
      local.bavail * local.bsize >= this.c.freeBytes &&
      disk.bavail * disk.bsize >= this.c.freeBytes + extra
    );
  }
  health() {
    this.transaction(() =>
      this.run(
        "INSERT OR REPLACE INTO settings VALUES('probe',?)",
        String(this.now()),
      ),
    );
    return this.ready();
  }
  sweep() {
    for (const entry of readdirSync(this.root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      if (
        entry.parentPath === this.root &&
        /^incoming-[a-f0-9-]{36}$/.test(entry.name)
      )
        unlinkSync(path);
      if (
        /^[0-9a-f]{64}$/.test(entry.name) &&
        path === location(this.root, entry.name) &&
        !this.one("SELECT 1 FROM files WHERE hash=?", entry.name)
      )
        unlinkSync(path);
    }
  }
  prune() {
    const unlock = storageLock(this.c);
    if (!unlock) return;
    try {
      this.collect();
    } finally {
      unlock();
    }
  }
  private collect() {
    const now = this.now(),
      cut = now - this.c.days * day;
    this.transaction(() => {
      this.run("DELETE FROM retries WHERE expires<=?", now);
      this.run("DELETE FROM leases WHERE expires<=?", now);
      this.run("DELETE FROM history WHERE retired<=?", cut);
      this.run("DELETE FROM heads WHERE deleted=1 AND mtime<=?", cut);
      for (const row of this.all(
        "SELECT vault,max(seq) AS floor FROM feed WHERE mtime<=? GROUP BY vault",
        cut,
      ))
        this.run(
          "UPDATE vaults SET floor=max(floor,?) WHERE vault=?",
          row.floor,
          row.vault,
        );
      this.run("DELETE FROM feed WHERE mtime<=?", cut);
    });
    for (const { hash } of this.all(
      "SELECT hash FROM files f WHERE NOT EXISTS(SELECT 1 FROM heads h WHERE h.hash=f.hash) AND NOT EXISTS(SELECT 1 FROM history r WHERE r.hash=f.hash)",
    )) {
      this.run("DELETE FROM files WHERE hash=?", hash);
      unlinkSync(location(this.root, hash));
    }
  }
  head(vault: string, name: string): Head | undefined {
    return this.one(
      "SELECT h.*,f.salt FROM heads h LEFT JOIN files f USING(hash) WHERE vault=? AND name=?",
      vault,
      name,
    );
  }
  list(vault: string, prefix: string, cursor: string, limit: number) {
    const rows = this.all(
      "SELECT name,revision,size,mtime FROM heads WHERE vault=? AND deleted=0 AND name>? AND name>=? AND name<? ORDER BY name LIMIT ?",
      vault,
      cursor,
      prefix,
      prefix + "~",
      limit + 1,
    );
    const more = rows.length > limit;
    if (more) rows.pop();
    return {
      items: rows,
      cursor: more ? rows.at(-1).name : null,
      seq: this.one("SELECT seq FROM vaults WHERE vault=?", vault)?.seq ?? 0,
    };
  }
  changes(vault: string, since: number) {
    const state = this.one("SELECT seq,floor FROM vaults WHERE vault=?", vault);
    requireThat(since >= (state?.floor ?? 0), 410, "List again");
    requireThat(since <= (state?.seq ?? 0), 400, "Future cursor");
    const items = this.all(
      "SELECT seq,name,revision,size,mtime,deleted FROM feed WHERE vault=? AND seq>? ORDER BY seq LIMIT 500",
      vault,
      since,
    );
    return { items, cursor: items.at(-1)?.seq ?? since };
  }
  lease(device: Device, name: string, ttl: number) {
    requireThat(validName(name), 400, "Invalid name");
    requireThat(name === "sync", 403, "Unknown sync lock");
    const id = randomUUID(),
      expires = this.now() + ttl * 1000;
    this.run(
      "DELETE FROM leases WHERE vault=? AND name=? AND expires<=?",
      device.vault,
      name,
      this.now(),
    );
    requireThat(
      this.run(
        "INSERT OR IGNORE INTO leases VALUES(?,?,?,?,?)",
        device.vault,
        name,
        device.id,
        id,
        expires,
      ).changes,
      409,
      "Leased",
    );
    return { id, expires };
  }
  release(device: Device, id: string) {
    requireThat(
      this.run(
        "DELETE FROM leases WHERE vault=? AND device=? AND id=? AND expires>?",
        device.vault,
        device.id,
        id,
        this.now(),
      ).changes,
      404,
      "Unknown lease",
    );
  }
  replay(w: Write): Change | undefined {
    if (!w.key) return;
    const row = this.one(
      "SELECT * FROM retries WHERE vault=? AND device=? AND key=? AND expires>?",
      w.device.vault,
      w.device.id,
      w.key,
      this.now(),
    );
    if (row) {
      requireThat(row.signature === w.signature, 409, "Idempotency key reused");
      return JSON.parse(row.result);
    }
  }

  // Trusted, in-process rollback only. Never expose historical revisions to a device.
  restore(vault: string, name: string, revision: string, actor = "cli") {
    return this.commit(
      { device: { vault, id: "" }, name, key: "", match: "", signature: "" },
      undefined,
      revision,
      actor,
    );
  }
  commit(
    w: Write,
    file?: FileRef & { temp: string },
    restoreRevision?: string,
    actor = "cli",
  ): Change {
    return this.transaction(() => {
      const {
        device: { vault, id },
        name,
      } = w;
      const admin = restoreRevision !== undefined;
      if (admin) {
        file = this.one(
          "SELECT h.hash,h.size,f.salt FROM history h JOIN files f USING(hash) WHERE h.vault=? AND h.name=? AND h.revision=? AND h.retired>?",
          vault,
          name,
          restoreRevision,
          this.now() - this.c.days * day,
        );
        requireThat(file, 404, "Expired revision");
        this.run(
          "INSERT INTO audit(at,actor,event,detail) VALUES(?,?,?,?)",
          this.now(),
          actor,
          "revision.restored",
          JSON.stringify({ vault, revision: restoreRevision }),
        );
      } else authorize(w, !file);
      const replay = this.replay(w);
      if (replay) return replay;
      const old = this.head(vault, name);
      const live = old && !old.deleted;
      if (!admin) {
        requireThat(
          w.match === "*" ? !!file && !live : live && old.revision === w.match,
          412,
          "Revision conflict",
        );
        requireThat(
          !this.one(
            "SELECT 1 FROM leases WHERE vault=? AND name=? AND device<>? AND expires>?",
            vault,
            name,
            id,
            this.now(),
          ),
          409,
          "Leased",
        );
      }
      this.run("INSERT OR IGNORE INTO vaults(vault) VALUES(?)", vault);
      const state = this.one("SELECT * FROM vaults WHERE vault=?", vault);
      const size = file?.size ?? 0,
        seq = state.seq + 1,
        revision = randomUUID(),
        mtime = this.now(),
        deleted = file ? 0 : 1;
      const account = this.one(
        "SELECT a.id,a.quota FROM accounts a JOIN ownership o ON a.id=o.user WHERE o.vault=?",
        vault,
      );
      if (account?.quota && size > (old?.size ?? 0)) {
        const used = this.one(
          "SELECT coalesce(sum(v.bytes),0) AS bytes FROM vaults v JOIN ownership o USING(vault) WHERE o.user=?",
          account.id,
        );
        requireThat(
          used.bytes + size - (old?.size ?? 0) <= account.quota,
          507,
          "Account quota exceeded",
        );
      }
      const bytes = state.bytes + size - (old?.size ?? 0),
        total = state.total + Number(!!file) - Number(!!live);
      requireThat(
        total <= this.c.maxBlobs &&
          (!this.c.quotaBytes || bytes <= this.c.quotaBytes),
        507,
        "Quota exceeded",
      );
      if (file && !this.one("SELECT 1 FROM files WHERE hash=?", file.hash)) {
        const dest = location(this.root, file.hash);
        mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
        renameSync(file.temp, dest);
        if (process.platform !== "win32") {
          const dir = openSync(dirname(dest), "r");
          try {
            fsyncSync(dir);
          } finally {
            closeSync(dir);
          }
        }
        this.run("INSERT INTO files VALUES(?,?)", file.hash, file.salt);
      }
      if (live) {
        this.run(
          "INSERT INTO history VALUES(?,?,?,?,?,?,?,?)",
          vault,
          name,
          old.revision,
          old.hash,
          old.size,
          old.mtime,
          old.seq,
          mtime,
        );
        this.run(
          "DELETE FROM history WHERE vault=? AND name=? AND seq NOT IN (SELECT seq FROM history WHERE vault=? AND name=? ORDER BY seq DESC LIMIT ?)",
          vault,
          name,
          vault,
          name,
          this.c.revisions,
        );
      }
      this.run(
        "INSERT OR REPLACE INTO heads VALUES(?,?,?,?,?,?,?,?)",
        vault,
        name,
        revision,
        file?.hash ?? null,
        size,
        mtime,
        seq,
        deleted,
      );
      this.run(
        "UPDATE vaults SET bytes=?,total=?,seq=? WHERE vault=?",
        bytes,
        total,
        seq,
        vault,
      );
      this.run(
        "INSERT INTO feed VALUES(?,?,?,?,?,?,?)",
        vault,
        seq,
        name,
        revision,
        size,
        mtime,
        deleted,
      );
      const result = { seq, name, revision, size, mtime, deleted };
      if (w.key)
        this.run(
          "INSERT OR REPLACE INTO retries VALUES(?,?,?,?,?,?)",
          vault,
          id,
          w.key,
          w.signature,
          JSON.stringify(result),
          mtime + day,
        );
      return result;
    });
  }
}
