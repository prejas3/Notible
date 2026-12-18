import { DatabaseSync, backup } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
} from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { join, dirname, resolve, basename as relativeName } from "node:path";
import type { Store } from "./store.ts";
import { requireThat } from "./config.ts";
import { location, readRange } from "./files.ts";
import { paths, probe, storageLock, storageStatus, within } from "./storage.ts";

const totpWarning =
  "At-rest encryption is off. Backups can contain plaintext TOTP secrets. Protect the destination before copying to a NAS or shared storage.";
type Retired = {
  root: string;
  identity: string;
  hashes: string[];
  generated: boolean;
};
function identity(path: string) {
  const stat = lstatSync(path, { bigint: true });
  requireThat(stat.isDirectory(), 409, "Invalid blob directory");
  return String(stat.dev) + ":" + String(stat.ino);
}
const database = "notible-server.db";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const fileName = (hash: string) =>
  "blobs/" + hash.slice(0, 2) + "/" + hash.slice(2, 4) + "/" + hash;
type FileEntry = { path: string; bytes: number; sha256: string };
type Kind = "manual" | "scheduled" | "before-restore";
type Snapshot = {
  id: string;
  created: number;
  kind: Kind;
  schema: number;
  version: string;
};
type Manifest = Snapshot & { files: FileEntry[] };
type IndexRow = { hash: string; salt: string; size: number | null };
type State = {
  last?: Snapshot;
  lastRun?: string;
  lastTest?: number;
  tested?: string;
  error?: string;
  attempt?: number;
};
async function checksum(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function durableCopy(source: string, dest: string) {
  await copyFile(source, dest);
  const fd = await open(dest, "r+");
  try {
    await fd.sync();
  } finally {
    await fd.close();
  }
}
function regular(dir: string, name: string) {
  const path = join(dir, name);
  const stat = lstatSync(path);
  requireThat(
    stat.isFile() && realpathSync(path) === join(realpathSync(dir), name),
    400,
    "Unsafe backup file",
  );
  return stat.size;
}
function manifest(parent: string, id: string): Manifest {
  requireThat(
    typeof id === "string" && uuid.test(id),
    400,
    "Invalid backup ID",
  );
  const dir = join(parent, id);
  requireThat(lstatSync(dir).isDirectory(), 400, "Invalid backup directory");
  regular(dir, "manifest.json");
  regular(dir, "COMPLETE");
  const bytes = readFileSync(join(dir, "manifest.json"));
  requireThat(
    createHash("sha256").update(bytes).digest("hex") ===
      readFileSync(join(dir, "COMPLETE"), "utf8").trim(),
    400,
    "Invalid manifest digest",
  );
  const m: Manifest = JSON.parse(bytes.toString());
  requireThat(
    m.id === id &&
      Number.isSafeInteger(m.created) &&
      ["scheduled", "manual", "before-restore"].includes(m.kind) &&
      Array.isArray(m.files) &&
      m.files.length &&
      m.files[0].path === database,
    400,
    "Invalid manifest",
  );
  const seen = new Set<string>();
  for (const f of m.files) {
    const hash = f.path.split("/").at(-1)!;
    requireThat(
      !seen.has(f.path) &&
        (f.path === database ||
          (hashPattern.test(hash) && f.path === fileName(hash))) &&
        hashPattern.test(f.sha256) &&
        Number.isSafeInteger(f.bytes) &&
        f.bytes >= 0,
      400,
      "Invalid backup entry",
    );
    seen.add(f.path);
  }
  return m;
}
function summary({ id, created, kind, schema, version }: Manifest): Snapshot {
  return { id, created, kind, schema, version };
}
function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function keep(
  snapshots: Snapshot[],
  policy: { keepDaily: number; keepWeekly: number; keepMonthly: number },
) {
  const days = new Set<string>(),
    weeks = new Set<string>(),
    months = new Set<string>(),
    ids = new Set<string>();
  for (const item of [...snapshots].sort((a, b) => b.created - a.created)) {
    if (item.kind !== "scheduled") {
      ids.add(item.id);
      continue;
    }
    const date = new Date(item.created),
      day = dateKey(date);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const week = dateKey(date),
      month = day.slice(0, 7);
    for (const [keys, bucket, count] of [
      [days, day, policy.keepDaily],
      [weeks, week, policy.keepWeekly],
      [months, month, policy.keepMonthly],
    ] as const) {
      if (keys.size < count && !keys.has(bucket)) {
        ids.add(item.id);
        keys.add(bucket);
      }
    }
  }
  return ids;
}
function index(db: DatabaseSync) {
  return db
    .prepare(
      "SELECT f.hash,f.salt,r.size FROM files f LEFT JOIN (SELECT hash,size FROM heads WHERE deleted=0 UNION SELECT hash,size FROM history) r USING(hash)",
    )
    .all() as unknown as IndexRow[];
}
async function checkBlob(path: string, row: IndexRow, key?: Buffer) {
  const disk = statSync(path).size;
  const size = row.size ?? (key ? disk - 16 * Math.ceil(disk / 65552) : disk);
  requireThat(
    disk === size + (key ? 16 * Math.ceil(size / 65536) : 0),
    400,
    "Blob size mismatch",
  );
  const digest = createHash("sha256");
  for await (const bytes of readRange(
    await open(path, "r"),
    { ...row, size },
    0,
    size - 1,
    key,
  ))
    digest.update(bytes);
  requireThat(digest.digest("hex") === row.hash, 400, "Blob index mismatch");
}
const tables = [
  "accounts",
  "ownership",
  "devices",
  "credentials",
  "recovery",
  "vaults",
  "files",
  "heads",
  "history",
  "feed",
  "retries",
] as const;
function inspect(db: DatabaseSync, store: Store, m: Manifest) {
  db.exec("PRAGMA trusted_schema=OFF");
  requireThat(
    db.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok" &&
      !db.prepare("PRAGMA foreign_key_check").get(),
    400,
    "Invalid database",
  );
  requireThat(
    m.schema === store.one("PRAGMA user_version").user_version &&
      db.prepare("PRAGMA user_version").get()?.user_version === m.schema,
    400,
    "Incompatible schema",
  );
  requireThat(
    db.prepare("SELECT value FROM settings WHERE key='volume'").get()?.value ===
      store.one("SELECT value FROM settings WHERE key='volume'").value,
    400,
    "Storage key mismatch",
  );
  const schema =
    "SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name";
  requireThat(
    JSON.stringify(db.prepare(schema).all()) ===
      JSON.stringify(store.all(schema)),
    400,
    "Unexpected schema",
  );
  const rows = index(db),
    files = new Set(m.files.map((f) => f.path));
  requireThat(
    files.size === rows.length + 1 &&
      rows.every((r) => files.has(fileName(r.hash))),
    400,
    "Incomplete blob index",
  );
  return rows;
}

export class Backups {
  store: Store;
  busy = false;
  constructor(store: Store) {
    this.store = store;
  }
  get parent() {
    return resolve(this.store.c.backupDir);
  }
  private get state(): State {
    return JSON.parse(
      this.store.one("SELECT value FROM settings WHERE key='backup.state'")
        ?.value ?? "{}",
    );
  }
  private update(patch: Partial<State>) {
    this.store.run(
      "INSERT OR REPLACE INTO settings VALUES('backup.state',?)",
      JSON.stringify({ ...this.state, ...patch }),
    );
  }
  private audit(actor: string, event: string, id: string) {
    this.store.run(
      "INSERT INTO audit(at,actor,event,detail) VALUES(?,?,?,?)",
      this.store.now(),
      actor,
      event,
      JSON.stringify({ id }),
    );
  }
  warnIfUnsealed() {
    if (!this.store.key)
      console.warn(
        JSON.stringify({
          time: new Date().toISOString(),
          event: "backup_totp_unsealed",
          warning: totpWarning,
        }),
      );
  }
  // Record exactly the old index in the same commit as the switch. The
  // initial generation may be a user-owned directory with unrelated files.
  private retire() {
    const s = this.store;
    const hashes = index(s.db).map((row) => row.hash);
    if (!hashes.length) return;
    const root = realpathSync(s.root);
    const generated =
      s.one("SELECT value FROM settings WHERE key='generation'")?.value ===
      relativeName(root);
    s.run(
      "INSERT INTO settings VALUES(?,?)",
      "retired." + randomUUID(),
      JSON.stringify({ root, identity: identity(root), hashes, generated }),
    );
  }

  async reclaim(actor = "cli") {
    return this.exclusive(async () => {
      const s = this.store;
      const active = realpathSync(s.root);
      const current = identity(active);
      const backup = existsSync(this.parent)
        ? realpathSync(this.parent)
        : this.parent;
      let removed = 0,
        pending = 0;
      const retired = s.all(
        "SELECT key,value FROM settings WHERE key GLOB 'retired.*'",
      );
      // An apparently mounted but incomplete destination is not a safe
      // reason to discard the last good copy. Validate before any unlink.
      if (retired.length) {
        for (const row of index(s.db)) {
          const file = location(active, row.hash);
          requireThat(realpathSync(file) === file, 409, "Unsafe active blob");
          await checkBlob(file, row, s.key);
        }
      }
      for (const { key, value } of retired) {
        const old: Retired = JSON.parse(value);
        try {
          const root = old.root;
          requireThat(
            realpathSync(root) === root &&
              identity(root) === old.identity &&
              old.identity !== current &&
              !within(active, root) &&
              !within(backup, root),
            409,
            "Retired volume changed",
          );
          const dirs = new Set<string>();
          for (const hash of old.hashes) {
            const file = location(root, hash);
            requireThat(
              !within(active, file) && !within(backup, file),
              409,
              "Protected storage",
            );
            const stat = lstatSync(file, { throwIfNoEntry: false });
            if (stat) {
              requireThat(
                stat.isFile() && realpathSync(file) === file,
                409,
                "Unsafe retired blob",
              );
              unlinkSync(file);
              removed++;
            }
            dirs.add(dirname(file));
            dirs.add(dirname(dirname(file)));
          }
          if (old.generated && !within(root, active) && !within(root, backup))
            dirs.add(root);
          // Never recursively delete a storage target or follow a replaced shard.
          for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
            try {
              if (
                !within(backup, dir) &&
                !within(active, dir) &&
                realpathSync(dir) === dir
              )
                await rmdir(dir);
            } catch {
              /* shared or already empty */
            }
          }
        } catch {
          pending++;
          continue;
        }
        s.transaction(() => {
          s.run("DELETE FROM settings WHERE key=?", key);
          this.audit(actor, "storage.reclaimed", key);
        });
      }
      return { removed, pending };
    });
  }
  status() {
    const { c, root } = this.store;
    const storage = storageStatus(c, root);
    if (!this.store.key) storage.warnings.push(totpWarning);
    return {
      ...this.state,
      busy: this.busy,
      ...storage,
      retired: this.store.one(
        "SELECT count(*) AS n FROM settings WHERE key GLOB 'retired.*'",
      ).n,
      backupTime: c.backupTime,
      blobDir: paths(c),
      backupDir: this.parent,
      targets: c.storageTargets.split(";").filter(Boolean),
      locked: c.locked,
    };
  }
  async exclusive<T>(job: () => Promise<T>) {
    const release = storageLock(this.store.c);
    requireThat(release, 409, "Another storage operation is running");
    this.busy = true;
    try {
      return await job();
    } finally {
      this.busy = false;
      release();
    }
  }
  async list(parent = this.parent) {
    if (!existsSync(parent)) return [];
    const items: Snapshot[] = [];
    for (const id of await readdir(parent)) {
      if (!uuid.test(id)) continue;
      try {
        items.push(summary(manifest(parent, id)));
      } catch {
        /* Unrecognized or incomplete directories are never pruned. */
      }
    }
    return items.sort((a, b) => b.created - a.created);
  }
  // SQLite only opens a local copy. A share may not support SQLite locking.
  private async stage(
    parent: string,
    id: string,
    mode: "verify" | "test" | "restore",
    use?: (path: string, root: string, snapshot: Snapshot) => void,
  ) {
    const m = manifest(parent, id),
      from = join(parent, id),
      s = this.store;
    const local = await mkdtemp(join(s.c.data, ".verify-"));
    const root =
      mode === "restore"
        ? join(paths(s.c), "gen-" + randomUUID())
        : join(local, "blobs");
    let switched = false;
    try {
      const total = m.files.reduce((sum, f) => sum + f.bytes, 0);
      probe(local, m.files[0].bytes);
      if (mode === "restore") {
        await mkdir(root, { mode: 0o700 });
        probe(root, total);
      }
      for (const f of m.files) {
        requireThat(regular(from, f.path) === f.bytes, 400, "Size mismatch");
        let path = join(from, f.path);
        if (f.path === database || mode === "restore") {
          const dest =
            f.path === database
              ? join(local, database)
              : location(root, f.path.slice(-64));
          await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
          await durableCopy(path, dest);
          path = dest;
        }
        requireThat(
          (await checksum(path)) === f.sha256,
          400,
          "Backup hash mismatch",
        );
      }
      const path = join(local, database);
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const rows = inspect(db, s, m),
          stored = new Map(m.files.map((f) => [f.path, f.sha256]));
        for (const row of rows) {
          if (mode !== "verify" || s.key)
            await checkBlob(
              location(
                mode === "restore" ? root : join(from, "blobs"),
                row.hash,
              ),
              row,
              s.key,
            );
          else
            requireThat(
              row.hash === stored.get(fileName(row.hash)),
              400,
              "Blob index mismatch",
            );
        }
      } finally {
        db.close();
      }
      if (use) {
        use(path, root, summary(m));
        switched = true;
      }
      return summary(m);
    } finally {
      if (mode === "restore" && !switched && s.root !== root)
        await rm(root, { recursive: true, force: true });
      await rm(local, { recursive: true, force: true });
    }
  }
  async verify(id: string, trial = false, actor = "cli") {
    return this.exclusive(async () => {
      try {
        const item = await this.stage(
          this.parent,
          id,
          trial ? "test" : "verify",
        );
        if (trial)
          this.update({
            lastTest: this.store.now(),
            tested: id,
            error: undefined,
          });
        this.audit(actor, trial ? "backup.tested" : "backup.verified", id);
        return item;
      } catch (e) {
        this.update({
          error: trial ? "Test restore failed" : "Verification failed",
        });
        throw e;
      }
    });
  }

  private async create(kind: Kind, actor: string, parent = this.parent) {
    const s = this.store,
      id = randomUUID();
    this.warnIfUnsealed();
    paths({ ...s.c, backupDir: parent });
    await mkdir(parent, { recursive: true, mode: 0o700 });
    paths({
      ...s.c,
      blobDir: realpathSync(paths(s.c)),
      backupDir: realpathSync(parent),
    });
    const tmp = await mkdtemp(join(s.c.data, ".snapshot-"));
    const partial = join(parent, ".partial-" + id),
      dir = join(parent, id);
    let published = false;
    try {
      probe(tmp, statSync(join(s.c.data, database)).size);
      const source = join(tmp, database);
      await backup(s.db, source);
      const copy = new DatabaseSync(source);
      let rows: IndexRow[];
      try {
        copy.exec("PRAGMA journal_mode=DELETE");
        rows = index(copy);
      } finally {
        copy.close();
      }
      const previous = (await this.list(parent))[0];
      const old = new Map(
        previous
          ? manifest(parent, previous.id).files.map((f) => [f.path, f.sha256])
          : [],
      );
      probe(parent, statSync(source).size);
      await mkdir(partial, { mode: 0o700 });
      const files: FileEntry[] = [];
      const add = async (path: string, src: string) => {
        const dest = join(partial, path),
          sha256 = await checksum(src);
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        let linked = false;
        if (path !== database && previous && old.get(path) === sha256) {
          const prior = join(parent, previous.id);
          try {
            regular(prior, path);
            const target = join(prior, path);
            if ((await checksum(target)) === sha256) {
              await link(target, dest);
              linked = true;
            }
          } catch {
            /* Cross-volume, unsupported hard links or damaged earlier version. */
          }
        }
        if (!linked) await durableCopy(src, dest);
        files.push({ path, sha256, bytes: statSync(src).size });
      };
      await add(database, source);
      for (const { hash } of rows)
        await add(fileName(hash), location(s.root, hash));
      const descriptor: Manifest = {
        id,
        created: s.now(),
        kind,
        schema: s.one("PRAGMA user_version").user_version,
        version,
        files,
      };
      const bytes = JSON.stringify(descriptor);
      await writeFile(join(partial, "manifest.json"), bytes, {
        mode: 0o600,
        flush: true,
      });
      await writeFile(
        join(partial, "COMPLETE"),
        createHash("sha256").update(bytes).digest("hex"),
        { mode: 0o600, flush: true },
      );
      await rename(partial, dir);
      published = true;
      const item = await this.stage(parent, id, "verify");
      if (kind === "scheduled")
        s.run(
          "INSERT INTO settings VALUES(?,?)",
          "scheduled." + id,
          resolve(parent),
        );
      this.update({ last: item, error: undefined });
      this.audit(actor, "backup.created", id);
      return { ...item, dir };
    } catch (e) {
      this.update({ error: "Backup failed" });
      if (published) await rename(dir, partial);
      throw e;
    } finally {
      await rm(tmp, { recursive: true, force: true });
      await rm(partial, { recursive: true, force: true });
    }
  }
  async save(actor = "cli", parent = this.parent) {
    return this.exclusive(() => this.create("manual", actor, resolve(parent)));
  }
  async tick() {
    const s = this.store,
      time = s.c.backupTime,
      now = new Date(s.now()),
      today = dateKey(now);
    const clock =
      String(now.getHours()).padStart(2, "0") +
      ":" +
      String(now.getMinutes()).padStart(2, "0");
    if (
      time === "off" ||
      clock < time ||
      this.busy ||
      !s.one("SELECT 1 FROM accounts WHERE owner=1")
    )
      return;
    const state = this.state;
    if (
      state.lastRun === today ||
      (state.attempt && s.now() - state.attempt < 3600000)
    )
      return;
    await this.exclusive(async () => {
      this.update({ attempt: s.now() });
      try {
        const item = await this.create("scheduled", "scheduler");
        // The version exists and is verified: today's run is done. A failed
        // drill below must not make the hourly retry take another full copy
        // (it would fill the backup disk). It also skips pruning, and the
        // next scheduled run tries the drill again.
        this.update({ lastRun: today });
        if (!state.lastTest || s.now() - state.lastTest >= 7 * 86400000) {
          await this.stage(this.parent, item.id, "test");
          this.update({ lastTest: s.now(), tested: item.id });
          this.audit("scheduler", "backup.tested", item.id);
        }
        const items = (await this.list()).filter(
          (x) =>
            s.one("SELECT value FROM settings WHERE key=?", "scheduled." + x.id)
              ?.value === this.parent,
        );
        const retained = keep(items, s.c);
        for (const entry of items) {
          if (retained.has(entry.id) || entry.id === item.id) continue;
          const m = manifest(this.parent, entry.id);
          if (m.kind !== "scheduled") continue;
          const directory = join(this.parent, entry.id);
          // Only delete recognized files of scheduled versions made by this instance.
          for (const f of [
            ...m.files.map((x) => x.path),
            "manifest.json",
            "COMPLETE",
          ])
            regular(directory, f);
          for (const f of [
            ...m.files.map((x) => x.path),
            "manifest.json",
            "COMPLETE",
          ])
            await rm(join(directory, f));
          const dirs = new Set<string>();
          for (const f of m.files.slice(1)) {
            const leaf = dirname(join(directory, f.path));
            dirs.add(leaf);
            dirs.add(dirname(leaf));
            dirs.add(dirname(dirname(leaf)));
          }
          // Leave unrelated files untouched if an operator has added anything.
          for (const dir of [...dirs]
            .sort((a, b) => b.length - a.length)
            .concat(directory)) {
            try {
              await rmdir(dir);
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw e;
            }
          }
          s.run("DELETE FROM settings WHERE key=?", "scheduled." + entry.id);
        }
        this.update({ lastRun: today, error: undefined });
      } catch (e) {
        this.update({ error: "Scheduled backup or test restore failed" });
        throw e;
      }
    });
  }
  prepare() {
    const result = this.store.one("PRAGMA wal_checkpoint(TRUNCATE)");
    requireThat(result.busy === 0, 409, "WAL checkpoint busy");
    return { checkpointed: true };
  }
  async restore(id: string, actor = "cli", rollback = false) {
    return this.exclusive(async () => {
      const s = this.store;
      const existing = s.one(
        "SELECT 1 FROM accounts UNION ALL SELECT 1 FROM vaults LIMIT 1",
      );
      let safety: string | undefined;
      // Verify the exact version before touching live data.
      const checkRollback = (snapshot: Snapshot) => {
        if (!rollback) return;
        requireThat(!existing, 409, "Rollback requires an empty database");
        requireThat(
          snapshot.kind === "manual" && snapshot.version === version,
          400,
          "Use a manual backup from this exact server version",
        );
      };
      checkRollback(await this.stage(this.parent, id, "verify"));
      if (existing) safety = (await this.create("before-restore", actor)).id;
      await this.stage(this.parent, id, "restore", (path, root, snapshot) => {
        checkRollback(snapshot);
        s.run("ATTACH DATABASE ? AS recovered", path);
        try {
          s.transaction(() => {
            this.retire();
            s.db.exec("PRAGMA defer_foreign_keys=ON");
            for (const table of [
              "leases",
              "pairing",
              "sessions",
              "throttles",
              ...tables,
            ])
              s.db.exec("DELETE FROM main." + table);
            for (const table of tables)
              s.db.exec(
                "INSERT INTO main." +
                  table +
                  " SELECT * FROM recovered." +
                  table,
              );
            // No previous bearer or browser session should regain access via rollback.
            s.run(
              "UPDATE credentials SET revoked=? WHERE revoked IS NULL",
              s.now(),
            );
            s.run(
              "UPDATE devices SET revoked=? WHERE revoked IS NULL",
              s.now(),
            );
            s.run(
              "INSERT OR REPLACE INTO settings VALUES('generation',?)",
              relativeName(root),
            );
            this.audit(actor, "backup.restored", id);
          });
          s.root = root;
        } finally {
          s.db.exec("DETACH DATABASE recovered");
        }
      });
      return { id, safety };
    });
  }
  async choose(key: "blobDir" | "backupDir", target: string, actor: string) {
    const s = this.store,
      c = s.c;
    requireThat(
      (key === "blobDir" || key === "backupDir") &&
        !c.locked[key] &&
        !!target &&
        c.storageTargets.split(";").includes(target),
      403,
      "Storage target unavailable",
    );
    return this.exclusive(async () => {
      const dest = realpathSync(target);
      paths({ ...c, [key]: dest });
      requireThat(
        !within(s.root, dest) && !within(dest, s.root),
        400,
        "Overlapping paths",
      );
      probe(dest);
      let next: string | undefined;
      if (key === "blobDir") {
        const rows = index(s.db);
        probe(
          dest,
          rows.reduce((n, r) => n + statSync(location(s.root, r.hash)).size, 0),
        );
        next = join(dest, "gen-" + randomUUID());
        await mkdir(next, { mode: 0o700 });
        for (const row of rows) {
          const path = location(next, row.hash);
          await mkdir(dirname(path), { recursive: true, mode: 0o700 });
          await durableCopy(location(s.root, row.hash), path);
          await checkBlob(path, row, s.key);
        }
      }
      s.transaction(() => {
        if (next) this.retire();
        s.run(
          "INSERT OR REPLACE INTO settings VALUES(?,?)",
          "storage." + key,
          dest,
        );
        if (next)
          s.run(
            "INSERT OR REPLACE INTO settings VALUES('generation',?)",
            relativeName(next),
          );
        this.audit(actor, "storage.changed", key);
      });
      if (next) s.root = next;
      c[key] = dest;
      return this.status();
    });
  }
}
