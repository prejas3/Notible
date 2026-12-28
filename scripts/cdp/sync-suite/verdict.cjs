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
/**
 * Windows' credential store loses entries when several programs use it at once:
 * a write succeeds and the entry isn't there. That says nothing about Sync, so
 * run.cjs repeats such a scenario once, alone. If Sync removed the entry itself,
 * it fails again.
 */
const lostPairing = (result) => !result.ok && !result.known && /No matching entry found in secure storage/.test(result.log);
function tally(jobs, results) {
  const known = results.filter((r) => r.known), failed = results.filter((r) => !r.ok && !r.known), passed = results.filter((r) => r.ok);
  const missing = jobs.map((job) => job.name).filter((name) => !results.some((r) => r.job.name === name));
  return { passed, known, failed, missing, ok: jobs.length > 0 && !failed.length && !missing.length && results.length === jobs.length };
}
module.exports = { workers, judge, lostPairing, tally };
