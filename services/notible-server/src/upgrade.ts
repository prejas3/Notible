// NO-381: before an upgrade migrates an existing database, keep a consistent
// diagnostic copy. Only a full backup is safe for rollback (docs/docker.md).
// Without the copy the server refuses to start rather than migrate blind.
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

const COPY = /^schema-(\d+)-to-(\d+)-(\d+)\.db$/;
const KEEP = 3;

export function snapshotBeforeMigration(
  db: DatabaseSync,
  data: string,
  from: number,
  to: number,
  now = Date.now(),
) {
  // A new database has nothing to keep; an up-to-date one is not migrated.
  if (from === 0 || from >= to) return null;
  try {
    const dir = join(data, "pre-migration");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `schema-${from}-to-${to}-${now}.db`);
    // VACUUM INTO writes a consistent copy, WAL included, in one step.
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const copies = readdirSync(dir)
      .filter((name) => COPY.test(name))
      .sort((a, b) => Number(COPY.exec(b)![3]) - Number(COPY.exec(a)![3]));
    for (const old of copies.slice(KEEP)) rmSync(join(dir, old), { force: true });
    return file;
  } catch {
    throw Error("Pre-migration backup failed");
  }
}
