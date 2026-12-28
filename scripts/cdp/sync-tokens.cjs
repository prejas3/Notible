// A paired test window leaves its server token in the operating system's own
// credential store, which outlives the sandbox. Windows keeps about 500 of
// them; then no Notible on the computer can pair any more (NO-466). Every
// scenario that pairs therefore watches its windows and forgets its tokens.
// A pairing stays tracked until the app removed it. "Pairing <id>" and
// "Unpaired <id>" go to the log, so that run.cjs can remove what a killed
// scenario left, and only that.
const { execFileSync } = require("node:child_process");
const pairs = new Set();
const gone = (id) => { if (pairs.delete(id)) console.log(`Unpaired ${id}`); };
/** keyring's NoEntry: there is nothing left to remove. */
const NO_ENTRY = /no matching (entry|credential)/i;

/** Remembers the id of every pairing made in this window, and of every one it removed. */
function watch(page) {
  page.on("response", async (response) => {
    const command = /ipc\.localhost\/(sync_pair|sync_unpair)$/.exec(response.url())?.[1];
    if (!command) return;
    try {
      if (response.headers()["tauri-response"] === "error") return;
      if (command === "sync_unpair") return gone(JSON.parse(response.request().postData())?.id);
      const id = (await response.json())?.id;
      if (id) { pairs.add(id); console.log(`Pairing ${id}`); }
    } catch { /* the window closed meanwhile */ }
  });
}

/** Forgets them all, through any window that is still open. What fails stays tracked. */
async function forget(page) {
  for (const id of [...pairs]) {
    const error = await page.evaluate((id) => window.__TAURI_INTERNALS__.invoke("sync_unpair", { id }).then(() => null, (e) => String(e?.message ?? e)), id).catch((e) => `the window is closed: ${e.message}`);
    if (error === null || NO_ENTRY.test(error)) gone(id);
    else console.log(`NOTE pairing ${id} is still in the credential store: ${error.slice(0, 160)}`);
  }
}

/** The pairings a log names and doesn't say are removed. */
function left(log) {
  const ids = new Set();
  for (const [, word, id] of log.matchAll(/^(Pairing|Unpaired) ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\r?$/gm)) if (word === "Pairing") ids.add(id); else ids.delete(id);
  return [...ids];
}
const target = (id) => `${id}.com.notible.sync.server.sandbox`;
const cmdkey = (...args) => execFileSync("cmdkey", args, { encoding: "latin1", stdio: ["ignore", "pipe", "ignore"] });
/** Every pairing a log names. */
const named = (log) => [...new Set([...log.matchAll(/^Pairing ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\r?$/gm)].map((m) => m[1]))];
/** Removes those of a scenario that was cut off. Returns the ids that are still there. */
const removeLeft = (log, run) => remove(left(log), run);
/** Windows' store isn't safe with several programs at once: a removed entry can come back. So the run looks again at the end. */
function removeReturned(log, run = cmdkey) {
  if (run === cmdkey && process.platform !== "win32") return [];
  const now = run("/list");
  return remove(named(log).filter((id) => now.includes(target(id))), run);
}
function remove(ids, run = cmdkey) {
  if (!ids.length || (run === cmdkey && process.platform !== "win32")) return ids;
  for (const id of ids) try { run(`/delete:${target(id)}`); } catch { /* the list below tells */ }
  const now = run("/list");
  return ids.filter((id) => now.includes(target(id)));
}

module.exports = { watch, forget, left, removeLeft, removeReturned, pending: () => pairs.size };
