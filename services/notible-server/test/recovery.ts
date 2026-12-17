// Run "seed" and "recover" on independent machines sharing only the backup folder.
import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { config } from "../src/config.ts";
import { Store } from "../src/store.ts";
import { Accounts } from "../src/accounts.ts";
import { Backups } from "../src/backups.ts";
import { execute } from "../src/cli.ts";
import { stage, readRange, location } from "../src/files.ts";
import { open } from "node:fs/promises";

export async function upload(
  s: Store,
  bytes: Buffer,
  match = "*",
  vault = "vault",
) {
  const name = "device-A.json";
  const file = await stage(
    s.root,
    (async function* () {
      yield bytes;
    })(),
    bytes.length,
    s.key,
  );
  return s.commit(
    { device: { vault, id: "A" }, name, match, key: "", signature: "" },
    file,
  );
}
export async function read(s: Store, vault = "vault") {
  const file = s.head(vault, "device-A.json")!;
  const fd = await open(location(s.root, file.hash), "r");
  const chunks = [];
  for await (const buf of readRange(fd, file, 0, file.size - 1, s.key))
    chunks.push(buf);
  return Buffer.concat(chunks);
}
if (import.meta.main) {
  const c = config();
  assert(process.env.NOTIBLE_DATA && process.env.NOTIBLE_BACKUP_DIR);
  assert(!existsSync(join(c.data, "notible-server.db")));
  if (process.argv[2] === "seed") {
    const store = new Store(c);
    try {
      const accounts = new Accounts(store);
      const { vault } = await accounts.create(
        "owner",
        randomBytes(32).toString("hex"),
        "test",
        true,
      );
      const bytes = randomBytes(200000);
      await upload(store, bytes, "*", vault);
      const item = await new Backups(store).save();
      console.log(item.id, createHash("sha256").update(bytes).digest("hex"));
    } finally {
      store.close();
    }
  } else {
    const [, , mode, id, hash] = process.argv;
    assert.equal(mode, "recover");
    await execute(c, ["backup", "restore", id], {});
    const store = new Store(c);
    try {
      const a = new Accounts(store);
      assert(a.onboarded());
      const [vault] = a.vaults(a.users()[0].id);
      assert.equal(
        createHash("sha256")
          .update(await read(store, vault))
          .digest("hex"),
        hash,
      );
      console.log(
        "Restored owner, vault, and exact 200000-byte payload on fresh data path",
      );
    } finally {
      store.close();
    }
  }
}
