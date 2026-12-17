import {
  argon2,
  randomBytes,
  createHash,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  hkdfSync,
} from "node:crypto";
import { TOTP, Secret } from "otpauth";
import { readFileSync } from "node:fs";
import { requireThat } from "./config.ts";
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const equal = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(digest(a), "hex"), Buffer.from(digest(b), "hex"));
export const random = () => randomBytes(32).toString("base64url");
export function passwordSource(env: NodeJS.ProcessEnv) {
  const file = env.NOTIBLE_ADMIN_PASSWORD_FILE;
  return file
    ? readFileSync(file, "utf8").replace(/\r?\n$/, "")
    : env.NOTIBLE_ADMIN_PASSWORD;
}
function derive(message: string, nonce: Buffer, passes: number) {
  return new Promise<Buffer>((resolve, reject) =>
    argon2(
      "argon2id",
      { message, nonce, memory: 65536, passes, parallelism: 1, tagLength: 32 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}
export class Passwords {
  passes = 3;
  dummy = "";
  active = 0;
  async tune() {
    const start = performance.now();
    this.dummy = await this.encode(random());
    this.passes = Math.min(
      9,
      Math.max(3, Math.round(750 / (performance.now() - start))),
    );
    if (this.passes !== 3) this.dummy = await this.encode(random());
  }
  async encode(password: string, salt = randomBytes(16), passes = this.passes) {
    requireThat(
      typeof password === "string" &&
        password.length >= 12 &&
        password.length <= 512,
      400,
      "Password must have 12–512 characters",
    );
    requireThat(this.active < 4, 429, "Busy");
    this.active++;
    try {
      const hash = await derive(password, salt, passes);
      return [
        "",
        "argon2id",
        "v=19",
        "m=65536,t=" + passes + ",p=1",
        salt.toString("base64").replace(/=+$/, ""),
        hash.toString("base64").replace(/=+$/, ""),
      ].join("$");
    } finally {
      this.active--;
    }
  }
  async verify(candidate: string, record = this.dummy) {
    const [, , , params, salt] = record.split("$");
    const valid =
      typeof candidate === "string" &&
      candidate.length >= 12 &&
      candidate.length <= 512;
    const hash = await this.encode(
      valid ? candidate : random(),
      Buffer.from(salt, "base64"),
      Number(params.split(",")[1].slice(2)),
    );
    return valid && equal(record, hash);
  }
}
export function otp(secret?: string) {
  return new TOTP({
    issuer: "Notible",
    secret: secret ? Secret.fromBase32(secret) : new Secret({ size: 20 }),
  });
}
export function step(secret: string, value: string, time: number) {
  const generator = otp(secret);
  for (const delta of [0, -1, 1]) {
    const timestamp = time + delta * 30000;
    if (equal(generator.generate({ timestamp }), value))
      return Math.floor(timestamp / 30000);
  }
  return -1;
}
function totpKey(key: Buffer, user: string) {
  return Buffer.from(hkdfSync("sha256", key, user, "notible-totp-v1", 32));
}
export function seal(secret: string, user: string, key?: Buffer) {
  if (!key) return secret;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", totpKey(key, user), iv);
  return Buffer.concat([
    iv,
    cipher.update(secret),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
export function unseal(value: string, user: string, key?: Buffer) {
  if (!key) return value;
  const bytes = Buffer.from(value, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    totpKey(key, user),
    bytes.subarray(0, 12),
  );
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    cipher.update(bytes.subarray(12, -16)),
    cipher.final(),
  ]).toString();
}
