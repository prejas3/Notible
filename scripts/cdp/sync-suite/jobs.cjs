// The scenarios that existed before the suite, as jobs of it. `env` picks the
// mode; `allow` and `stopped` are explained in rules.cjs (null: disconnected at the end).
const server = (name, env, rest) => ({ name, file: "scenarios/sync-server.cjs", env: { SYNC_DISCOVER: "0", ...env }, ...rest });
const folder = (name, env, rest) => ({ name, file: "scenarios/sync-shared-folder.cjs", env, ...rest });

module.exports = [
  server("server-full-tour", {}, { covers: "NO-383 NO-472" }),
  server("server-crash", { SYNC_CRASH: "1" }, { covers: "NO-454", stopped: { A: null, B: null } }),
  server("server-update-from-released", { SYNC_MIGRATE: "1" }, { covers: "NO-454 NO-457", stopped: { A: null, B: null } }),
  server("server-unreadable-pairing", { SYNC_RECOVER: "1" }, { covers: "NO-456 NO-461", stopped: { A: null, B: null } }),
  server("server-different-key", { SYNC_DIFFERENT_KEY: "1" }, { covers: "NO-464" }),
  server("server-missing-plugin", { SYNC_MISSING_PLUGIN: "1" }, { covers: "NO-469" }),
  server("server-open-note", { SYNC_OPEN_NOTE: "1" }, { covers: "NO-443" }),
  server("server-images", { SYNC_IMAGES: "1" }, { covers: "NO-471" }),
  server("server-move", { SYNC_MOVE: "1" }, { covers: "NO-481 NO-482" }),
  server("server-pacing", { SYNC_PACING: "1" }, { covers: "NO-476", stopped: { B: "still-listed" } }),
  server("server-ordinary", { SYNC_ORDINARY: "1" }, { covers: "NO-444" }),
  server("server-first-join", { SYNC_FIRST_TRASH: "1" }, { covers: "NO-444 NO-447" }),
  server("server-first-join-released", { SYNC_FIRST_TRASH: "1", SYNC_RELEASED_B: "1" }, { covers: "NO-447", oldPlugin: "B", allow: { why: "the released B drops the unsent edits of a deleted task, issue and project before it ever sends them (NO-466)", lost: ["task", "issue", "project"].map((type) => ({ title: `delete-${type}-edit`, kind: "content", text: `delete-${type}-edit draft` })) } }),
  server("server-restore", { SYNC_RESTORE: "1" }, { covers: "NO-458 NO-459" }),
  server("server-restore-same", { SYNC_RESTORE: "same" }, { covers: "NO-459" }),
  server("server-restore-peer", { SYNC_RESTORE: "peer" }, { covers: "NO-459" }),
  server("server-restore-sequence", { SYNC_RESTORE: "sequence" }, { covers: "NO-459 NO-483" }),
  server("server-last-sync-sole", { SYNC_LAST: "sole" }, { covers: "NO-486" }),
  server("server-last-sync-peer", { SYNC_LAST: "peer" }, { covers: "NO-486" }),
  server("server-last-sync-offline", { SYNC_LAST: "offline" }, { covers: "NO-486", stopped: { A: "still-listed", B: null } }),
  server("server-rollback-folder", { SYNC_ROLLBACK: "folder" }, { covers: "NO-474" }),
  server("server-rollback-server", { SYNC_ROLLBACK: "server" }, { covers: "NO-474" }),
  server("server-recovered-workspace", { SYNC_RECOVERED: "1" }, { covers: "NO-500" }),
  ...["folder", "server", "old-folder", "old-server"].map((kind) => server(`copied-profile-${kind}`, { SYNC_COPY: kind }, { covers: "NO-473 NO-499" })),
  folder("folder-simple-picked", { SYNC_PICK: "1" }, { covers: "NO-443", stopped: { A: null } }),
  folder("folder-full-paired", { SYNC_PAIRED: "1" }, { covers: "NO-443", stopped: { A: null } }),
  folder("folder-damaged-upload", { SYNC_PICK: "1", SYNC_DAMAGE: "1" }, { covers: "NO-453" }),
  folder("folder-damaged-upload-full", { SYNC_PAIRED: "1", SYNC_DAMAGE: "1" }, { covers: "NO-453" }),
  folder("pinned-connections", { SYNC_PICK: "1", SYNC_TLS: "1" }, { covers: "NO-472", stopped: { A: null } }),
  { name: "damaged-workspace-file", file: "scenarios/restore-damaged.cjs", env: {}, covers: "NO-498 NO-500" },
];
