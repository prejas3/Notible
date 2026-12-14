// CCS/1 PURPOSE:check every plugins/*/plugin.json against API_CORE_FLOOR | RULE:current EXTENSION_API_VERSION has a floor row
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { API_CORE_FLOOR, coreFloorForApi, coreFloorProblem } from "./plugin-core-floor.mjs";

const api = /EXTENSION_API_VERSION = "(\d+\.\d+)"/.exec(readFileSync(resolve("packages/plugin-api/src/index.ts"), "utf8"))?.[1];
assert.ok(api, "EXTENSION_API_VERSION not found in packages/plugin-api/src/index.ts");
assert.ok(API_CORE_FLOOR[api], `plugin API ${api} has no row in scripts/plugin-core-floor.mjs: add "${api}": "<first Core that ships it>"`);

// The rule itself.
assert.equal(coreFloorForApi("1.30"), "1.0.0");
assert.equal(coreFloorForApi("1.8"), "0.80.0");
assert.equal(coreFloorForApi("1.99"), null);
assert.match(coreFloorProblem({ id: "x.y", version: "0.1.19", apiVersion: "1.30", minCoreVersion: "0.80.0" }), /older than Core 1\.0\.0/);
assert.equal(coreFloorProblem({ id: "x.y", apiVersion: "1.30", minCoreVersion: "1.0.0" }), null);
assert.equal(coreFloorProblem({ id: "x.y", apiVersion: "1.21", minCoreVersion: "0.91.2" }), null);
assert.match(coreFloorProblem({ id: "x.y", apiVersion: "1.21" }), /no minCoreVersion/);
assert.match(coreFloorProblem({ id: "x.y", apiVersion: "1.99", minCoreVersion: "9.0.0" }), /no row/);

// Every shippable plugin in this repo (one with a minCoreVersion; probes without one never go to the market).
const problems = [];
let checked = 0;
for (const dir of readdirSync(resolve("plugins"))) {
  const file = join("plugins", dir, "plugin.json");
  if (!existsSync(file)) continue;
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  if (manifest.minCoreVersion === undefined) continue;
  checked += 1;
  const problem = coreFloorProblem(manifest);
  if (problem) problems.push(problem);
}
assert.deepEqual(problems, [], problems.join("\n"));
console.log(`Plugin core floor check passed: ${checked} plugins, API ${api} -> Core ${API_CORE_FLOOR[api]}.`);
