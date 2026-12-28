// Replays every sync failure we have had (NO-466): npm run test:sync-release
//
//   npm run test:sync-release                     everything, both plugins
//   npm run test:sync-release -- join three       only names that contain a word
//   npm run test:sync-release -- --list           names and the cards they cover
//   npm run test:sync-release -- --against <git ref> [--app <exe>] [words]
//       the same scenarios on older plugins (and an older app), to show that
//       they fail there. The older scenario files know only today's page and are left out.
//
// Needs: a fresh `npm run sandbox:build` (or NOTIBLE_SANDBOX_EXE), a debug
// build of the last released app in NOTIBLE_RELEASED_EXE, playwright-core
// (docs/AGENT_SANDBOX.md), the server's dependencies, and Windows.
// SUITE_JOBS: how many at once (default: a third of the processors, 2 to 6).
// SUITE_LOGS: where the logs go. Every scenario is its own process with its
// own sandboxes, folders and loopback server; nothing else is touched.
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tokens = require("../sync-tokens.cjs");
const verdict = require("./verdict.cjs");

// The last published plugins. They had no tag of their own; change it with each release.
const RELEASED_PLUGINS = "dbd4833"; // Sync 0.5.2, Sync Simple 0.5.16
const RELEASED_APP = "v1.3.0";

const repo = path.resolve(__dirname, "../../..");
const cdp = path.join(repo, "scripts/cdp");
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(name); return i >= 0 && Boolean(args.splice(i, 1)); };
const against = option("--against"), olderApp = option("--app"), list = flag("--list");
const words = args;
const stop = (text) => { console.error(text); process.exit(2); };

let width;
try { width = verdict.workers(process.env.SUITE_JOBS, os.availableParallelism()); } catch (error) { stop(error.message); }

const modules = process.env.NODE_PATH || path.join(os.tmpdir(), "notible-pw/node_modules");
if (!fs.existsSync(path.join(modules.split(path.delimiter)[0], "playwright-core"))) stop("playwright-core is not there; see docs/AGENT_SANDBOX.md");
const cases = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "one.cjs"), "--list"], { encoding: "utf8", env: { ...process.env, NODE_PATH: modules } }));
const where = { server: { SUITE_PLUGIN: "full", SUITE_PLACE: "server" }, folder: { SUITE_PLUGIN: "full", SUITE_PLACE: "folder" }, simple: { SUITE_PLUGIN: "simple", SUITE_PLACE: "folder" } };
let jobs = Object.entries(cases).flatMap(([id, c]) => c.on.map((on) => ({ name: `${id}/${on}`, covers: c.covers, file: "sync-suite/one.cjs", env: { SUITE_CASE: id, ...where[on] } })));
if (!against && !olderApp) jobs.push(...require("./jobs.cjs"));
if (words.length) jobs = jobs.filter((job) => words.some((word) => job.name.includes(word)));
if (!jobs.length) stop("No scenario has that name. See --list.");
if (list) { for (const job of jobs) console.log(`${job.name.padEnd(42)} ${job.covers}`); process.exit(0); }

// ------------------------------------------------------------- what it needs

const app = path.resolve(olderApp || process.env.NOTIBLE_SANDBOX_EXE || path.join(repo, "src-tauri/target/debug/NotibleApp.exe"));
if (!fs.existsSync(app)) stop(`The app is not there: ${app}\nRun: npm run sandbox:build`);
const releasedApp = process.env.NOTIBLE_RELEASED_EXE && path.resolve(process.env.NOTIBLE_RELEASED_EXE);
if (!releasedApp || !fs.existsSync(releasedApp)) stop(`Set NOTIBLE_RELEASED_EXE to a debug build of ${RELEASED_APP}. docs/RELEASE_OPERATIONS.md says how to make one.`);
if (!fs.existsSync(path.join(repo, "services/notible-server/node_modules"))) stop("Run: npm --prefix services/notible-server ci");
if (process.platform === "win32") {
  // Windows keeps about 500 credentials; when it is full, no pairing works.
  const kept = execFileSync("cmdkey", ["/list"], { encoding: "latin1" }).match(/target=/g)?.length ?? 0;
  if (kept > 480) stop(`Windows' credential store holds ${kept} entries and is nearly full, so pairing would fail. Remove the test windows' own ones, "….com.notible.sync.server.sandbox" (docs/AGENT_SANDBOX.md).`);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "notible-sync-suite-"));
const logs = path.resolve(process.env.SUITE_LOGS || path.join(temp, "logs"));
fs.mkdirSync(logs, { recursive: true });
/** The two plugins as they were at a commit. */
function unpack(ref) {
  const git = (...a) => execFileSync("git", a, { cwd: repo, maxBuffer: 1 << 26 });
  const out = path.join(temp, `plugins-${ref.replace(/\W/g, "_")}`);
  for (const file of git("ls-tree", "-r", "--name-only", ref, "plugins/notible-sync", "plugins/notible-sync-simple").toString().trim().split("\n")) {
    const to = path.join(out, path.relative("plugins", file));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, git("show", `${ref}:${file}`));
  }
  return out;
}
const env = {
  ...process.env, NODE_PATH: modules, NOTIBLE_SANDBOX_EXE: app, NOTIBLE_RELEASED_EXE: releasedApp,
  SUITE_RELEASED_PLUGINS: unpack(RELEASED_PLUGINS), SUITE_RULES: "1", SUITE_SHOTS: logs,
  ...(against ? { SUITE_PLUGINS: unpack(against) } : {}), ...(against || olderApp ? { SUITE_AGAINST: against || path.basename(app) } : {}),
};

// ----------------------------------------------------------------------- run

const LIMIT = 8 * 60_000;
const running = new Set();
/** Removes the pairings this log names and doesn't say are removed, and only those. */
function unpair(log) {
  const left = tokens.removeLeft(log);
  if (left.length) console.log(`NOTE ${left.length} test pairing(s) of this run stay in the credential store: ${left.join(", ")}`);
}
/** A scenario that was cut off: its windows and pairings go, by the names in its log. */
function sweep(log) {
  unpair(log);
  for (const [, name] of log.matchAll(/^Sandbox (\S+)$/gm)) try { execFileSync(process.execPath, [path.join(cdp, "sandbox.cjs"), "stop", name], { env, stdio: "ignore" }); } catch { /* closed already */ }
}
function start(job) {
  return new Promise((resolve) => {
    const t = Date.now();
    let log = "";
    const child = spawn(process.execPath, [path.join(cdp, job.file)], {
      cwd: repo, stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, ...job.env, ...(job.allow ? { SUITE_ALLOW: JSON.stringify(job.allow) } : {}), ...(job.oldPlugin ? { SUITE_OLD_PLUGIN: job.oldPlugin } : {}), ...(job.stopped ? { SUITE_STOPPED: JSON.stringify(job.stopped) } : {}) },
    });
    running.add({ child, log: () => log });
    const timer = setTimeout(() => { log += `\nFAIL took more than ${LIMIT / 60000} minutes`; child.kill(); }, LIMIT);
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { log += chunk; });
    child.on("close", (code) => {
      clearTimeout(timer);
      for (const r of running) if (r.child === child) running.delete(r);
      if (code === 0) unpair(log); else sweep(log);
      const { ok, known, why } = verdict.judge(code, log);
      if (why) log += `\nFAIL ${why}`;
      fs.writeFileSync(path.join(logs, `${job.name.replace("/", "--")}.log`), log);
      resolve({ job, ok, known, log, seconds: Math.round((Date.now() - t) / 1000) });
    });
  });
}
process.on("SIGINT", () => { for (const r of running) { r.child.kill(); sweep(r.log()); } process.exit(130); });

(async () => {
  const began = Date.now(), queue = [...jobs], results = [], alone = [];
  let pairings = "";
  console.log(`${jobs.length} scenarios, ${width} at once${against ? `, plugins from ${against}` : ""}\nApp: ${app}\nReleased: ${releasedApp}, plugins ${RELEASED_PLUGINS}\nLogs: ${logs}\n`);
  await Promise.all(Array.from({ length: width }, async () => {
    for (let job; (job = queue.shift());) {
      let r = await start(job);
      // Windows sometimes doesn't open an app window's debugging port. That says nothing about Sync.
      if (!r.ok && /CDP did not come up on port/.test(r.log)) { console.log(`again ${job.name}: its app window did not start`); r = await start(job); }
      pairings += `${r.log}\n`;
      if (verdict.lostPairing(r)) { alone.push(r); continue; }
      report(r);
    }
  }));
  for (const { job, log } of alone) {
    console.log(`again ${job.name}, alone: Windows' credential store had lost its pairing (first log: ${job.name.replace("/", "--")}.first.txt)`);
    fs.writeFileSync(path.join(logs, `${job.name.replace("/", "--")}.first.txt`), log);
    const r = await start(job);
    pairings += `${r.log}\n`;
    report(r);
  }
  const stay = tokens.removeReturned(pairings);
  if (stay.length) console.log(`NOTE these test pairings stay in the credential store: ${stay.join(", ")}`);
  function report(r) {
    const { job } = r;
    results.push(r);
    console.log(`${r.ok ? "ok   " : r.known ? "KNOWN" : "FAIL "} ${job.name} (${r.seconds} s)${r.known ? `: ${r.known}` : ""}`);
    if (!r.ok && !r.known) for (const line of r.log.split("\n").filter((l) => /^(FAIL|BROKEN) /.test(l)).slice(0, 8)) console.log(`      ${line.replace(/^BROKEN (\S+) \| ([^|]+) \| /, "rule broken: $2: ").slice(0, 300)}`);
  }
  const { passed, known, failed, missing, ok } = verdict.tally(jobs, results);
  const seconds = Math.round((Date.now() - began) / 1000);
  console.log(`\n${passed.length} passed, ${known.length} known, ${failed.length} failed${missing.length ? `, ${missing.length} NOT RUN` : ""}, in ${Math.floor(seconds / 60)} min ${seconds % 60} s`);
  for (const r of failed) console.log(`FAILED ${r.job.name} (${r.job.covers})`);
  for (const name of missing) console.log(`NOT RUN ${name}`);
  for (const name of fs.readdirSync(temp)) if (path.join(temp, name) !== logs) fs.rmSync(path.join(temp, name), { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
})().catch((error) => { console.error(error); process.exit(1); });
