// SYNC-PANEL (NO-460): the wiring between sync-page.js and the sync itself.
// The same text in both plugins, like the page: this file is the source and
// `node scripts/sync-page-inline.mjs` copies it between the sync-panel markers.
// It keeps what a page can't: the picked folder, a Google sign-in that isn't in
// use yet, a checked server. The plugin around it gives `serverPanel` (null in
// Sync Simple), `switchTarget`, `finalSync` and the transports.

/**
 * Google's sign-in for a place that isn't connected yet. It is written to the
 * real storage only by `connect`, so trying another account or cancelling
 * leaves the connected place as it was.
 */
function draftGoogle(sync) {
  const { storage, oauth } = sync.context;
  const own = { refreshToken: storage.get("drivePaused") ? undefined : storage.get("refreshToken") };
  const draft = new Google({
    get: (key) => (["refreshToken", "drivePaused", "folderId", "mediaFolderId"].includes(key) ? own[key] : storage.get(key)),
    set: (key, value) => { own[key] = value; },
    delete: (key) => { delete own[key]; },
    commit: async (changes) => { Object.assign(own, changes); },
  }, oauth);
  draft.started = own.refreshToken;
  return draft;
}

/** What went wrong, as a problem of the page. The page has the words; `detail` is for whoever has to look further. */
export function problemOf(sync, error, { path, remote = sync.remote } = {}) {
  if (error?.pageProblem) return error.pageProblem;
  if (error?.recoveryKey || sync.context.storage.pairingFailed) return { code: "not-saved" };
  if (error?.keyProblem) return { code: error.keyProblem };
  const detail = String(error?.message ?? error ?? "").slice(0, 400);
  const folder = path && folderProblem(error, path, Boolean(remote?.listedMedia));
  if (folder) return folder;
  if (/^(Sign-in (timed out|was declined|failed)|Could not open Google sign-in)/i.test(detail)) return { code: "google-not-signed-in" };
  if (error?.full || /os error (112|39|28)\b|insufficient storage|storageQuotaExceeded/i.test(detail)) return { code: "full" };
  if (/Reading pasted images is switched off/.test(detail)) return { code: "image-access" };
  if (/(returned|:) 429\b|rateLimitExceeded/i.test(detail)) return { code: "too-many" };
  if (error?.retryDrive || /(returned|:) 5\d\d\b|^Google token re(quest|fresh) failed|failed to fetch|NetworkError/i.test(detail)) return { code: "offline" };
  return serverPanel?.problem(error) ?? { code: "unknown", detail };
}

const asked = (code, more) => Object.assign(new Error(code), { pageProblem: { code, ...more } });

export function mountPanel(sync, container) {
  const { storage, data, ui, i18n } = sync.context;
  const api = data.sync;
  // Both live as long as the plugin runs: the page itself sends people to
  // Backups and Plugins, and they come back to the same step.
  const memory = sync.pageMemory ??= {};
  const draft = sync.pageDraft ??= {};
  const places = [...(serverPanel && api.server ? ["server"] : []), "drive", ...(api.folder ? ["folder"] : [])];
  let page = null;
  let counts = null;
  let disposed = false;

  const place = () => (sync.target?.kind === "server" ? "server" : sync.remote instanceof SharedFolder ? "folder" : "drive");
  const paired = () => Boolean((SIMPLE || storage.get("key")) && (sync.target || sync.remote.signedIn() || storage.get("lastSync")));
  function start(from = null, movingFrom = null) {
    draft.setup = { start: from && { ...from, place: places.includes(from.place) ? from.place : places[0] }, canCancel: paired(), movingFrom };
    draft.folder = !movingFrom && sync.target?.path ? sync.target : null;
    draft.drive = draftGoogle(sync);
    draft.checked = draft.notice = null;
    void count();
  }
  async function releaseFolder() {
    const { folder } = draft;
    draft.folder = null;
    if (folder && folder.id !== sync.target?.id) await api.folder?.forget(folder.id).catch(() => {});
  }
  async function count() {
    const rows = (await api.export()).objects.filter((row) => !row.trashed_at);
    const of = (type) => rows.filter((row) => row.type === type).length;
    counts = { notes: of("note"), tasks: of("task"), images: mediaNamesOf(rows).length };
    counts.other = rows.length - counts.notes - counts.tasks;
    paint();
  }

  // ------------------------------------------------------------ state for the page
  function liveProblem() {
    const { remote, status, target } = sync;
    // A move notice carries the device's id. People know it by its name.
    if (sync.placeProblem) return { ...sync.placeProblem, device: Object.entries(storage.get("peers") ?? {}).find(([id]) => id.split(".")[0] === sync.placeProblem.device)?.[1].name };
    // Connected, so it isn't a typing error: another device uses another key.
    if (sync.keyProblem) return SIMPLE ? { code: sync.keyProblem } : { code: "unread", devices: [{ reason: "key" }] };
    if (remote instanceof Google && !remote.signedIn()) return { code: "google-signed-out", own: Boolean(draft.signedOut) };
    const error = remote.problem ?? (status.state === "error" ? sync.pageError : null);
    if (error?.unfinished) {
      const { waiting = [] } = sync;
      const held = waiting.find((item) => item.reason === "open");
      const clock = waiting.find((item) => item.reason === "clock");
      return held ? { code: "note-open", title: held.name } : clock ? { code: "clock", device: clock.device, until: clock.until } : { code: "unfinished" };
    }
    if (error) {
      const found = problemOf(sync, error, { path: target?.path });
      return found.code === "offline" ? { ...found, since: remote.contact || undefined, retryAt: sync.retryAt } : found;
    }
    if (sync.strangeKey) return { code: "key-file" };
    if (sync.unread.length) return { code: "unread", devices: sync.unread };
    if (status.state === "error" && !sync.waiting?.length) return { code: "unknown", detail: status.text };
    return target?.moving && status.state !== "busy" ? { code: "unfinished" } : null;
  }
  function state() {
    const { setup, recoveryKey } = draft;
    const blocked = Boolean(storage.pairingFailed || recoveryKey);
    const key = recoveryKey ?? storage.get("key");
    const problem = blocked ? { code: "not-saved" } : draft.notice ?? (setup ? null : liveProblem());
    const working = draft.finishing || sync.status.state === "busy";
    const devices = Object.entries(storage.get("peers") ?? {})
      .sort(([, a], [, b]) => (b.writtenAt ?? 0) - (a.writtenAt ?? 0))
      .map(([id, peer]) => ({ id, name: peer.name, lastSeen: peer.writtenAt, movedTo: sync.moves?.get(id.split(".")[0])?.place }));
    return {
      edition: SIMPLE ? "simple" : "full", places, blocked, problem, devices,
      device: { name: sync.deviceName(), kind: "computer" }, local: counts,
      key: SIMPLE || !key ? null : { value: key, saved: Boolean(storage.get("keySaved")) },
      connection: setup ? null : {
        place: place(), role: storage.get("syncRole") ?? "other", path: sync.target?.path,
        name: sync.target?.name, version: sync.target?.version, address: sync.target?.origin, fingerprint: sync.target?.fingerprint,
      },
      setup: setup && { ...setup, folder: draft.folder, google: { signedIn: draft.drive.signedIn() } },
      syncing: working, lastSync: storage.get("lastSync"), lastResult: sync.lastResult,
      pending: Boolean(storage.get("pendingSince")),
      transfer: sync.target?.moving && !setup && !problem ? sync.progress ?? {} : null,
      waiting: setup ? [] : sync.waiting ?? [], invite: draft.invite,
      settings: { auto: storage.get("auto") ?? true, minutes: storage.get("intervalMinutes") ?? DEFAULT_INTERVAL_MINUTES, notices: storage.get("mergeNotices") ?? true },
    };
  }
  const paint = () => { if (!disposed) page?.update(state()); };

  // ---------------------------------------------------------------------- actions
  function clearProblem() {
    draft.notice = null;
    if (draft.setup) draft.setup.problem = null;
  }
  /** What a run finds is in the status, which outlives this page and clears by itself. */
  async function run() {
    clearProblem();
    await sync.run().catch(() => {});
  }
  /** One more sync before the user leaves a place. Null: go on. */
  async function last(action, anyway) {
    if (anyway || (action === "move" && sync.placeProblem?.code === "moved")) return null;
    draft.finishing = true;
    paint();
    try {
      const issue = await finalSync(sync, action);
      // Written by others and not taken in here: it stays behind in the old place.
      const behind = action === "move" ? sync.waiting?.filter((item) => ["plugin", "clock", "space", "refused", "rejected"].includes(item.reason)) ?? [] : [];
      if (!issue && behind.length) return { code: "last-sync", action, sent: true, items: behind.filter((item) => item.name) };
      return issue && { ...issue, items: issue.items ?? (issue.sent ? sync.waiting?.filter((item) => item.name) : issue.known) };
    } finally { draft.finishing = false; }
  }
  /** A folder or Google Drive. The server has its own way in, `serverPanel.connect`. */
  async function connectPlace(form, stored) {
    const next = form.place === "folder" ? draft.folder : null;
    if (form.place === "folder" && !next) throw asked("folder-missing");
    const { drive } = draft;
    const remote = next ? transport(sync.context, next) : drive;
    draft.remote = remote;
    if (!remote.signedIn()) throw asked("google-signed-out");
    const empty = await sync.checkEmpty(remote, form.role ?? "other", { path: next?.path });
    if (empty) throw asked("empty", empty);
    let key = stored;
    if (!SIMPLE) {
      if (form.key) { try { key = migrationKey(null, null, form.key); } catch { throw asked("wrong-key"); } }
      if (!key && form.role === "other") throw asked("key-missing");
      await checkPlaceKey(remote, key ? decodeKey(key) : null, ownNames(remote, await api.export()));
      key ??= encodeKey(crypto.getRandomValues(new Uint8Array(32)));
    }
    const account = !next && drive.refreshToken !== storage.get("refreshToken");
    if (account || next?.id !== sync.target?.id || !sync.remote.signedIn())
      await switchTarget(sync, next, key, { account: next ? undefined : drive.refreshToken });
    else if (stored !== key) {
      await savePairing(storage, { key });
      await sync.forgetLineage();
      sync.seen = new Map();
      sync.pushedDigest = undefined;
      sync.keyProblem = null;
      sync.unread = [];
    }
    if (stored && stored !== key) storage.set("checkMedia", true);
  }

  let stopSignIn = null;
  const actions = {
    dismissProblem: clearProblem,
    count,
    async chooseFolder() {
      const picked = await api.folder.pick(SIMPLE);
      if (!picked) return;
      if (!draft.setup) start({ place: "folder", role: SIMPLE ? null : "other" });
      await releaseFolder();
      draft.folder = picked;
      clearProblem();
    },
    async signIn() {
      clearProblem();
      const remote = draft.setup ? draft.drive : sync.remote;
      const stopped = new Promise((resolve) => { stopSignIn = () => resolve(true); });
      // Core waits three minutes for the browser. The user may stop waiting
      // sooner; finishing in the browser after that still counts.
      const signing = remote.signIn().then(() => { draft.signedOut = false; clearProblem(); paint(); });
      signing.catch(() => {});
      if (await Promise.race([signing, stopped])) return;
      if (!draft.setup) await run();
    },
    stopSignIn: () => stopSignIn?.(),
    async signOut({ anyway } = {}) {
      clearProblem();
      // In a setup nothing is connected yet: only forget which account was picked.
      if (draft.setup) { await savePairing(draft.drive.storage, { refreshToken: undefined }); draft.drive = Object.assign(new Google(draft.drive.storage, sync.context.oauth), { started: undefined }); return; }
      if ((draft.notice = await last("signOut", anyway))) return;
      await sync.remote.signOut();
      await sync.forgetLineage();
      draft.signedOut = true;
    },
    async connect(form) {
      const { setup } = draft;
      clearProblem();
      setup.busy = true;
      paint();
      try {
        if (setup.movingFrom) {
          setup.busy = t("Syncing this device once more…");
          const issue = await last("move", form.anyway);
          // The user has already said to go on without these.
          const agreed = new Set(setup.agreed?.map((item) => item.id ?? item.name));
          if (issue && !(issue.items?.length && issue.items.every((item) => agreed.has(item.id ?? item.name)))) { setup.problem = issue; return; }
          setup.busy = true;
          paint();
        }
        while (sync.applying) await sync.running;
        const stored = storage.get("key");
        const name = form.deviceName || sync.deviceName();
        if (form.place === "server") await serverPanel.connect(sync, draft.checked, form, name, stored);
        else await connectPlace(form, stored);
        if (stored !== storage.get("key")) storage.delete("keySaved");
        await savePairing(storage, { deviceName: name });
        storage.set("syncRole", form.role ?? "other");
        draft.setup = draft.checked = draft.drive = null;
        draft.signedOut = false;
        await releaseFolder();
      } finally { setup.busy = false; }
      void run();
    },
    async cancelSetup() {
      await releaseFolder();
      draft.setup = draft.checked = draft.drive = null;
      clearProblem();
    },
    async changePlace({ anyway }) {
      const agreed = anyway ? draft.notice?.items : null;
      clearProblem();
      const issue = await last("move", anyway);
      if (issue) { draft.notice = issue; return; }
      start(null, place());
      draft.setup.agreed = agreed;
    },
    async disconnect({ anyway }) {
      clearProblem();
      if ((draft.notice = await last("disconnect", anyway))) return;
      const device = sync.deviceName();
      const left = await switchTarget(sync, null, undefined, { disconnect: true });
      storage.delete("keySaved");
      start();
      if (left === false) draft.notice = { code: "still-listed", device };
    },
    connectNewPlace() { start({ place: sync.placeProblem?.place, role: SIMPLE ? null : "other" }); },
    connectAgain() { start({ role: "other", place: place(), otherKey: sync.unread.length > 0 || Boolean(sync.keyProblem) }); },
    async keepOldPlace() { sync.keepOldPlace(); await run(); },
    async ignoreUnread() { sync.ignoreUnread(); await run(); },
    syncNow: run,
    async retry() {
      if (place() === "server") await serverPanel.look(sync);
      if (!sync.remote.problem) await run();
      sync.watchFolder?.();
    },
    async checkServer(form) {
      clearProblem();
      const { setup } = draft;
      draft.checked = setup.server = null;
      [draft.checked, setup.server] = await serverPanel.check(sync, form);
    },
    async findServers() { draft.setup.found = await api.server.discover(); },
    async createInvite() {
      const token = draft.invite = {};
      const invite = await serverPanel.invite(sync).catch((error) => ({ problem: problemOf(sync, error) }));
      if (draft.invite === token) draft.invite = invite;
    },
    closeInvite() { draft.invite = null; },
    keySaved() { storage.set("keySaved", true); },
    async setSetting(change) {
      if (change.name != null) await savePairing(storage, { deviceName: change.name });
      if (change.notices != null) storage.set("mergeNotices", change.notices);
      if (change.auto != null) storage.set("auto", change.auto);
      if (change.minutes != null) storage.set("intervalMinutes", change.minutes);
      if (change.minutes != null || change.auto != null) sync.onScheduleChanged?.();
    },
    openItem: (id) => ui.openObject(id),
    openPlugins: (id) => ui.openPluginSettings(id || PLUGIN_ID),
    ...(typeof ui.openSyncConflicts === "function" ? { reviewConflicts: () => ui.openSyncConflicts() } : {}),
  };
  const guarded = Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, async (arg) => {
    try { await action(arg); }
    catch (error) {
      if (error?.recoveryKey) draft.recoveryKey = error.recoveryKey;
      const { setup } = draft;
      const found = problemOf(sync, error, setup ? { path: draft.folder?.path, remote: draft.remote } : { path: sync.target?.path });
      if (setup) setup.problem = found;
      else draft.notice = found;
    } finally { paint(); }
  }]));

  if (!draft.setup && !paired()) start();
  // Someone who already syncs is reminded of the key without showing it at once.
  if (!draft.setup && !storage.get("keySaved")) memory.keyLater ??= true;
  page = syncPage.mount(container, { t, locale: () => i18n?.locale ?? "en", state: state(), memory, modal: (options) => ui.modal(options), actions: guarded });
  const off = sync.onStatus(paint);
  void count().catch(() => {});
  return { dispose() { disposed = true; off(); page.dispose(); } };
}

/** The page while nothing may sync: a restored or copied workspace, or a saved connection that can't be read. */
export function pausedPanel(plugin, context, container, recovery, key) {
  let panel, active = true;
  const code = !recovery ? "unreadable" : recovery.copied ? "copied" : "restored";
  const state = (more) => ({ edition: SIMPLE ? "simple" : "full", blocked: true, key: SIMPLE ? null : { value: recovery?.key ?? key }, problem: { code, ...more } });
  // The page has just said what this does and the user chose it: don't ask twice.
  const agreed = { ...context, ui: { ...context.ui, confirm: async () => true } };
  const resume = (mode) => async () => {
    let storage;
    try { storage = mode === "new" ? await reconnect(agreed, recovery) : await recoverPairing(agreed, mode === "reset"); }
    catch { if (active) panel.update(state({ tried: Date.now() })); return; }
    if (!storage || !active) return;
    panel.dispose();
    if (storage.workspaceChanged) { panel = pausedPanel(plugin, context, container, storage); return; }
    plugin.startSync({ ...context, storage }, plugin._disposables[0]);
    panel = mountPanel(plugin._sync, container);
  };
  panel = syncPage.mount(container, {
    t, locale: () => context.i18n?.locale ?? "en", modal: (options) => context.ui.modal(options), state: state(),
    actions: { retry: resume("retry"), startOver: resume("reset"), connectAsNew: resume("new") },
  });
  return { dispose() { active = false; panel.dispose(); } };
}

// ------------------------------------------------- what a run left behind, for the page
const typePlugins = new Map([
  ["table", ["Notible Tables", "notible.tables"]], ["habit", ["Notible Habits", "notible.habits"]],
  ["notible.schemas.schema", ["Notible Schemas", "notible.schemas"]], ["notible.schemas.attachment", ["Notible Schemas", "notible.schemas"]],
  ["notible.library.library", ["Notible Library", "notible.library"]], ["notible.library.item", ["Notible Library", "notible.library"]],
  ["notification", ["Notible Notifications", "notible.notifications"]], ["reminder", ["Notible Notifications", "notible.notifications"]],
]);

/**
 * The rows of a snapshot that validateSnapshot refused, with the reason a user can do something about.
 * `here`: this device's rows and relations. Refused deletions and links count only when they would change something here.
 */
export function notTaken(snapshot, refused, types, device, here = {}) {
  const items = [];
  const ahead = (ms) => Number.isInteger(ms) && ms > Date.now() + CLOCK_SKEW;
  // `until`: when this device takes it anyway, if both clocks are right by now.
  const late = (name, ...stamps) => items.push({ name, reason: "clock", device, until: Math.max(...stamps.filter(ahead)) - CLOCK_SKEW });
  for (const row of refused && Array.isArray(snapshot.objects) ? snapshot.objects : []) {
    if (!row || !isString(row.type)) continue;
    const name = isString(row.title) ? row.title : "";
    if (types.size && !types.has(row.type)) {
      const [plugin, pluginId] = typePlugins.get(row.type) ?? [row.type.slice(0, 100)];
      items.push({ name, reason: "plugin", plugin, pluginId });
    } else if ([row.created_at, row.updated_at, row.archived_at, row.trashed_at].some(ahead)) late(name, row.created_at, row.updated_at, row.archived_at, row.trashed_at);
  }
  if (refused > items.length) items.push({ name: device, reason: "rejected" });
  const list = (value) => (Array.isArray(value) ? value : []);
  const own = new Map(list(here.objects).map((row) => [row.id, row.title]));
  for (const gone of list(snapshot.tombstones)) if (own.has(gone?.object_id) && ahead(gone.deleted_at)) late(own.get(gone.object_id), gone.deleted_at);
  const edge = (link) => [link.from_id, link.to_id, link.kind].join("\n");
  const links = new Set(list(here.relations).map(edge));
  const stamps = [
    ...list(snapshot.relations).filter((link) => link && own.has(link.from_id) && own.has(link.to_id) && !links.has(edge(link))).map((link) => link.created_at),
    ...list(snapshot.relationTombstones).filter((link) => link && links.has(edge(link))).map((link) => link.deleted_at),
  ].filter(ahead);
  if (stamps.length) late("", ...stamps);
  return items;
}
/** For the status line; the page has more words for it. */
const clockText = (items) => {
  const late = items.find((item) => item.reason === "clock");
  return !late ? null : late.device ? t("This computer's clock, or the one on “{device}”, looks wrong. Compare the date and time on both.", { device: late.device }) : t("The clock on one of your computers looks wrong. Compare the date and time on all of them.");
};
/** Why one image waits. `reason` is Core's or the plugin's own sentence. */
const imageReason = (name, reason) => (name.endsWith(".svg") ? "image-type" : /Reading pasted images is switched off/.test(reason) ? "image-access"
  : reason === t("The image file is missing.") ? "image-missing" : "image-refused");
