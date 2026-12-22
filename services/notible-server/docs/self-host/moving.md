# Moving an existing Notible to your own server

Use **Settings → Sync** in the encrypted **Notible Sync** plugin. Start with the device that has the most complete workspace. Keep working in the same workspace. You do not need to export and reimport notes, even if another device already has copies of them.

Before you begin, back up every device. **Revision history stays on each device.** A new device receives current objects, including trash, and managed images. Keep separate copies of external files and non-image attachments.

## Ports and protocol

Complete [server setup](lan.md) and create an owner before moving a device. For the first transfer use a new, empty vault. Choose one HTTPS sync address reachable by all devices, for example `https://192.168.1.10:7443` on your LAN or `https://notes.example.com` behind a proxy. The same steps work over either address. Only the operator uses the private admin panel on TCP 7444.

## TLS and first connection

The first device claims an empty vault with a small encrypted marker that remains after disconnecting. If two devices start together, only one new key can win. Wait for that device to finish, then use its **Add a device** link on the other computer. Keep the key even after the last device disconnects. Use a new vault to start over with another key.

1. Back up the local workspace, including media and local history. If you already use Drive or a folder, finish editing, close open notes and click **Synchronise now** on each device. Run it again on the first device to collect the last changes. Resolve outstanding warnings before switching. Keep the old encrypted files as a fallback.
2. In the server panel open **Pairing**, select the correct account and vault, then create a single-use code. On your first computer select **Use own server**. Review the counts of items, images and plugin records. Enter the sync address and code. Use **Behind Cloudflare Access** only if your operator configured it.
3. Choose **Check server**. Compare a self-signed certificate fingerprint with the operator's trusted console. For public HTTPS, verify the hostname and trusted certificate. Stop if anything differs.
4. Choose **Pair this device** and approve the native prompt. For an active Drive or folder target the app runs one final sync before switching. It uses one destination at a time. Other devices stay on their original target until you move them.
5. Wait for **Workspace transferred**. The first run merges peer snapshots by object ID and sends encrypted managed images and a full encrypted snapshot. If it stays pending, open **Synchronise**, read the error and choose **Synchronise now** after correcting the problem. Keep the old copies and avoid editing on another device until the transfer finishes.

## Secrets and additional devices

The pairing code authorizes a device. The workspace key decrypts the data. A local-only device creates a key automatically for an empty vault. An already paired device reuses its existing key. Open **Workspace key**, save that key in a password manager and keep a separate offline copy. A password reset on the server cannot recreate it.

Choose **Join an existing vault**. On the connected device open **Settings → Sync → Own server → Add a device**. Paste the private link on the new device. For manual entry use the server address, an eight-character pairing code and the 52-character **Workspace key**. Dashes and case are optional. Use **Show key** in private to check it. A correctly formatted but wrong key can use up the code. Request another code after correcting the key.

Back up both devices before pairing. Sync downloads the vault, merges by ID and uploads the result. Distinct items stay, even if they share a title. For overlapping edits the newer version wins and the older may become a conflict copy. Deletions travel too. Trashed notes stay in the Trash on first join. Sync saves unsent edits as conflict copies if a note is deleted. On first join or rejoining, notes deleted on one device may return as copies. This protection applies only to notes.

On the first device choose **Add a device**. On the second device open its existing workspace, select **Use own server** and paste the full one-time link in the pairing field. Check the server and pair. Generate a new link for each device. The link can include the workspace key after `#`. Share it privately and clear the clipboard afterwards.

To restore onto an empty device, follow the same steps with a fresh link. Wait for the transfer to finish before opening notes. You do not need to import a backup first.

If **Add a device** stays disabled after the transfer, the server may lack invitation support. Create another code in the admin panel and use the first device's workspace key when prompted. If the key differs, confirm the destination first. Open **Show old workspace key** and save it privately to retain access to old Drive or folder snapshots. Choose **Use the vault key and merge** only if you intend to combine the workspaces. Cancelling leaves the original key active. If verification used up a code, generate a fresh one. Never replace a key just to dismiss a warning.

## Hardening checklist

- [ ] Keep a verified backup and the key outside the server. Protect the owner account with two-factor authentication.
- [ ] Install the same plugins and object types on every device. Sync includes eligible plugin records, schemas, whiteboards, nested pages and trash.
- [ ] Allow pasted image access in **Settings → Plugins → Access** for trusted plugins during transfer. Check that the original images are available. Keep separate backups of non-image attachments, external files and local revision history. These do not travel in the sync snapshot.
- [ ] Keep admin private. Restrict access to your old folder or Drive files until all devices have moved. Stop using the old target for edits.

## Verify the move

Open a large note, nested page, image, whiteboard and trashed item on both devices. Compare the item counts and plugin records. Edit a test note on each computer in turn and check that both see the changes. Existing IDs merge. Independent imports with different IDs remain separate. If the same field changed on both devices, check the conflict notice and compare both versions before removing a copy.

For a public endpoint, test `curl -fsS https://notes.example.com/v1/info` and check that `nc -vz -w 3 notes.example.com 7444` fails from outside the operator network. For LAN, use the [verified certificate](lan.md) and check 7444 from a guest device. Check the server's device list and remove abandoned pairings.

## Rollback

Finish a successful sync and back up each device first. Select **Disconnect** in **Own server**. The app keeps the local workspace and key, syncs once more, attempts to remove that device's pairing, and stops server sync. The encrypted snapshot stays on the server. Sync plugins up to 0.5.2 delete it, so with those, disconnecting the last device can remove the last current snapshot. If the server was offline, revoke the device in the admin panel. Keep an independent backup.

To stay local, leave sync disconnected. To switch back, choose the previous folder or sign in to Drive explicitly. Start with the most complete device, verify the original key, synchronise and inspect changes before repeating on other devices. The old location may contain edits made since the switch.
