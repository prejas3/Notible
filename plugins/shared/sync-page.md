# sync-page.js: state in, actions out

The Sync settings page for Notible Sync and Sync Simple (NO-479, variant C of
NO-464). It draws what the state says and calls an action when the user decides
something. It stores nothing and knows nothing about keys, servers or files.

- `sync-page.js`: the source. `sync-page.pl.json`: its Polish.
- `sync-page.states.mjs`: a made-up state for every screen; the best examples.
- `node plugins/shared/sync-page.check.mjs`: the check.
- `sync-panel.js`: the wiring (NO-460), the same in both plugins: the engine's
  state in, the page's state out, and what each action does.
- `node scripts/sync-page-inline.mjs`: copies both between their markers in both
  `main.js` files and brings `locales/pl.json` in step.

```js
const page = syncPage.mount(container, {
  t: context.i18n.t, locale: () => context.i18n.locale(),   // whatever the plugin already uses
  state, actions,
  modal: (options) => context.ui.modal(options),
  memory,          // {} kept in a variable of the plugin, never stored: may hold a typed key
});
page.update(nextState);   // a whole new state, as often as you like
page.dispose();           // in the mount's own dispose
```

`update()` changes only what differs, so typing, focus and open parts survive.
Results always come through the state. The promise an action returns only means
"finished": until then its button is busy and can't be pressed twice. If it
rejects, the page shows `unknown` with the error's message, so **describe a
known failure in the state and resolve, and never put a key in an error**.

## State

All times are milliseconds (`Date.now()`). Leave out what you don't know.

| Field | Meaning |
|---|---|
| `edition` | `"full"` or `"simple"`. Simple never shows a key or a server |
| `places` | `["server", "drive", "folder"]`, in this order. Simple: without `server` |
| `device` | `{ name, kind }`, kind `"laptop"` or `"computer"` |
| `local` | `{ notes, tasks, images, other }` on this device; `null` while counting |
| `lastBackup` | time of the last backup, if known |
| `key` | `{ value, saved }`. `saved: false` shows the "Save your encryption key now" card until `keySaved`; a dialog that removes the key then shows it first. Give `value` also for `restored`, `copied`, `unreadable` and `not-saved` whenever it can be read |
| `connection` | `null` until connected, else `{ place, role: "first" or "other", name, version, address, fingerprint }` for a server (no `fingerprint` = trusted authority), `{ place, account }` for Drive, `{ place, path }` for a folder |
| `setup` | while not connected, see below |
| `blocked` | `true` when nothing may sync until the user decides (`restored`, `copied`, `unreadable`, `not-saved`). Hides everything but the problem. `connection` may be given if known |
| `problem` | `null` or `{ code, … }`, see below |
| `syncing`, `lastSync`, `pending` | running now; last success; number of changes waiting to be sent, or `true` when nobody counted them |
| `lastResult` | what the last sync did, in the plugin's words; shown in the place's details |
| `transfer` | the first transfer: `{ sent, total, waitUntil }`, images. `null` when done |
| `devices` | the others: `[{ id, name, kind, lastSeen, movedTo }]`. `movedTo` (a place) says under the name that it now syncs somewhere else |
| `waiting` | what didn't sync though the rest did: `[{ id, name, reason, plugin, pluginId, device }]`. `id` makes the name a link (`openItem`). The reason `changing`: another device changed its file while this one was reading, so a deletion waits for the next sync |
| `settings` | `{ auto, minutes, notices }` |
| `canChangePlace` | `false` hides "Change place…" |
| `invite` | for "Add a device" on a server: `{ link, code, qr: { size, cells }, expiresAt, hasKey }` or `{ problem: { code: "server-no-invite" } }` or any other problem with `detail`. `cells`: a string or array of 0/1, row by row |

`setup`: `{ start, server, found, google: { signedIn, account }, folder: { path }, problem, busy, canCancel, movingFrom }`

- `start`: where a new setup begins, for example `{ role: "other", place: "server" }` after "Connect again". `otherKey: true` in it asks for a key although this device has one. Without it the page asks.
- `server`: the answer to `checkServer`: `{ name, version, origin, fingerprint, trusted, matchesLink }`. The page moves on by itself. Without `trusted` or `matchesLink` it asks the user to compare fingerprints first. Clear it when a new check starts.
- `found`: the answer to `findServers`: `[{ name, origin }]`, empty when none answered.
- `busy`: `true` or a short translated text while connecting. `canCancel` + `movingFrom` (the old place) while changing the place.

## Actions

| Action | When, and what it should do |
|---|---|
| `checkServer(form)` | Next on the server step. Look at the server, use up nothing; answer with `setup.server` or `setup.problem` |
| `connect(form)` | the user agreed. Ends with `connection`, or `setup.problem`. `form.replaceKey` is `true` only after "Use the server's key and merge". With `movingFrom`: sync once more first; if that fails, `setup.problem` is `last-sync` and `form.anyway` goes on without it |
| `findServers()` | search the network, answer in `setup.found` |
| `signIn()`, `stopSignIn()` | Google. `stopSignIn`: the user no longer waits for the browser; let `signIn` finish |
| `signOut({ anyway })` | Google, in setup and when connected. Connected: one more sync first, like `disconnect`, with `action: "signOut"`. In setup `signOut` is "Use another account": clear `setup.google` and `setup.problem` |
| `chooseFolder()` | the folder picker, in setup and for `folder-missing`. A new folder clears `setup.problem` |
| `count()` | the last step opens: read `local` again, the notes may have changed since the page opened |
| `dismissProblem()` | the user is correcting something: clear `problem` / `setup.problem` |
| `cancelSetup()` | leave the change of place, back to the old connection |
| `syncNow()` | also continues the first transfer |
| `retry()` | Try now, Try again, Check again, Check connection: look again and sync if it works |
| `connectAgain()` | after `removed`, `expired` or `certificate`: a new setup, keeping the key. After `unread` with the reason `key`: `start: { role: "other", place, otherKey: true }` with the same folder or account and `canCancel` |
| `connectAsNew()` | after `restored` or `copied`: a new device identity, keeping the key |
| `connectNewPlace()` | after `moved`: `setup` with `start: { role: "other", place }` (Simple: `{ place }`) and `canCancel`, keeping the key. Without `movingFrom`: the old place needs no last sync, what is here merges with the new place |
| `keepOldPlace()` | after `moved`: clear the problem, go on in the old place and don't ask again about this move. Keep `movedTo` on that device |
| `changePlace({ anyway })` | confirmed: sync once more, then `setup` with `movingFrom` and `canCancel`, or the problem `last-sync` with `action: "move"`. `anyway: true`: go on without that sync. Delete nothing in the old place |
| `disconnect({ anyway })` | confirmed: sync once more, then remove the connection and the key, or answer with the problem `last-sync` with `action: "disconnect"`. `anyway: true`: go on without that sync. Delete none of the notes at the place, a server included (NO-486): the dialog says that they stay. If the server doesn't confirm the removal, answer with the problem `still-listed` and its `device` |
| `startOver()` | confirmed, after `unreadable`: remove the saved connection |
| `createInvite()`, `closeInvite()` | "Add a device" on a server opened / closed. Drop the link on close |
| `keySaved()` | the user saved the key: `key.saved = true` from now on |
| `setSetting(change)` | one of `{ auto }`, `{ minutes }`, `{ notices }`, `{ name }` |
| `openItem(id)` | open that note |
| `reviewConflicts()` | open Core's list of conflict copies. Optional: without it there is no button |
| `openPlugins(pluginId)` | Settings → Plugins, that plugin if given |
| `openBackups()` | Settings → Backups and recovery. Optional: without it the page only names the place |

`form`: `{ place, role, link, address, code, key, access: { id, secret }, deviceName }`. What wasn't asked is `null`; `role` is `null` in Sync Simple. For a link, `address`, `code` and `key` are `null`: they are in the link. `key: null` with role `other` and no link means "use the key this device has". After `empty`, "Go on as the first device" sends the same form with role `first` (in Simple too): start there with that key or the link's, don't create another and don't answer `empty` again.

## Problems

Where they belong: `setup.problem` while connecting, `problem` otherwise. Each code has its own text, says whether the notes are safe, and has its button. Any other code shows `detail` under "Something went wrong".

| Code | Values | Use it for |
|---|---|---|
| `offline` | `since`, `retryAt` | no answer, connected or while connecting: no network, time-out, 5xx, Google unreachable or its sign-in can't be renewed for lack of network (NO-468). The text follows the place; for a server it also names Tailscale and a VPN |
| `certificate` | | the certificate isn't the remembered one: a Wi-Fi login page or a renewed one (NO-472). Never suggests Disconnect |
| `removed` | | the server says this device was removed: 401 with "This device was removed from the server" |
| `expired` | | any other 401 from the server: 180 days without a sync, or a server put back to a time before this device joined |
| `sign-in-missing` | | Windows' credential store has no entry for this pairing (NO-513). Try again comes first: it may only answer late. Nothing is cleared until the user connects again |
| `sign-in-locked` | `detail` | that store refuses for another reason. The entry isn't gone, so there is no Connect again |
| `sign-in-full` | | that store takes no more entries, connected or while connecting |
| `restored` | | any restored backup (NO-459), and a server put back to an older state. Core can't always tell a copied folder from it, so the text names both |
| `copied` | | a copied Notible folder or profile (NO-473) |
| `unreadable` | `tried` | the saved connection can't be read |
| `not-saved` | | the connection couldn't be saved |
| `unfinished` | `detail` | the first transfer stopped half-way |
| `note-open` | `title` | an open note holds up the first transfer |
| `google-signed-out` | `own` | Google refuses the saved sign-in, or with `own` the user signed out here. Not for being offline |
| `google-not-signed-in` | | the sign-in in the browser was closed, declined or too slow |
| `folder-missing` | `path` | the folder isn't there |
| `folder-busy` | | a temporary Windows sharing violation (32) |
| `folder-denied` | `access`: `read` or `none`, `path` | the folder is there, but only for reading, or it refuses this computer, see below |
| `unread` | `devices`: `[{ name, reason }]` | the rest synced, but not the changes of these devices, see below |
| `moved` | `place`, `device` | another device changed to a new place and this one still uses the old one, see below |
| `full` | | really no space: server, Drive or the disk with the folder |
| `folder-limit` | `limit`: `size`, `files` or `file` | Core's own limit for a shared folder, however large the disk: 1 GiB together, 20,000 files, 64 MiB for one file, see below |
| `too-large` | | on a server: this device's notes are over the 64 MiB that other devices read, so it sends nothing (NO-476) |
| `too-many` | `retryAt` | the server asks to slow down |
| `app-old`, `server-old` | `app`, `server` | versions that don't fit |
| `clock` | `device`, `until` | the first transfer stopped at changes dated more than a day ahead (NO-475). Nobody can tell whose clock is wrong, so the text names both. `until`: when they are taken anyway |
| `last-sync` | `action`: `disconnect`, `move` or `signOut`, `items`: `[{ id, name }]` | the sync before Disconnect or a change of place failed or took too long, see below |
| `still-listed` | `device` | after Disconnect the server still lists the device (NO-442) |
| `bad-code` | | used, expired or unknown code or link |
| `bad-link` | | the link can't be read |
| `wrong-key` | | the key doesn't open the data |
| `key-missing` | | the place has data, and no key was given. Simple: the key file isn't there yet |
| `key-file` | | Simple: the key file there opens nobody's notes; sync goes on with this device's key |
| `other-key` | | this device has another key than the link |
| `not-empty` | | "the first device", but the place has data |
| `empty` | `path` or `account` | the opposite of `not-empty`: another device should be there, but the place has no Notible data, see below |
| `link-mismatch` | | the certificate isn't the one in the link |
| `no-server` | | something answered, but not a Notible server (also Cloudflare Access). Opens the service token fields |
| `server-not-ready` | | the server isn't set up |
| `image-access` | | the plugin may not read images |
| `unknown` | `detail` | anything else |

`bad-code`, `bad-link`, `wrong-key`, `key-missing`, `link-mismatch`, `no-server`, `empty` and `folder-denied` bring the user back to the fields. `pending` in the state is shown with a problem too.

### The place moved

- A device that changes its place leaves a notice in the old one: the kind of the new place, its own id and the time. Nothing else: no address, path, account, link or key. In a Simple folder anyone can write such a notice, so it may only lead to a question, never to a connection.
- `place` is the new kind; the page says "another" when it is the same kind as `connection.place`. Anything unknown gives the general text.
- The latest notice of a device counts. When that device syncs in the old place again, its notice and `movedTo` are over.
- Sync may go on in the old place meanwhile: devices that didn't move still use it.

### Nothing at the place

- A shared folder: only another device's data counts, not the empty folder Core creates.
- Drive needs it as much: another Google account looks exactly like an empty one.
- A server with a link or a code and key: just connect. Merging with an empty server is what a first device does. The text exists in case the wiring needs it.
- Sync Simple offers "This is my first computer" on the last step already. Someone who presses Connect and merge instead gets the same choice from `empty`.

### The last sync failed

- It belongs in `problem`, with the connection still there and nothing changed. "Try again" calls the same action with `anyway: false`, Cancel calls `dismissProblem`.
- `items`: what was changed here and not sent. Leave it out if that isn't known; the text then says "since the last sync". If it is known that nothing waits, just go on.
- While that sync runs, set `syncing`.

### Changes that can't be read

`ignoreUnread()` hides the current unreadable versions only. Missing files keep retrying.

A run that couldn't read another device is never "Everything is synced" (NO-482): it ends with `unread` until a later run reads that device again. The others sync as usual.

| `reason` | Use it for |
|---|---|
| `key` | the file doesn't open with this key and this device has never read that one. A wrong key and damage look the same, so the text names both. Not in Sync Simple, which shows it as `damaged` |
| `damaged` | the file doesn't open, though this device has read that one before |
| `missing` | the place lists the file but can't give it: 404, or a 500 for that file alone |

`name` is inside the encrypted file: leave it out if this device has never read it. An old device's own file left behind after a change of key would stay `unread` for ever, so the wiring needs a way to drop it.

### A folder that refuses

By the operating system's error on Windows, not tried on a real NAS (NO-481):

| Error | Code |
|---|---|
| writing fails with 5 or 19 while listing works | `folder-denied`, `read` |
| opening or listing fails with 5, 86, 1219, 1326 or 1331 | `folder-denied`, `none` |
| 2, 3, 53, 64, 67, 1231 | `folder-missing` |

### From outside the home

The page names the ways in from `services/notible-server/docs/self-host`. A client certificate (mTLS) isn't among them: Notible can't present one.

### The folder's limits

| Core says (`src-tauri/src/sandbox.rs`) | Code |
|---|---|
| "the shared folder is full (1 GB)" | `folder-limit`, `size` |
| "the shared folder is full (20000 files)", "more than 20000 files in the shared folder" | `folder-limit`, `files` |
| "file too large for the shared folder (max 64 MB)", "… is larger than the shared folder allows (max 64 MB)" | `folder-limit`, `file` |
| the operating system's "no space" (112 or 39 on Windows, 28 elsewhere) | `full` |

One file over the limit is a device's notes and tables: an image is at most 20 MB. The way out is another place, so `last-sync` lets the user go on when the old folder is at its limit.

Reasons for `waiting`: `conflict`, `open` (in the editor), `plugin` (not installed or off; give `plugin`, NO-469), `image-missing`, `image-type`, `image-refused` (NO-471), `image-access`, `clock` (give `device` and `until`), `space` (that plugin's data is full), `rejected`, `refused` (a device's changes couldn't be saved here; give `detail`), `images` (the images couldn't be checked; give `detail`), `copy` (a conflict copy couldn't be verified).

## For the wiring

- NO-432: `[data-slot="leading-version"]` in the last setup step marks where that choice goes. Hidden and empty.
- The check runs in `test:sync-plugin` and compares the inlined copies in both plugins.
- The app shows the "Sync" heading; the page has none of its own.
