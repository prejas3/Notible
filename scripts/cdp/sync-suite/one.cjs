// One scenario in its own process: run.cjs starts it with SUITE_CASE.
const { readdirSync, rmSync } = require("node:fs");
const path = require("node:path");
const lab = require("./lab.cjs");

const cases = Object.assign({}, ...readdirSync(path.join(__dirname, "cases")).map((f) => require(path.join(__dirname, "cases", f))));
if (process.argv.includes("--list")) {
  console.log(JSON.stringify(cases));
  rmSync(lab.temp, { recursive: true });
  process.exit(0);
}
const place = lab.SIMPLE ? "simple" : lab.AT;
const chosen = cases[process.env.SUITE_CASE];
if (!chosen) { console.log(`FAIL there is no scenario "${process.env.SUITE_CASE}"`); process.exit(1); }
Object.assign(lab.options.allow, chosen.allow);
Object.assign(lab.options.stopped, chosen.stopped);
// A defect with a card of its own, or one that can't be mended here. Said on every run.
if (!process.env.SUITE_AGAINST) lab.options.known = chosen.known && !(chosen.known.only && chosen.known.only !== place) ? chosen.known : null;
lab.scenario(chosen.run);
