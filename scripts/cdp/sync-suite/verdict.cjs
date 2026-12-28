// What run.cjs decides from, apart from it so that rules.check.cjs can prove it.

/** SUITE_JOBS, or a third of the processors, 2 to 6. */
function workers(value, processors) {
  if (value === undefined || value === "") return Math.max(2, Math.min(6, Math.floor(processors / 3)));
  if (!/^[1-9]\d?$/.test(value) || Number(value) > 32) throw new Error(`SUITE_JOBS must be a whole number from 1 to 32, not "${value}"`);
  return Number(value);
}
/** One scenario's process. Exit code 0 counts only when something was checked and nothing failed. */
function judge(code, log) {
  const known = code === 3 ? /^KNOWN (.*)$/m.exec(log)?.[1] : undefined;
  if (known) return { ok: false, known };
  if (code !== 0) return { ok: false, why: /^(FAIL|BROKEN) /m.test(log) ? undefined : `the scenario stopped before its end (${code === null ? "killed" : `exit code ${code}`})` };
  if (!/^(PASS |RULES kept)/m.test(log)) return { ok: false, why: "the scenario ended without checking anything" };
  if (/^(FAIL|BROKEN) /m.test(log)) return { ok: false, why: "the scenario ended well although a check failed" };
  return { ok: true };
}
/** Did this scenario fail only for `cause`? Each failure counts with the lines below it; a broken rule is never the computer's fault. */
function onlyFor(cause, result) {
  if (result.ok || result.known || /^BROKEN /m.test(result.log)) return false;
  const failures = result.log.split(/^(?=(?:PASS|FAIL|INFO|NOTE|KNOWN|RULES|Sandbox|Pairing|Unpaired) )/m).filter((part) => part.startsWith("FAIL "));
  return failures.length > 0 && failures.every((part) => cause.test(part));
}
/** Windows sometimes doesn't open an app window's debugging port. That says nothing about Sync. */
const noWindow = (result) => onlyFor(/CDP did not come up on port/, result);
/**
 * Windows' credential store can lose entries when several programs use it at
 * once: a write succeeds and the entry isn't there. run.cjs repeats such a
 * scenario once, alone, if nothing else failed in it. The message doesn't prove
 * that Windows did it; if Sync removed the entry itself, it fails again.
 */
const MISSING = /No matching entry found in secure storage|Windows no longer has this device's sign-in/; // released plugins show the first
const lostPairing = (result) => onlyFor(MISSING, result);
function tally(jobs, results) {
  const known = results.filter((r) => r.known), failed = results.filter((r) => !r.ok && !r.known), passed = results.filter((r) => r.ok);
  const missing = jobs.map((job) => job.name).filter((name) => !results.some((r) => r.job.name === name));
  return { passed, known, failed, missing, ok: jobs.length > 0 && !failed.length && !missing.length && results.length === jobs.length };
}
module.exports = { workers, judge, noWindow, MISSING, lostPairing, tally };
