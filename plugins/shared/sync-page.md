# sync-page.js: state in, actions out

The Sync settings page for Notible Sync and Sync Simple (NO-479, variant C of
NO-464). It draws what the state says and calls an action when the user decides
something. It stores nothing and knows nothing about keys, servers or files.

- `sync-page.js`: the source. `sync-page.pl.json`: its Polish.
- `sync-page.states.mjs`: a made-up state for every screen; the best examples.
- `node plugins/shared/sync-page.check.mjs`: the check.
- `node scripts/sync-page-inline.mjs`: copies the source between
  `// <sync-page>` and `// </sync-page>` in both `main.js` files and brings
  `locales/pl.json` in step. Put the markers in first.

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
| `syncing`, `lastSync`, `pending` | running now; last success; number of changes waiting to be sent |
| `transfer` | the first transfer: `{ sent, total, waitUntil }`, images. `null` when done |
| `devices` | the others: `[{ id, name, kind, lastSeen }]` |
| `waiting` | what didn't sync though the rest did: `[{ id, name, reason, plugin, pluginId, device }]`. `id` makes the name a link (`openItem`) |
| `settings` | `{ auto, minutes, notices }` |
| `canChangePlace` | `false` hides "Change place…" |
| `invite` | for "Add a device" on a server: `{ link, code, qr: { size, cells }, expiresAt, hasKey }` or `{ problem: { code: "server-no-invite" } }` or any other problem with `detail`. `cells`: a string or array of 0/1, row by row |

`setup`: `{ start, server, found, google: { signedIn, account }, folder: { path }, problem, busy, canCancel, movingFrom }`

- `start`: where a new setup begins, for example `{ role: "other", place: "server" }` after "Connect again". Without it the page asks.
- `server`: the answer to `checkServer`: `{ name, version, origin, fingerprint, trusted, matchesLink }`. The page moves on by itself. Without `trusted` or `matchesLink` it asks the user to compare fingerprints first. Clear it when a new check starts.
- `found`: the answer to `findServers`: `[{ name, origin }]`, empty when none answered.
- `busy`: `true` or a short translated text while connecting. `canCancel` + `movingFrom` (the old place) while changing the place.

## Actions

| Action | When, and what it should do |
|---|---|
| `checkServer(form)` | Next on the server step. Look at the server, use up nothing; answer with `setup.server` or `setup.problem` |
| `connect(form)` | the user agreed. Ends with `connection`, or `setup.problem`. `form.replaceKey` is `true` only after "Use the server's key and merge" |
| `findServers()` | search the network, answer in `setup.found` |
| `signIn()`, `signOut()` | Google, in setup and when connected |
| `chooseFolder()` | the folder picker, in setup and for `folder-missing` |
| `dismissProblem()` | the user is correcting something: clear `problem` / `setup.problem` |
| `cancelSetup()` | leave the change of place, back to the old connection |
| `syncNow()` | also continues the first transfer |
| `retry()` | Try now, Try again, Check connection: look again and sync if it works |
| `connectAgain()` | after `removed` or `certificate`: a new setup, keeping the key |
| `connectAsNew()` | after `restored` or `copied`: a new device identity, keeping the key |
| `changePlace()` | confirmed: sync once more, then `setup` with `movingFrom` and `canCancel`, or the problem `move-unfinished` |
| `disconnect()` | confirmed. If the server doesn't confirm the removal, answer with the problem `still-listed` and its `device` |
| `startOver()` | confirmed, after `unreadable`: remove the saved connection |
| `createInvite()`, `closeInvite()` | "Add a device" on a server opened / closed. Drop the link on close |
| `keySaved()` | the user saved the key: `key.saved = true` from now on |
| `setSetting(change)` | one of `{ auto }`, `{ minutes }`, `{ notices }`, `{ name }` |
| `openItem(id)` | open that note |
| `reviewConflicts()` | open Core's list of conflict copies. Optional: without it there is no button |
| `openPlugins(pluginId)` | Settings → Plugins, that plugin if given |
| `openBackups()` | Settings → Backups and recovery. Optional: without it the page only names the place |

`form`: `{ place, role, link, address, code, key, access: { id, secret }, deviceName }`. What wasn't asked is `null`; `role` is `null` in Sync Simple. For a link, `address`, `code` and `key` are `null`: they are in the link. `key: null` with role `other` and no link means "use the key this device has".

## Problems

Where they belong: `setup.problem` while connecting, `problem` otherwise. Each code has its own text, says whether the notes are safe, and has its button. Any other code shows `detail` under "Something went wrong".

| Code | Values | Use it for |
|---|---|---|
| `offline` | `since`, `retryAt` | no answer: no network, time-out, 5xx, Google unreachable or its sign-in can't be renewed for lack of network (NO-468). The text follows the place |
| `certificate` | | the certificate isn't the remembered one: a Wi-Fi login page or a renewed one (NO-472). Never suggests Disconnect |
| `removed` | | the server says this device was removed |
| `restored` | | any restored backup (NO-459), and a server put back to an older state |
| `copied` | | a copied Notible folder or profile (NO-473) |
| `unreadable` | | the saved connection can't be read |
| `not-saved` | | the connection couldn't be saved |
| `unfinished` | `detail` | the first transfer stopped half-way |
| `note-open` | `title` | an open note holds up the first transfer |
| `google-signed-out` | | Google refuses the saved sign-in. Not for being offline |
| `folder-missing` | `path` | the folder isn't there |
| `full` | | no space: server, Drive or folder |
| `too-many` | `retryAt` | the server asks to slow down |
| `app-old`, `server-old` | `app`, `server` | versions that don't fit |
| `clock` | `device` | a wrong clock stops everything (NO-475); without `device` it is this computer |
| `still-listed` | `device` | after Disconnect the server still lists the device (NO-442) |
| `bad-code` | | used, expired or unknown code or link |
| `bad-link` | | the link can't be read |
| `wrong-key` | | the key doesn't open the data |
| `key-missing` | | the place has data, and no key was given |
| `other-key` | | this device has another key than the link |
| `not-empty` | | "the first device", but the place has data |
| `link-mismatch` | | the certificate isn't the one in the link |
| `no-server` | | something answered, but not a Notible server (also Cloudflare Access) |
| `server-not-ready` | | the server isn't set up |
| `image-access` | | the plugin may not read images |
| `move-unfinished` | | the old place isn't synced yet |
| `unknown` | `detail` | anything else |

`bad-code`, `bad-link`, `wrong-key`, `key-missing`, `link-mismatch` and `no-server` bring the user back to the fields. `pending` in the state is shown with a problem too.

Reasons for `waiting`: `conflict`, `open` (in the editor), `plugin` (not installed or off; give `plugin`, NO-469), `image-missing`, `image-type`, `image-refused` (NO-471), `image-access`, `clock` (give `device`), `space` (that plugin's data is full), `rejected`.

## For the wiring

- NO-432: `[data-slot="leading-version"]` in the last setup step marks where that choice goes. Hidden and empty.
- Add the check to `test:sync-plugin`, and let both self-checks compare `inlinedPage(main)` with `pageBlock()`, as they do for sync-merge.
- The app shows the "Sync" heading; the page has none of its own.
