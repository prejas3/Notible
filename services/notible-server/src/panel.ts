import {
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { parse, stringify } from "smol-toml";
import { defaults, validate, requireThat, Problem } from "./config.ts";
import { addresses } from "./network.ts";
import type { Accounts } from "./accounts.ts";
import { digest } from "./password.ts";

export const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
export function page(setup: boolean) {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
    (setup ? "Set up Notible Server" : "Notible Server") +
    '</title><link rel="stylesheet" href="/panel.css"></head><body><div id="root" data-setup="' +
    setup +
    '"></div><script type="module" src="/panel.js"></script></body></html>'
  );
}
export function asset(js: boolean) {
  return readFileSync(
    new URL(
      js ? "./panel-dist/panel.js" : "./panel-dist/panel.css",
      import.meta.url,
    ),
  );
}

type Key = keyof typeof defaults;
// Paths, credential sources and trust roots stay under host control. In
// particular, never accept an arbitrary file path from a browser session.
const hostOnly = new Set([
  "container",
  "blobDir",
  "backupDir",
  "storageTargets",
  "atRest",
  "atRestKeyFile",
  "keyFile",
  "certFile",
  "dnsTokenFile",
  "trustedProxies",
  "behindProxy",
]);
function file(a: Accounts) {
  const path = join(a.db.c.data, "config.toml");
  const source = existsSync(path) ? readFileSync(path, "utf8") : "";
  return { path, revision: digest(source), raw: parse(source) };
}
export function settings(a: Accounts) {
  const { revision, raw } = file(a),
    c = a.db.c;
  return {
    revision,
    fields: (Object.keys(defaults) as Key[]).map((name) => {
      const locked = c.locked[name];
      const redacted = locked === "secret" || name.endsWith("File");
      const selected = a.db.one(
        "SELECT value FROM settings WHERE key=?",
        "storage." + name,
      );
      const value = locked || selected ? c[name] : (raw[name] ?? c[name]);
      const saved = a.db.one(
        "SELECT value FROM settings WHERE key=?",
        "panel." + name,
      );
      return {
        name,
        source:
          locked ??
          (selected ||
          (saved &&
            saved.value === JSON.stringify(value) &&
            Object.hasOwn(raw, name))
            ? "panel"
            : Object.hasOwn(raw, name)
              ? "file"
              : "default"),
        locked: !!locked || hostOnly.has(name),
        value: redacted ? "Protected" : value,
        pending: !redacted && value !== c[name],
      };
    }),
  };
}
export function saveSettings(a: Accounts, actor: string, input: any) {
  const { path, revision, raw } = file(a),
    c = a.db.c;
  requireThat(
    revision === input.revision,
    409,
    "Settings changed. Refresh first.",
  );
  const changes = input.changes;
  requireThat(
    changes &&
      typeof changes === "object" &&
      !Array.isArray(changes) &&
      Object.keys(changes).length,
    400,
    "No changes",
  );
  const candidate = { ...c };
  for (const name of Object.keys(defaults) as Key[]) {
    if (!c.locked[name] && Object.hasOwn(raw, name))
      Object.assign(candidate, { [name]: raw[name] });
  }
  const edits: { name: Key; previous: unknown; value: unknown }[] = [];
  for (const name of Object.keys(changes) as Key[]) {
    requireThat(
      Object.hasOwn(defaults, name) && !c.locked[name] && !hostOnly.has(name),
      403,
      "Setting managed by host",
    );
    const value = changes[name];
    requireThat(
      typeof value === typeof defaults[name] &&
        (typeof value !== "number" ||
          (Number.isSafeInteger(value) && value >= 0)) &&
        (typeof value !== "string" ||
          (value.length <= 255 && !/[\x00-\x1f]/.test(value))),
      400,
      "Invalid " + name,
    );
    edits.push({ name, previous: candidate[name], value });
    raw[name] = value;
    Object.assign(candidate, { [name]: value });
  }
  try {
    validate(candidate);
    addresses(candidate);
    if (
      !candidate.name.trim() ||
      (!candidate.port && c.port) ||
      (!candidate.adminPort && c.adminPort)
    )
      throw Error("Name and ports required");
  } catch (error) {
    throw new Problem(400, (error as Error).message);
  }
  const tmp = path + "." + randomUUID();
  try {
    writeFileSync(tmp, stringify(raw), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    a.db.transaction(() => {
      for (const edit of edits) {
        a.audit(actor, "setting.saved", edit);
        a.db.run(
          "INSERT OR REPLACE INTO settings VALUES(?,?)",
          "panel." + edit.name,
          JSON.stringify(edit.value),
        );
      }
      requireThat(
        file(a).revision === revision,
        409,
        "Settings changed. Refresh first.",
      );
      renameSync(tmp, path);
    });
  } finally {
    rmSync(tmp, { force: true });
  }
  return settings(a);
}

export function recordRelease(a: Accounts) {
  const db = a.db;
  db.transaction(() => {
    const previous = db.one(
      "SELECT value FROM applied WHERE name='server.release'",
    );
    const next = {
      version,
      schema: db.one("PRAGMA user_version").user_version,
    };
    if (previous?.value === JSON.stringify(next)) return;
    a.audit("system", "release.changed", {
      previous: previous ? JSON.parse(previous.value) : null,
      ...next,
    });
    db.run(
      "INSERT OR REPLACE INTO applied VALUES('server.release',?)",
      JSON.stringify(next),
    );
  });
}

const compare = (x: string, y: string) => {
  const left = x.split(".").map(Number),
    right = y.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
};

// Only an explicit owner action contacts the registry. Never forward a
// browser cookie, deployment credential, server name or local version.
export async function checkRelease(a: Accounts, actor: string, get = fetch) {
  const registry = "https://ghcr.io";
  const repo = "prejas3/notible-server";
  const signal = AbortSignal.timeout(8000);
  try {
    const auth = await get(
      registry + "/token?service=ghcr.io&scope=repository:" + repo + ":pull",
      { signal, redirect: "error" },
    );
    if (!auth.ok) throw Error();
    const { token } = (await auth.json()) as { token: string };
    if (!token) throw Error();
    const endpoint = new URL("/v2/" + repo + "/tags/list", registry);
    let page = endpoint;
    const tags: string[] = [];
    // Keep the previous check if pagination fails or exceeds the shared budget.
    for (let count = 0; ; count++) {
      if (count >= 20) throw Error();
      const result = await get(page.href, {
        signal,
        redirect: "error",
        headers: { authorization: "Bearer " + token },
      });
      if (!result.ok) throw Error();
      const body = await result.json();
      if (!Array.isArray(body.tags)) throw Error();
      for (const tag of body.tags) tags.push(tag);
      const link = result.headers.get("link");
      if (!link) break;
      const next = link.match(/<([^>]+)>\s*;\s*rel\s*=\s*(?:"next"|next\b)/i);
      if (!next) break;
      page = new URL(next[1], page);
      // Only a pagination query may change on an authenticated request.
      if (page.origin !== registry || page.pathname !== endpoint.pathname ||
          page.username || page.password || page.hash) throw Error();
    }
    const latest = tags
      .filter((tag) => /^v?[0-9]{1,6}([.][0-9]{1,6}){1,2}$/.test(tag))
      .map((tag) => tag.replace(/^v/, ""))
      .sort(compare)
      .at(-1);
    if (!latest) throw Error();
    // Retain security notices even when a later routine release supersedes them.
    const security = tags
      .filter((tag) => /^security-\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(tag))
      .map((tag) => tag.slice("security-".length))
      .filter((tag) => tags.includes(tag) && compare(tag, latest) <= 0)
      .sort(compare)
      .at(-1);
    const release = { latest, security, checked: a.db.now() };
    a.db.transaction(() => {
      a.db.run(
        "INSERT OR REPLACE INTO settings VALUES('panel.release',?)",
        JSON.stringify(release),
      );
      a.audit(actor, "release.checked", release);
    });
    return release;
  } catch {
    throw new Problem(
      503,
      "Could not read stable tags from GHCR. Check the registry and network.",
    );
  }
}
export function lastCheck(a: Accounts) {
  const row = a.db.one("SELECT value FROM settings WHERE key='panel.release'");
  if (!row) return null;
  const result = JSON.parse(row.value);
  return {
    ...result,
    available: compare(result.latest, version) > 0,
    important: !!result.security && compare(result.security, version) > 0,
  };
}
