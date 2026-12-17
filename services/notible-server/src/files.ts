import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { open, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { requireThat } from "./config.ts";

const block = 64 * 1024,
  tag = 16;
export type FileRef = { hash: string; salt: string; size: number };
export function location(root: string, hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid file reference");
  return join(root, hash.slice(0, 2), hash.slice(2, 4), hash);
}
function derive(key: Buffer, salt: string) {
  return Buffer.from(
    hkdfSync("sha256", key, Buffer.from(salt, "hex"), "notible-storage-v1", 32),
  );
}
function nonce(index: number) {
  const iv = Buffer.alloc(12);
  iv.writeUInt32BE(index, 8);
  return iv;
}
// Independent authenticated blocks allow ranges without revealing unverified bytes.
export async function stage(
  root: string,
  input: AsyncIterable<Buffer>,
  size: number,
  key?: Buffer,
) {
  const temp = join(root, "incoming-" + randomUUID());
  const salt = key ? randomBytes(32).toString("hex") : "";
  const local = key && derive(key, salt);
  const digest = createHash("sha256");
  const fd = await open(temp, "wx", 0o600);
  try {
    let total = 0,
      used = 0,
      index = 0;
    const buffer = Buffer.allocUnsafe(block);
    async function flush() {
      let bytes: Buffer = buffer.subarray(0, used);
      if (local) {
        const cipher = createCipheriv("aes-256-gcm", local, nonce(index++));
        bytes = Buffer.concat([
          cipher.update(bytes),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
      }
      await fd.writeFile(bytes);
      used = 0;
    }
    for await (const chunk of input) {
      total += chunk.length;
      requireThat(total <= size, 413, "Too large");
      digest.update(chunk);
      for (let pos = 0; pos < chunk.length;) {
        const count = Math.min(block - used, chunk.length - pos);
        chunk.copy(buffer, used, pos, pos + count);
        used += count;
        pos += count;
        if (used === block) await flush();
      }
    }
    requireThat(total === size, 400, "Incomplete body");
    if (used) await flush();
    await fd.sync();
    await fd.close();
    return { temp, salt, size, hash: digest.digest("hex") };
  } catch (error) {
    await fd.close();
    await unlink(temp);
    throw error;
  }
}
export async function* readRange(
  fd: FileHandle,
  file: FileRef,
  start: number,
  end: number,
  key?: Buffer,
) {
  const local = key && derive(key, file.salt);
  try {
    for (let i = Math.floor(start / block); i * block <= end; i++) {
      const length = Math.min(block, file.size - i * block);
      let bytes: Buffer = Buffer.allocUnsafe(length + (local ? tag : 0));
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await fd.read(
          bytes,
          offset,
          bytes.length - offset,
          i * (block + (local ? tag : 0)) + offset,
        );
        if (!bytesRead) throw Error("Truncated blob");
        offset += bytesRead;
      }
      if (local) {
        const decipher = createDecipheriv("aes-256-gcm", local, nonce(i));
        decipher.setAuthTag(bytes.subarray(length));
        bytes = Buffer.concat([
          decipher.update(bytes.subarray(0, length)),
          decipher.final(),
        ]);
      }
      yield bytes.subarray(
        Math.max(0, start - i * block),
        Math.min(length, end + 1 - i * block),
      );
    }
  } finally {
    await fd.close();
  }
}
