// NO-244 EDITOR-SUITE: the editor's regression gate. Run on every change to
// the editor (see docs/AGENT_SANDBOX.md, "Editor changes"):
//
//   npm run test:editor               # build the sandbox once, run everything
//   npm run test:editor -- --no-build # reuse the current sandbox build
//
// Builds the debug sandbox once, then runs the editor-behaviour cases and the
// older single-purpose editor scenarios one after another, each in its own
// disposable sandbox that the scenario stops and deletes. Expected failures
// (known: true in editor-behaviour.cjs) are reported but do not fail the run.
// e14-slash-blocks installs Tables from the market, so it needs internet.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repo = path.resolve(__dirname, "../..");
const scenarios = ["editor-behaviour", "note-line-spacing", "markdown-paste", "slash-trigger", "e14-slash-blocks", "note-look-b", "unsaved-draft", "sidebar-b", "settings-a", "settings-search", "mermaid-long-labels", "heading-links"];
const args = process.argv.slice(2);
const env = { ...process.env };
// docs/AGENT_SANDBOX.md: playwright-core lives outside the repo.
const playwright = path.join(process.env.TEMP ?? os.tmpdir(), "notible-pw", "node_modules");
if (!env.NODE_PATH && fs.existsSync(path.join(playwright, "playwright-core"))) env.NODE_PATH = playwright;

function run(label, command, commandArgs) {
  console.log(`\n=== ${label}`);
  const started = Date.now();
  const result = spawnSync(command, commandArgs, { cwd: repo, env, stdio: "inherit", shell: command === "npm" });
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`=== ${label}: ${result.status === 0 ? "passed" : `FAILED (exit ${result.status ?? result.signal})`} in ${seconds} s`);
  return result.status === 0;
}

if (!args.includes("--no-build") && !run("sandbox build", "npm", ["run", "sandbox:build"])) process.exit(1);
const only = args.filter((arg) => !arg.startsWith("--"));
const failed = [];
for (const scenario of scenarios.filter((name) => !only.length || only.includes(name))) {
  if (!run(scenario, process.execPath, [path.join(__dirname, "scenarios", `${scenario}.cjs`)])) failed.push(scenario);
}
console.log(failed.length ? `\nEditor suite FAILED: ${failed.join(", ")}` : "\nEditor suite passed");
process.exit(failed.length ? 1 : 0);
