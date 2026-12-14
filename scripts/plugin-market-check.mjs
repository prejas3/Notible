/**
 * Runnable check for the plugin market's silent-failure surfaces: the catalog
 * validator that stands between a downloaded JSON file and the installer, the
 * build-market-catalog generator, and GitHub-release resolution.
 *
 * node --experimental-strip-types scripts/plugin-market-check.mjs
 */
import assert from "node:assert/strict";
import { validatePluginCatalog } from "../src/core/extensions/update.ts";
// --- v2 catalog validator (Model A) ---------------------------------------
const entry = (over = {}) => ({
  id: "somedevs.kanban",
  name: "Kanban",
  author: "SomeDevs",
  description: "A board view.",
  repo: "somedevs/notible-kanban",
  minCoreVersion: "0.79.0",
  apiVersion: "1.11",
  ...over,
});
const catalog = (over = {}) => ({ schemaVersion: 2, generatedAt: "2026-09-09T10:00:00.000Z", plugins: [entry()], ...over });

validatePluginCatalog(catalog());
validatePluginCatalog(catalog({ plugins: [] }));

const rejects = (value, pattern, why) => assert.throws(() => validatePluginCatalog(value), pattern, why);
rejects(catalog({ schemaVersion: 1 }), /unsupported plugin catalog schema/, "the old signed v1 file must be refused, not guessed at");
rejects(catalog({ schemaVersion: 3 }), /unsupported plugin catalog schema/);
rejects(catalog({ generatedAt: "yesterday" }), /ISO date/);
rejects(catalog({ plugins: {} }), /must be an array/);
rejects(catalog({ extra: 1 }), /unexpected fields: extra/);
rejects(catalog({ plugins: [entry({ id: "NotValid" })] }), /invalid entry\.id/);
rejects(catalog({ plugins: [entry({ id: "nodot" })] }), /invalid entry\.id/, "id must be namespaced");
rejects(catalog({ plugins: [entry({ repo: "not-a-repo" })] }), /entry\.repo/);
rejects(catalog({ plugins: [entry({ repo: "https://github.com/a/b" })] }), /entry\.repo/, "repo is owner/name, not a URL");
rejects(catalog({ plugins: [entry({ repo: "a/.." })] }), /"\." or "\.\."/, "'.'/'..' path segments in repo are refused");
rejects(catalog({ plugins: [entry({ repo: "../evil" })] }), /"\." or "\.\."/);
rejects(catalog({ plugins: [entry({ name: "" })] }), /entry\.name/);
rejects(catalog({ plugins: [entry({ author: "" })] }), /entry\.author/);
rejects(catalog({ plugins: [entry({ minCoreVersion: "1.2" })] }), /entry\.minCoreVersion/);
rejects(catalog({ plugins: [entry({ apiVersion: "1" })] }), /entry\.apiVersion/);
rejects(catalog({ plugins: [entry({ extra: 1 })] }), /unexpected fields: extra/);
rejects(catalog({ plugins: [entry(), entry()] }), /duplicate catalog entry/);
// RESERVED_CATALOG_IDS is intentionally empty under Model A (the catalog is
// owner-merged by PR), so a first-party id like notible.graph must validate —
// the owner relists the built-in plugins that way.
validatePluginCatalog(catalog({ plugins: [entry({ id: "notible.graph" })] }));

// --- resolveGithubRelease -------------------------------------------------
import { resolveGithubRelease } from "../src/core/app/marketSource.ts";

const ghSource = { id: "somedevs.kanban", name: "Kanban", author: "SomeDevs", description: "", releaseBase: "https://github.com/somedevs/notible-kanban/releases/latest/download" };
const goodManifest = { id: "somedevs.kanban", name: "Kanban", version: "1.4.0", apiVersion: "1.11", minCoreVersion: "0.79.0", entry: "main.js" };

const withFetch = async (impl, fn) => {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = real; }
};
const jsonResponse = (body) => ({ ok: true, headers: { get: () => null }, body: null, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer });

await withFetch(async (url) => {
  assert.equal(url, "https://github.com/somedevs/notible-kanban/releases/latest/download/plugin.json");
  return jsonResponse(goodManifest);
}, async () => {
  const { manifest, zipUrl } = await resolveGithubRelease(ghSource);
  assert.equal(manifest.version, "1.4.0");
  assert.equal(manifest.maxCoreVersion, null);
  assert.equal(zipUrl, "https://github.com/somedevs/notible-kanban/releases/latest/download/somedevs.kanban.zip");
});

await withFetch(async () => jsonResponse({ ...goodManifest, id: "someone.else" }), async () => {
  await assert.rejects(resolveGithubRelease(ghSource), /different plugin id|does not match/);
});
await withFetch(async () => jsonResponse({ id: "somedevs.kanban" }), async () => {
  await assert.rejects(resolveGithubRelease(ghSource), /version|apiVersion|minCoreVersion/);
});
await withFetch(async () => jsonResponse({ ...goodManifest, version: "banana" }), async () => {
  await assert.rejects(resolveGithubRelease(ghSource), /semantic version/, "a non-semver release version is not installable");
});
await withFetch(async () => ({ ok: false, status: 404 }), async () => {
  await assert.rejects(resolveGithubRelease(ghSource), /404/);
});

// CCS/1 RULE:OFFICIAL-PLUGIN (NO-204): one definition for every trust label.
{
  const { isOfficialInstall } = await import("../src/core/app/marketSource.ts");
  assert.equal(isOfficialInstall("notible.nib", "package"), true, "market install of an official plugin is official");
  assert.equal(isOfficialInstall("notible.reportit", "package"), true);
  assert.equal(isOfficialInstall("notible.calendar", "builtin"), true);
  assert.equal(isOfficialInstall("Notible.Graph", "package"), true, "reserved prefix is case-insensitive");
  assert.equal(isOfficialInstall("notible.nib", "local-file"), false, "a folder claiming a notible. id stays untrusted");
  assert.equal(isOfficialInstall("example.hello", "package"), false, "third-party package stays community");
  assert.equal(isOfficialInstall("example.hello", "local-file"), false);
  assert.equal(isOfficialInstall("notiblex.nib", "package"), false, "prefix needs the dot");
  assert.equal(isOfficialInstall("notible.nib", undefined), false, "not installed is not official");

  const { readFileSync } = await import("node:fs");
  const app = readFileSync("src/core/app/CoreOnlyApp.tsx", "utf8");
  const matrix = readFileSync("src/product/CoreMatrixPanel.tsx", "utf8");
  const surfaces = readFileSync("src/core/app/CorePluginSurfaces.tsx", "utf8");
  // NO-261: both corner placements share one trust test.
  assert.match(app, /const isTrustedHelper = \(pluginId: string\) => [^\n]*isOfficialInstall\(entry\.plugin_id, entry\.source\)/, "corner caption uses isOfficialInstall");
  assert.equal((app.match(/<PluginCorner\b[\s\S]*?isTrusted=\{isTrustedHelper\}/g) ?? []).length, 2, "both corner placements use that test");
  assert.doesNotMatch(app, /isTrusted=\{[^\n]*entry\.verified/, "corner caption no longer trusts the legacy verified flag");
  assert.match(matrix, /const isOfficial = \(row: PluginRow\) => row\.source === "local"\s*&& isOfficialInstall\(/, "Settings rows use isOfficialInstall");
  assert.match(surfaces, /\{!trusted && <p className="core-corner-caption">/, "an untrusted helper keeps its caption");
  assert.match(surfaces, /t\("\{name\}, unverified", \{ name \}\)/, "third-party caption text unchanged");
}

console.log("Plugin market check passed.");
