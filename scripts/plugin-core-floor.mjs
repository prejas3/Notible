// CCS/1
// M:plugin-core-floor
// PURPOSE:flag a plugin.json whose minCoreVersion is older than the first Core that ships its apiVersion
// IO:manifest{apiVersion,minCoreVersion} -> problem string | null
// RULE:API_CORE_FLOOR[api] = first released Core with that plugin API (from docs/RELEASE_NOTES.md "Core x · plugin API y" lines)
// RULE:a new EXTENSION_API_VERSION needs a row here; scripts/plugin-core-floor-check.mjs fails until it has one
// LIMIT:APIs below 1.18 predate the release-notes record; they only need the market minimum, Core 0.80.0
// WHY:ReportIt 0.1.19 shipped apiVersion 1.30 with minCoreVersion 0.80.0 (NO-200/NO-201). The API gate still refused old Cores, but "needs Notible 0.80.0" was wrong.

export const MARKET_MIN_CORE = "0.80.0";

export const API_CORE_FLOOR = {
  "1.18": "0.87.5",
  "1.19": "0.88.1",
  "1.20": "0.91.0",
  "1.21": "0.91.2",
  "1.22": "0.92.2",
  "1.23": "0.94.0",
  "1.24": "0.95.0",
  "1.25": "0.95.0",
  "1.26": "0.95.0",
  "1.27": "0.95.1",
  "1.28": "0.96.0",
  "1.29": "0.99.0",
  "1.30": "1.0.0",
  "1.31": "1.2.0",
};

const parts = (value) => String(value).trim().split(".").map(Number);

export function compareVersions(a, b) {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export function coreFloorForApi(apiVersion) {
  const [major, minor] = parts(apiVersion);
  if (major !== 1 || !Number.isInteger(minor)) return null;
  const key = `1.${minor}`;
  if (API_CORE_FLOOR[key]) return API_CORE_FLOOR[key];
  const known = Object.keys(API_CORE_FLOOR).map((k) => parts(k)[1]);
  return minor < Math.min(...known) ? MARKET_MIN_CORE : null;
}

export function coreFloorProblem(manifest) {
  const label = `${manifest.id ?? "plugin"} ${manifest.version ?? ""}`.trim();
  if (typeof manifest.minCoreVersion !== "string") return `${label}: plugin.json has no minCoreVersion`;
  const floor = coreFloorForApi(manifest.apiVersion);
  if (!floor) return `${label}: apiVersion ${manifest.apiVersion} has no row in scripts/plugin-core-floor.mjs (add the first Core that ships it)`;
  if (compareVersions(manifest.minCoreVersion, floor) < 0) {
    return `${label}: minCoreVersion ${manifest.minCoreVersion} is older than Core ${floor}, the first to ship plugin API ${manifest.apiVersion}; set minCoreVersion to ${floor}`;
  }
  return null;
}
