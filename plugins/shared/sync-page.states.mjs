// Made-up states for sync-page.js (NO-479): every screen the page can show.
// Used by sync-page.check.mjs and by the private preview. `memory` is what the
// user has typed or opened; `dialog` is the button that opens a dialog.
export const NOW = new Date(2026, 11, 22, 16, 20).getTime();
const min = 60_000;
export const KEY = "K7QMX-4TRDW-9HBNC-2ZVFA-8PLGJ-5SYEK-3WUDM-7XRCT-6BNHQ-4FVPZ-2A";
export const LINK = "notible://pair?v=1&server=https%3A%2F%2Fnotible.local%3A7443&code=K7QM4XRD&key=test";
const FP = "3F:A2:9C:41:7E:D0:55:B8:16:CA:92:0D:E4:73:8B:F1:60:2E:AD:37:C9:14:58:FB:86:0A:D3:4C:71:9E:25:BF";
const device = { name: "Laptop", kind: "laptop" };
const local = { notes: 124, tasks: 32, images: 18, other: 3 };
const server = { place: "server", role: "other", name: "Home server", version: "1.0.0", address: "https://notible.local:7443", fingerprint: FP };
const drive = { place: "drive", role: "other", account: "jan@example.com" };
const folder = { place: "folder", role: "other", path: "Z:\\Notible-sync" };
const devices = [{ id: "pc", name: "Desktop", kind: "computer", lastSeen: NOW - 3 * min }, { id: "old", name: "Old laptop", kind: "laptop", lastSeen: NOW - 19 * 1440 * min }];
const settings = { auto: true, minutes: 15, notices: true };
const base = { edition: "full", places: ["server", "drive", "folder"], device, local, lastBackup: NOW - 26 * 60 * min };
const setup = (more = {}, top = {}) => ({ ...base, ...top, setup: more });
const on = (more = {}, connection = server) => ({ ...base, connection, lastSync: NOW - 2 * min, devices, settings, key: { value: KEY, saved: true }, ...more });
const simpleBase = { ...base, edition: "simple", places: ["drive", "folder"] };
const simpleOn = (more = {}, connection = folder) => ({ ...on(more, connection), ...simpleBase, key: undefined });
const found = { name: "Home server", version: "1.0.0", origin: "https://notible.local:7443", fingerprint: FP };
const other = (place, more = {}) => ({ role: "other", place, step: "connect", ...more });
const first = (place, more = {}) => ({ role: "first", place, step: "connect", ...more });
const qr = { size: 25, cells: Array.from({ length: 625 }, (_, i) => { const x = i % 25, y = Math.floor(i / 25); const eye = (a, b) => { const dx = Math.abs(x - a), dy = Math.abs(y - b), m = Math.max(dx, dy); return m <= 3 ? Number(m !== 2) : null; }; return eye(3, 3) ?? eye(21, 3) ?? eye(3, 21) ?? ((x * 7 + y * 13 + x * y) % 3 === 0 ? 1 : 0); }).join("") };
const invite = { link: LINK, code: "K7QM-4XRD", qr, expiresAt: NOW + 9 * min + 58_000, hasKey: true };
const problem = (code, more = {}) => on({ problem: { code, ...more } });
const failed = (code, memory, more = {}, asked = {}) => [setup({ ...asked, problem: { code, ...more } }), memory];
const S = (group, id, state, memory = {}, dialog) => ({ group, id, state, memory, dialog });
const F = (id, [state, memory]) => S("setup-problem", id, state, memory);

export const STATES = [
  S("setup", "start", setup()),
  S("setup", "other-link", setup(), other("server")),
  S("setup", "other-link-filled", setup(), other("server", { link: LINK })),
  S("setup", "other-link-wrong", setup(), other("server", { link: "K7QM-4XRD", reveal: "link" })),
  S("setup", "other-code", setup(), other("server", { via: "code", address: "https://notible.local:7443", code: "K7QM-4XRD", key: KEY })),
  S("setup", "other-code-has-key", setup({}, { key: { value: KEY, saved: true } }), other("server", { via: "code" })),
  S("setup", "other-drive", setup(), other("drive")),
  S("setup", "other-drive-signed-in", setup({ google: { signedIn: true, account: "jan@example.com" } }), other("drive")),
  S("setup", "other-folder", setup(), other("folder")),
  S("setup", "other-folder-chosen", setup({ folder: { path: folder.path } }), other("folder", { key: KEY })),
  S("setup", "other-notes", setup({ server: { ...found, matchesLink: true } }), other("server", { step: "notes", link: LINK })),
  S("setup", "first-place", setup(), first(null, { step: "place" })),
  S("setup", "first-server", setup({ found: [found] }), first("server")),
  S("setup", "first-server-none-found", setup({ found: [] }), first("server", { outsideOpen: true, accessOpen: true })),
  S("setup", "first-server-outside", setup(), first("server", { outsideOpen: true })),
  S("setup", "other-code-outside", setup(), other("server", { via: "code", outsideOpen: true })),
  S("setup", "check-server", setup({ server: found }), first("server", { step: "check" })),
  S("setup", "first-notes", setup({ server: { ...found, trusted: true, fingerprint: null } }), first("server", { step: "notes" })),
  S("setup", "first-drive", setup(), first("drive")),
  S("setup", "first-folder", setup(), first("folder")),
  S("setup", "connecting", setup({ busy: true, server: { ...found, trusted: true } }), other("server", { step: "notes", link: LINK })),
  S("setup", "moving", setup({ movingFrom: "drive", canCancel: true, server: { ...found, trusted: true } }, { key: { value: KEY, saved: true } }), first("server", { step: "notes" })),
  S("setup", "counting", setup({ server: { ...found, trusted: true } }, { local: null }), other("server", { step: "notes", link: LINK })),

  F("bad-code", failed("bad-code", other("server", { via: "code", address: "https://notible.local:7443", key: KEY }))),
  F("bad-link", failed("bad-link", other("server", { link: LINK }))),
  F("wrong-key", failed("wrong-key", other("server", { via: "code", address: "https://notible.local:7443", key: KEY }))),
  F("wrong-key-drive", failed("wrong-key", other("drive", { key: KEY }))),
  F("key-missing", failed("key-missing", other("folder"))),
  F("other-key", [setup({ problem: { code: "other-key" }, server: { ...found, matchesLink: true } }, { key: { value: KEY, saved: true } }), other("server", { step: "notes", link: LINK })]),
  F("not-empty", failed("not-empty", first("drive", { step: "notes" }))),
  F("empty-folder", failed("empty", other("folder", { key: KEY }), { path: folder.path }, { folder: { path: folder.path } })),
  F("empty-drive", failed("empty", other("drive", { key: KEY }), {}, { google: { signedIn: true, account: drive.account } })),
  F("empty-server", failed("empty", other("server", { via: "code", address: found.origin, code: "K7QM-4XRD", key: KEY }))),
  F("link-mismatch", failed("link-mismatch", other("server", { link: LINK }))),
  F("no-server", failed("no-server", other("server", { link: LINK, accessOpen: true }))),
  F("no-server-code", failed("no-server", other("server", { via: "code", address: "https://notes.example.com", code: "K7QM-4XRD", key: KEY }))),
  F("server-not-ready", failed("server-not-ready", first("server"))),
  F("image-access", failed("image-access", other("server", { step: "notes", link: LINK }))),
  F("setup-offline", failed("offline", other("server", { link: LINK }))),
  F("setup-offline-first", failed("offline", first("server", { address: "https://notible.local:7443" }))),
  F("setup-offline-drive", failed("offline", other("drive"))),
  F("setup-folder-read-only", failed("folder-denied", other("folder", { key: KEY }), { access: "read", path: folder.path }, { folder: { path: folder.path } })),
  F("setup-folder-refused", failed("folder-denied", first("folder"), { access: "none", path: "\\\\nas\\home" }, { folder: { path: "\\\\nas\\home" } })),
  F("setup-certificate", failed("certificate", other("server", { link: LINK }))),
  F("setup-too-many", failed("too-many", other("server", { via: "code" }), { retryAt: NOW + 5 * min })),
  F("setup-app-old", failed("app-old", other("server", { link: LINK }), { app: "1.3.0", server: "2.0.0" })),
  F("setup-unknown", failed("unknown", other("server", { link: LINK }), { detail: "HTTP 500" })),

  S("working", "synced", on()),
  S("working", "never-synced", on({ lastSync: null, devices: [] })),
  S("working", "syncing", on({ syncing: true })),
  S("working", "pending", on({ pending: 5 })),
  S("working", "auto-off", on({ settings: { ...settings, auto: false } })),
  S("working", "place-details", on(), { tab: "place" }),
  S("working", "drive", on({}, drive), { tab: "place" }),
  S("working", "folder", on({}, folder)),
  S("working", "key-open", on(), { open: "key", showKey: "row" }),
  S("working", "save-key", on({ key: { value: KEY, saved: false }, connection: { ...server, role: "first" }, devices: [] })),
  S("working", "save-key-later", on({ key: { value: KEY, saved: false } }), { keyLater: true }),
  S("working", "first-sending", on({ connection: { ...server, role: "first" }, lastSync: null, devices: [], transfer: { sent: 11, total: 18 } })),
  S("working", "first-merging-wait", on({ lastSync: null, transfer: { sent: 4, total: 18, waitUntil: NOW + 40_000 } })),

  S("waiting", "conflict", on({ waiting: [{ id: "n1", name: "Renovation plan", reason: "conflict" }] })),
  S("waiting", "plugin-missing", on({ waiting: [{ name: "Budget 2026", reason: "plugin", plugin: "Tables", pluginId: "notible.tables" }, { name: "Trips", reason: "plugin", plugin: "Tables", pluginId: "notible.tables" }] })),
  S("waiting", "images", on({ waiting: [{ id: "n1", name: "Kitchen photos", reason: "image-missing" }, { id: "n2", name: "Scans", reason: "image-type" }, { id: "n3", name: "Garden", reason: "image-refused" }] })),
  S("waiting", "everything", on({ waiting: [{ id: "n1", name: "Renovation plan", reason: "conflict" }, { id: "n4", name: "Shopping", reason: "open" }, { name: "Budget 2026", reason: "plugin", plugin: "Tables" }, { id: "n5", name: "Ideas", reason: "image-access" }, { name: "Friday meeting", reason: "clock", device: "Desktop" }, { name: "Habits", reason: "space" }, { name: "Drawing", reason: "rejected" }] })),
  S("waiting", "many", on({ waiting: Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, name: `Holiday photos, part ${i + 1}`, reason: "image-refused" })) })),

  S("problem", "offline", on({ pending: 5, problem: { code: "offline", since: NOW - 138 * min, retryAt: NOW + 40_000 }, lastSync: NOW - 140 * min })),
  S("problem", "offline-drive", on({ problem: { code: "offline" } }, drive)),
  S("problem", "certificate", problem("certificate")),
  S("problem", "removed", problem("removed")),
  S("problem", "expired", problem("expired")),
  S("problem", "restored", on({ blocked: true, problem: { code: "restored" } })),
  S("problem", "restored-unknown-place", { ...base, blocked: true, problem: { code: "restored" }, key: { value: KEY, saved: true } }),
  S("problem", "copied", on({ blocked: true, problem: { code: "copied" } })),
  S("problem", "unreadable", { ...base, blocked: true, problem: { code: "unreadable" } }),
  S("problem", "not-saved", { ...base, blocked: true, problem: { code: "not-saved" }, key: { value: KEY, saved: false } }),
  S("problem", "unfinished", on({ lastSync: null, problem: { code: "unfinished" } })),
  S("problem", "note-open", on({ lastSync: null, problem: { code: "note-open", title: "Renovation plan" } })),
  S("problem", "google-signed-out", on({ problem: { code: "google-signed-out" } }, drive)),
  S("problem", "google-signed-out-own", on({ problem: { code: "google-signed-out", own: true } }, drive), { tab: "place" }),
  S("problem", "google-not-signed-in", on({ problem: { code: "google-not-signed-in" } }, drive)),
  S("setup", "setup-not-signed-in", { ...setup({ google: { signedIn: false }, problem: { code: "google-not-signed-in" } }) }, { role: "first", place: "drive", step: "connect" }),
  S("problem", "folder-missing", on({ problem: { code: "folder-missing", path: folder.path } }, folder)),
  S("problem", "folder-busy", on({ problem: { code: "folder-busy" } }, folder)),
  S("problem", "last-sync-waiting", on({ problem: { code: "last-sync", action: "move", sent: true, items: [{ name: "Budget" }] } }, folder)),
  S("problem", "offline-folder", on({ problem: { code: "offline" } }, folder)),
  S("problem", "folder-read-only", on({ pending: 5, problem: { code: "folder-denied", access: "read", path: folder.path } }, folder)),
  S("problem", "folder-refused", on({ problem: { code: "folder-denied", access: "none", path: "\\\\nas\\home\\Notible" } }, { ...folder, path: "\\\\nas\\home\\Notible" })),
  S("problem", "unread-key", on({ problem: { code: "unread", devices: [{ name: "Desktop", reason: "key" }] } }, folder)),
  S("problem", "unread-key-unnamed", on({ devices: [], problem: { code: "unread", devices: [{ reason: "key" }] } }, drive)),
  S("problem", "unread-damaged", on({ problem: { code: "unread", devices: [{ name: "Desktop", reason: "damaged" }] } }, folder)),
  S("problem", "unread-missing", problem("unread", { devices: [{ name: "Desktop", reason: "missing" }] })),
  S("problem", "unread-several", on({ problem: { code: "unread", devices: [{ name: "Desktop", reason: "missing" }, { name: "Old laptop", reason: "missing" }, { reason: "key" }] } }, folder)),
  S("problem", "moved-server", on({ pending: 5, problem: { code: "moved", place: "server", device: "Desktop" }, devices: [{ ...devices[0], movedTo: "server" }, devices[1]] }, folder)),
  S("problem", "moved-folder", on({ problem: { code: "moved", place: "folder", device: "Desktop" } }, folder)),
  S("problem", "moved-drive-unnamed", problem("moved", { place: "drive" })),
  S("problem", "kept-old-place", on({ devices: [{ ...devices[0], movedTo: "server" }, devices[1]] }, folder)),
  S("problem", "folder-limit", on({ problem: { code: "folder-limit", limit: "size" } }, folder)),
  S("problem", "folder-limit-files", on({ problem: { code: "folder-limit", limit: "files" } }, folder)),
  S("problem", "folder-limit-notes", on({ problem: { code: "folder-limit", limit: "file" } }, folder)),
  S("problem", "full", problem("full")),
  S("problem", "full-folder", on({ problem: { code: "full" } }, folder)),
  S("problem", "full-drive", on({ problem: { code: "full" } }, drive)),
  S("problem", "too-many", problem("too-many", { retryAt: NOW + 5 * min })),
  S("problem", "app-old", problem("app-old", { app: "1.3.0", server: "2.0.0" })),
  S("problem", "server-old", problem("server-old", { app: "1.3.0", server: "0.9.0" })),
  S("problem", "unreadable-again", { ...base, blocked: true, problem: { code: "unreadable", tried: NOW } }),
  S("problem", "offline-manual", on({ pending: true, settings: { auto: false, minutes: 15, notices: true }, problem: { code: "offline" } }, drive)),
  S("problem", "last-sync-sign-out", on({ problem: { code: "last-sync", action: "signOut", items: [{ id: "n1", name: "Renovation plan" }] } }, drive)),
  S("setup", "moving-last-sync", { ...setup({ canCancel: true, movingFrom: "server", folder: { path: folder.path }, problem: { code: "last-sync", action: "move", items: [{ id: "n1", name: "Renovation plan" }] } }), key: { value: KEY, saved: true } }, { role: "other", place: "folder", step: "notes" }),
  S("waiting", "not-saved-here", on({ waiting: [{ name: "Desktop", reason: "refused", detail: "database is locked" }, { reason: "images", detail: "disk I/O error" }, { name: "Laptop", reason: "copy" }] })),
  S("working", "details", on({ lastResult: "3 changes in, nothing new to send" }), { tab: "place" }),
  S("problem", "clock", problem("clock", { device: "Desktop" })),
  S("problem", "unknown", problem("unknown", { detail: "HTTP 500" })),
  S("problem", "last-sync-disconnect", on({ lastSync: NOW - 140 * min, problem: { code: "last-sync", action: "disconnect", items: [{ id: "n1", name: "Renovation plan" }, { id: "n4", name: "Shopping" }] } })),
  S("problem", "last-sync-disconnect-unknown", on({ pending: 5, key: { value: KEY, saved: false }, problem: { code: "last-sync", action: "disconnect" } }), { keyLater: true }),
  S("problem", "last-sync-move", on({ problem: { code: "last-sync", action: "move", items: Array.from({ length: 7 }, (_, i) => ({ id: `m${i}`, name: `Holiday photos, part ${i + 1}` })) } }, folder)),
  S("problem", "last-sync-move-unknown", on({ problem: { code: "last-sync", action: "move" } }, drive)),
  S("problem", "still-listed", { ...setup(), problem: { code: "still-listed", device: "Laptop" } }),

  S("dialog", "add-link", on({ invite }), { showLink: false }, "openAdd"),
  S("dialog", "add-link-shown", on({ invite }), { showLink: true }, "openAdd"),
  S("dialog", "add-making", on(), {}, "openAdd"),
  S("dialog", "add-expired", on({ invite: { ...invite, expiresAt: NOW - 1 } }), {}, "openAdd"),
  S("dialog", "add-no-key", on({ invite: { ...invite, hasKey: false } }), {}, "openAdd"),
  S("dialog", "add-old-server", on({ invite: { problem: { code: "server-no-invite" } } }), {}, "openAdd"),
  S("dialog", "add-failed", on({ invite: { problem: { code: "unknown" } } }), {}, "openAdd"),
  S("dialog", "add-drive", on({}, drive), {}, "openAdd"),
  S("dialog", "disconnect", on(), {}, "openDisconnect"),
  S("dialog", "disconnect-folder", on({}, folder), {}, "openDisconnect"),
  S("dialog", "disconnect-drive", on({}, drive), {}, "openDisconnect"),
  S("dialog", "disconnect-key-unsaved", on({ key: { value: KEY, saved: false } }), { keyLater: true }, "openDisconnect"),
  S("dialog", "start-over", { ...base, blocked: true, problem: { code: "unreadable" } }, {}, "openReset"),
  S("dialog", "start-over-key", { ...base, blocked: true, problem: { code: "unreadable" }, key: { value: KEY } }, {}, "openReset"),
  S("dialog", "move", on(), { tab: "place" }, "openMove"),

  S("simple", "simple-start", { ...simpleBase, setup: {} }),
  S("simple", "simple-drive", { ...simpleBase, setup: {} }, { place: "drive", step: "connect" }),
  S("simple", "simple-folder", { ...simpleBase, setup: { folder: { path: folder.path } } }, { place: "folder", step: "connect" }),
  S("simple", "simple-notes-drive", { ...simpleBase, setup: { google: { signedIn: true } } }, { place: "drive", step: "notes" }),
  S("simple", "simple-notes-folder", { ...simpleBase, setup: { folder: { path: folder.path } } }, { place: "folder", step: "notes" }),
  S("simple", "simple-synced", simpleOn()),
  S("simple", "simple-synced-drive", simpleOn({}, drive), { tab: "place" }),
  S("simple", "simple-folder-missing", simpleOn({ problem: { code: "folder-missing", path: folder.path } })),
  S("simple", "simple-empty-folder", { ...simpleBase, setup: { folder: { path: folder.path }, problem: { code: "empty", path: folder.path } } }, { place: "folder", step: "notes" }),
  S("simple", "simple-empty-drive", { ...simpleBase, setup: { google: { signedIn: true, account: drive.account }, problem: { code: "empty" } } }, { place: "drive", step: "notes" }),
  S("simple", "simple-key-missing", { ...simpleBase, setup: { folder: { path: folder.path }, problem: { code: "key-missing" } } }, { place: "folder", step: "notes" }),
  S("simple", "simple-key-late", simpleOn({ lastSync: null, problem: { code: "key-missing" } })),
  S("simple", "simple-key-file", simpleOn({ problem: { code: "key-file" } })),
  S("simple", "simple-moved", simpleOn({ problem: { code: "moved", place: "drive", device: "Desktop" } })),
  S("simple", "simple-folder-limit", simpleOn({ problem: { code: "folder-limit", limit: "size" } })),
  S("simple", "simple-restored", simpleOn({ blocked: true, problem: { code: "restored" } })),
  S("simple", "simple-folder-read-only", simpleOn({ problem: { code: "folder-denied", access: "read", path: folder.path } })),
  S("simple", "simple-folder-refused", simpleOn({ problem: { code: "folder-denied", access: "none", path: folder.path } })),
  S("simple", "simple-unread", simpleOn({ problem: { code: "unread", devices: [{ name: "Desktop", reason: "key" }] } })),
  S("simple", "simple-last-sync", simpleOn({ problem: { code: "last-sync", action: "disconnect", items: [{ id: "n1", name: "Renovation plan" }] } })),
  S("simple", "simple-move", simpleOn(), { tab: "place" }, "openMove"),
  S("simple", "simple-disconnect-drive", simpleOn({}, drive), {}, "openDisconnect"),
  S("simple", "simple-disconnect", simpleOn(), {}, "openDisconnect"),
];
