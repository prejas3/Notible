import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  statfsSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve, dirname, relative, isAbsolute, sep } from "node:path";
import { requireThat, type Settings } from "./config.ts";

export function within(parent: string, child: string) {
  const rest = relative(resolve(parent), resolve(child));
  return (
    rest === "" ||
    (!isAbsolute(rest) && rest !== ".." && !rest.startsWith(".." + sep))
  );
}
const localDrives = new Set<string>();
export function localData(data: string) {
  const reject = () => {
    throw Error("SQLite requires local storage");
  };
  if (/^(\\\\|\/\/)/.test(data)) reject();
  let path = resolve(data);
  while (!existsSync(path)) {
    if (dirname(path) === path) reject();
    path = dirname(path);
  }
  path = realpathSync(path);
  for (const name of ["notible-server.db", "writer.lock", "maintenance.lock"]) {
    const file = join(path, name);
    if (existsSync(file) && realpathSync(file) !== file) reject();
  }
  if (process.platform === "win32") {
    if (!/^[a-z]:\\/i.test(path)) reject();
    if (localDrives.has(path.slice(0, 2))) return;
    const type = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[IO.DriveInfo]::new('" + path.slice(0, 2) + "').DriveType.ToString()",
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (!["Fixed", "Removable", "Ram"].includes(type.trim())) reject();
    localDrives.add(path.slice(0, 2));
  } else {
    const type = Number(
      BigInt.asUintN(32, statfsSync(path, { bigint: true }).type),
    );
    if ([0x6969, 0x517b, 0xff534d42, 0xfe534d42].includes(type)) reject();
    if (process.platform === "linux" && existsSync("/proc/self/mountinfo")) {
      for (const line of readFileSync("/proc/self/mountinfo", "utf8").split(
        "\n",
      )) {
        if (!line) continue;
        const [mount, fs] = line.split(" - ");
        const dest = mount
          .split(" ")[4]
          .replace(/\\([0-7]{3})/g, (_, n) =>
            String.fromCharCode(parseInt(n, 8)),
          );
        if (within(dest, path) && /^(nfs4?|smb\w*|cifs|fuse\.smb\w*) /.test(fs))
          reject();
      }
    }
    if (
      process.platform === "darwin" &&
      /\((smbfs|nfs)[,)]/.test(
        execFileSync("mount", { encoding: "utf8" })
          .split("\n")
          .filter(
            (l) =>
              l.includes(" on ") &&
              within(l.split(" on ")[1].split(" (")[0], path),
          )
          .join("\n"),
      )
    )
      reject();
  }
}
export function probe(path: string, bytes = 0) {
  const disk = statfsSync(path);
  requireThat(
    disk.bavail * disk.bsize >= bytes,
    507,
    "Insufficient storage space",
  );
  const test = join(path, ".write-" + randomUUID());
  writeFileSync(test, "probe", { flag: "wx", mode: 0o600, flush: true });
  unlinkSync(test);
}
export function storageStatus(c: Settings, root: string) {
  const warnings: string[] = [];
  const disks: Record<string, number | null> = {};
  for (const [name, path] of Object.entries({
    data: c.data,
    blobs: root,
    backups: c.backupDir,
  })) {
    try {
      const fs = statfsSync(path),
        free = fs.bavail * fs.bsize;
      disks[name] = free;
      if (free < 2 * 1024 ** 3 || fs.bavail < fs.blocks / 10)
        warnings.push(name + ": low space");
      if (name === "backups" && statSync(path).dev === statSync(c.data).dev)
        warnings.push("Backups share the data filesystem");
    } catch {
      disks[name] = null;
      warnings.push(name + ": unavailable");
    }
  }
  return { freeBytes: disks, warnings };
}
export function paths(c: Settings) {
  const base = resolve(c.blobDir || join(c.data, "blobs"));
  const dest = resolve(c.backupDir);
  requireThat(
    !within(base, c.data) &&
      !within(base, dest) &&
      !within(dest, base) &&
      !within(dest, c.data),
    400,
    "Overlapping storage paths",
  );
  return base;
}
// One local cross-process mutex protects the snapshot's file set against GC.
export function storageLock(c: Settings) {
  const lock = new DatabaseSync(join(c.data, "maintenance.lock"));
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    return;
  }
  return () => lock.close();
}
