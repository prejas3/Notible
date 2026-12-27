# Notible Sync Simple

## Choose a place

Your devices meet in one place: Google Drive or a shared folder. Open
**Settings → Sync** and choose it. Each device uses one place at a time.

**Shared folder** (Windows): select the same parent folder on each computer. It
can be a NAS share, a USB disk or a folder replicated by Syncthing or
Nextcloud. Notible creates a **Notible Sync Simple** subfolder. **Anyone with access to the
folder can read and change your notes.** Simple stores its encryption key beside
the encrypted files. Let the first sync finish before you connect another
computer.

The database stays local. If the folder goes offline, bring it back and choose
**Try now**. Network notifications and exclusive creation depend on the
filesystem. Sync also polls and ignores provider conflict copies. A folder
holds up to 64 MB per file, 20,000 files and 1 GB in all.

**Change place…** (under **Details**) moves this device: it syncs once more in the
old place, says what wouldn't come along, and only then switches. The old files stay
where they are. Your other devices are told that this one moved.

## Google Drive

**Convenience instead of privacy.** This plugin syncs your workspace without
connecting devices to each other: the encryption key sits on your Drive next to the snapshots,
so **anyone who signs in to that Google account can read and overwrite the
workspace**. You install it, sign in on the second machine and it works;
there is nothing to copy.

If you want the key never to leave your devices, use **Notible Sync**
(`plugins/notible-sync`), the same plugin with a key of your own.

> **The price, stated plainly.** This mode **does not protect your notes from
> anyone with access to that Google account.** Such a person, Google
> included, can read your notes, add to them, undo your changes and
> **permanently delete notes on every device**, with no way to recover them
> from the other machine. This also applies to snapshots already on Drive.
> Uninstalling does not undo it: a key once placed on Drive stays in the
> trash, in the version history and on every device that downloaded it.
> Notible has no server and sees nothing; that is no comfort: trust has been
> moved to Google, not removed.

The Drive folders are separate (`Notible Sync Simple` and `Notible Sync`), so
the two plugins can never hand each other snapshots.

Requires Notible **1.1.0** or later (Plugin API 1.26).

## How it works

Each device writes **one file**, `device-<id>.json`, in a visible
`Notible Sync Simple` folder on Drive, and reads the other devices' files.
Nobody writes to someone else's file, so there are no write conflicts, locks
or CRDTs.

In a folder or on Drive the name also carries a mark of the installation,
`device-<id>-<mark>.json`, so two copies of one Notible folder never write the
same file. The old `device-<id>.json` stays after an update, as does the file
of a copy that was connected as a new device: another copy may still write it.
Other devices read past what is older in it. Once every device is updated and
has synced, you can delete it by hand.

### Copied Notible folders

If you copied the Notible data folder to another computer and use both:

- Update **Notible and this plugin on both computers**. A copy that still runs
  an older version is not recognised, and its changes may not reach the other
  copy.
- Once both are updated, one of them pauses at its next sync and offers
  **Connect as a new device**. Nothing is overwritten. Until you connect it, the
  newest changes made there may stay only on that computer.
- A **full clone** of a computer (the whole disk, or Notible's data together
  with its local app data at the same path) can't be told apart. Connect the
  clone as a new device **before it syncs**: with Sync's automatic runs off or
  the computer offline, create a backup on the clone in **Settings → Backups
  and recovery** and restore that backup there. Sync then pauses and offers **Connect as a new device**.

### Key and changes

The encryption key sits in the same folder as `workspace-key.txt`. It is
created on the first sync, and every later device simply downloads it. When
two machines start at the same moment, Drive accepts **two** key files (it
allows duplicate names); the one with the lowest `id` wins, seen the same way
by every device, so no snapshot is left under a key nobody reads any more.

The plugin reads and writes through `context.data.sync`, the change log
Notible keeps for every save. Deletions therefore travel as real tombstones,
not as a guess that "the object is missing, so it was deleted".

## First run

1. On the first device: **Settings → Sync**, choose **Google Drive**, sign in and
   connect.
2. On the second device: the same, with the same account. There is nothing to
   copy.
3. **Sync now** on both sides.

The order of the first clicks does not matter. Nothing is merged and nothing
disappears: if you have an "Acme" project on both machines, you end up with
**two** projects, because they are two different objects. Joining them is a
separate, manual decision.

## Images

Pasted screenshots travel **as separate files on Drive, once per image**. The
name is a UUID, so a file that is already there is the right one. They are
not in the snapshot: the snapshot is sent every cycle, and a 20 MB screenshot
inside it would be a transfer bill, not sync. They sit in a `media/`
subfolder, apart from the snapshots.

**You have to turn this on first:** Settings → Plugins → Access → "Let plugins
read pasted images". It is off by default, and turning it on opens a native
dialog. The reason is unpleasant and you should know it: Notible cannot tell
plugins apart, so once this is on, **every** installed plugin can read your
pasted images and send them anywhere. Keep it on only while you sync, and
only with plugins you trust.

Without it everything else works as usual: notes travel, and the page lists the
notes whose images are waiting, and why.

What it does not do: an image deleted on one machine **does not disappear**
from Drive or from the other machine. A file tombstone would be another path
to unrecoverable data loss, while an orphaned image only costs space.

## What this plugin does not do

- **It does not sync attachments other than images.**
- **It does not merge duplicates.** That is a separate feature, not written yet.
- **It is not real time.** By default it syncs automatically: at start-up,
  about a minute after a change and every N minutes (this can be turned off).
  The page shows when each device last sent changes.
- **Editing on two devices at once.** A note edited on two devices between
  syncs usually keeps both changes: different paragraphs, titles and
  properties merge, and tables merge cell by cell. A conflict copy
  ("(conflict copy — device, date)") appears when the same line, title or
  property changed on both sides, or when the plugin cannot tell which
  version came first (for example after a reset or a restored backup, with no
  remembered common base, with rich content or after many exchanges). Copies
  are deterministic and any device may create them, so they look the same on
  both. Devices with an older plugin version behave as before (the newer
  version is kept).

## Things to know before you turn it on

**Encryption stays, but it now protects against only two things:** a single
snapshot leaking **without the key file**, and intermediaries on the network.
It does not protect against anyone who opens the account, because the key
sits next to the snapshots. That, and only that, may be promised here.

**Everyone signed in to the account is equally trusted.** Encryption only
proves that a snapshot was written by someone with the key, that is, anyone
with access to the Drive. The only real barrier against a hostile snapshot is
the validator in `main.js`; that is why it is so strict and must not be
loosened.

**Want the key never to leave your devices?** Use `Notible Sync`. The Drive
folders are separate, so the two plugins never see each other's snapshots: a
device in the other mode is simply absent, not broken.

**There is no OAuth secret in this plugin.** The client and scopes belong to
Core (`plugin_oauth.rs`), and the plugin only names the provider
(`google.drive.file`). The reason is not cosmetic: a command that let the
caller pass its own `client_id` and scopes would let **any** installed plugin
show a real Google consent screen asking for anything. The ceiling is fixed
at `drive.file`.

**Signing in needs no code to copy.** Core opens the browser and catches the
response on `127.0.0.1`, the flow meant for desktop apps.

**After restoring any database backup**, Sync pauses to prevent an older
snapshot from replacing newer data. The key is beside the
notes in the shared place. Choose **Connect as a new device** to start setup again with
fresh sync history. Deleted notes may return as conflict copies.

**Local connection data**. On Windows, Notible saves the
key, device name, place and Google refresh token in a local encrypted
record. The plugin verifies the new copy before removing the old one.
Older Core versions use WebView storage, which other plugins can read and
which can lose recent changes in a crash. Sign out to revoke Google access.
The shared key file remains in the sync folder or on Drive. Older versions require setup again.

**The `Notible Sync Simple` folder is visible on your Drive** and you can
delete it. That deletes nothing in your notes: a missing peer file is never
read as a command to delete.

## Self-check

```
node plugins/notible-sync-simple/self-check.mjs
```

It covers the manifest identity, key encoding, an encrypted snapshot round
trip, rejecting a snapshot signed with another key or with a flipped bit,
validating foreign data and holding back changes for an open note.

## 0.5.5: trash conflict fix

Trash-only changes no longer create conflict copies, including with stale sync bases. Genuine losing edits remain recoverable in trash when the winning version is trashed. Trashed tables are not merged. Update the plugin on every device; Core 0.90.2 also includes the automation repeat-log fix.

## 0.5.8: three-way merge

A note changed on two devices between syncs now keeps both changes when they touch different lines, and the same works for titles and properties. The plugin keeps a short version history of each note in Core's plugin storage (requires Notible 0.95.0, API 1.25) and uses it to find the common base. A conflict copy appears only when the same line, title or property changed on both sides, or when the order of versions cannot be determined; then the old rule applies: the newer version wins and the losing one is kept beside it. Update the plugin on each device separately.

## 0.5.14: plugin data

Snapshots now carry the records plugins keep in the workspace (for example ReportIt documents), so they reach your other computers. A computer that cannot take a record, for example because that plugin is over its space limit, skips it and reports how many it skipped; your notes still sync. Plugin data needs Notible 1.2.0 on both computers. On Notible 1.1 the plugin keeps syncing notes and ignores plugin data.
