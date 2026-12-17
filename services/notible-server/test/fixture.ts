import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { defaults, type Settings } from "../src/config.ts";
import { start, type Auth } from "../src/server.ts";
import { randomUUID } from "node:crypto";
export const temporary = () => mkdtempSync(join(tmpdir(), "notible-test-"));
export const auth: Auth = {
  onboarded: () => true,
  authenticate: (token) =>
    ["A", "B", "C"].includes(token)
      ? { id: token, vault: token === "C" ? "other" : "v" }
      : undefined,
};
export const media = () => "media/" + randomUUID() + ".png";
export const own = "device-A.json";
export async function fixture(options: Partial<Settings> = {}) {
  const data = options.data ?? temporary();
  const settings = {
    ...defaults,
    locked: {},
    tls: "off",
    port: 0,
    logLevel: "error",
    ...options,
    data,
  };
  const server = await start(settings, auth);
  const url = "http://127.0.0.1:" + server.port;
  const call = (
    path: string,
    method = "GET",
    token = "A",
    body?: Buffer | string,
    headers: Record<string, string> = {},
  ) =>
    fetch(url + (path.startsWith("/") ? path : "/v1/vaults/v/" + path), {
      method,
      headers: { Authorization: "Bearer " + token, ...headers },
      body: body as BodyInit,
    });
  const put = (
    name: string,
    body: Buffer | string,
    rev = "*",
    token = "A",
    headers = {},
  ) =>
    call("blobs/" + name, "PUT", token, body, {
      [rev === "*" ? "If-None-Match" : "If-Match"]: rev,
      ...headers,
    });
  return {
    ...server,
    settings,
    call,
    put,
    async cleanup() {
      await server.stop();
      rmSync(data, { recursive: true, force: true });
    },
  };
}
