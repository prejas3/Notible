// A paired test window leaves its server token in the operating system's own
// credential store, which outlives the sandbox. Windows keeps about 500 of
// them; then no Notible on the computer can pair any more (NO-466). Every
// scenario that pairs therefore watches its windows and forgets its tokens.
const pairs = new Set();

/** Remembers the id of every pairing made in this window. */
function watch(page) {
  page.on("response", async (response) => {
    if (!/ipc\.localhost\/sync_pair$/.test(response.url())) return;
    const id = await response.json().then((body) => body?.id, () => null);
    if (id) pairs.add(id);
  });
}

/** Forgets them all, through any window that is still open. */
async function forget(page) {
  for (const id of pairs) {
    // Already gone after Disconnect: that is an error too, and fine.
    await page.evaluate((id) => window.__TAURI_INTERNALS__.invoke("sync_unpair", { id }).catch(() => {}), id);
    pairs.delete(id);
  }
}

module.exports = { watch, forget, pending: () => pairs.size };
