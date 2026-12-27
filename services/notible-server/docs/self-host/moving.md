# Moving an existing Notible to your own server

Use **Settings → Sync** in the encrypted **Notible Sync** plugin. Start with the device that has the most complete workspace. Keep working in the same workspace. You do not need to export and reimport notes, even if another device already has copies of them.

Before you begin, back up every device. **Revision history stays on each device.** A new device receives current objects, including trash, and managed images. Keep separate copies of external files and non-image attachments.

## Ports and protocol

Complete [server setup](lan.md) and create an owner before moving a device. For the first transfer use a new, empty vault. Choose one HTTPS sync address reachable by all devices, for example `https://192.168.1.10:7443` on your LAN or `https://notes.example.com` behind a proxy. The same steps work over either address. Only the operator uses the private admin panel on TCP 7444.

## TLS and first connection

The first device claims an empty vault with a small encrypted marker that remains after disconnecting. If two devices start together, only one new key can win. Wait for that device to finish, then connect the other computer with a link from **Add a device**. Keep the key even after the last device disconnects. Use a new vault to start over with another key.

1. Back up the local workspace, including media and local history. If you already use Drive or a folder, finish editing, close open notes and choose **Sync now** on each device. Run it again on the first device to collect the last changes. Look at **What is waiting, and why** before switching. Keep the old encrypted files as a fallback.
2. In the server panel open **Add a device**, select the correct account and vault, and create a code. It works once, for 10 minutes.
3. On your first computer open **Settings → Sync**. If nothing syncs yet, choose **No, this is the first**. If it already uses Drive or a folder, open its place under **Details**, choose **Change place…** and then **No, this is the first**. Choose **Own server** and type the address and the code. Behind Cloudflare Access, see [its guide](cloudflare.md) for the service token.
4. Compare the certificate fingerprint with the one in the server panel, tick **The fingerprints are the same** and go on. For public HTTPS, check the hostname. Stop if anything differs.
5. Read **What we will send**, choose **Connect and send** and approve Notible's question. A device that already syncs does one more sync in the old place first. If that sync fails, the page names what wasn't sent and lets you try again, go on or cancel. A device uses one place at a time, and the others stay in the old place until you change it on them. They are told that this one moved.
6. Wait for **Everything is synced**. Until then the page shows how many images were sent. If the first transfer stops, it says why and offers **Continue**. Avoid editing on another device until it finishes.

## Secrets and additional devices

A code lets a device in. The **encryption key** opens the data. The first device creates the key, unless it already has one from an earlier place, which stays the same. Save it when the page asks: in a password manager, with a separate offline copy. You find it again under **Settings → Sync → Encryption key**. A password reset on the server cannot recreate it, and nobody can recover it for you.

To connect the next device:

1. On a device that already syncs open **Settings → Sync → Add a device**. Copy the link and move it safely. It works once, for 10 minutes, and contains your encryption key, so don't show it to anyone. Clear the clipboard afterwards.
2. On the new device open **Settings → Sync**, choose **Yes, connect this device** and paste the link.
3. Read **What happens to your notes** and choose **Connect and merge**. Make a new link for each device.

If you can't move a link, choose **I have a code and key** on the new device. Type the server address, the 8-character code from the server panel or from **Add a device**, and the 52-character encryption key. Dashes and case don't matter, and the page counts the characters. A key of the right length that isn't yours can use up the code: make another one after correcting the key.

Back up both devices first. Sync merges by ID. Different notes all stay, even with the same title. If the same note changed in two places, the newer version wins and the older may stay beside it as a conflict copy. Deletions travel too. Notes in the Trash stay there the first time. Notes deleted on one device may come back as copies when a device connects for the first time or again. This protection covers notes only.

To restore onto an empty device, follow the same steps with a new link. Wait for the transfer to finish before opening notes. You do not need to import a backup first.

If the server can't make links yet, update it to Notible Server 1.0 or later, or use a code and the key. If the new device already has another encryption key, the page says so. The old key still opens the data in the old place, so save it first. Choose **Use the server's key and merge** only if you want to join the two sets of notes.

## The same server under a new address

You moved the server to a domain, a VPN address or another port? Choose **Change place…** on each device, then **Yes, connect this device**, and use a new link or code with the new address. The encryption key stays the same, and your other devices keep syncing under the old address until you change them.

## Hardening checklist

- [ ] Keep a verified backup and the key outside the server. Protect the owner account with two-factor authentication.
- [ ] Install the same plugins and object types on every device. Sync includes eligible plugin records, schemas, whiteboards, nested pages and trash.
- [ ] Allow pasted image access in **Settings → Plugins → Access** for trusted plugins during transfer. Check that the original images are available. Keep separate backups of non-image attachments, external files and local revision history. These do not travel in the sync snapshot.
- [ ] Keep admin private. Restrict access to your old folder or Drive files until all devices have moved. Stop using the old target for edits.

## Verify the move

Open a large note, nested page, image, whiteboard and trashed item on both devices. Compare the item counts and plugin records. Edit a test note on each computer in turn and check that both see the changes. Existing IDs merge. Independent imports with different IDs remain separate. If the same field changed on both devices, check the conflict notice and compare both versions before removing a copy.

For a public endpoint, test `curl -fsS https://notes.example.com/v1/info` and check that `nc -vz -w 3 notes.example.com 7444` fails from outside the operator network. For LAN, use the [verified certificate](lan.md) and check 7444 from a guest device. Open **Devices** in the server panel and remove devices you no longer use.

## Rollback

Finish a successful sync and back up each device first. Save the encryption key, then choose **Settings → Sync → Disconnect…**. The app syncs once more, removes the device from the server and removes the key from this device. Your notes stay. The encrypted snapshot stays on the server. Sync plugins up to 0.5.2 delete it, so with those, disconnecting the last device can remove the last current snapshot. If the server didn't answer, the page says so: remove the device in the server panel under **Devices**. Keep an independent backup.

To stay local, leave sync disconnected. To switch back, use **Change place…** and choose the previous folder or Google Drive. Start with the most complete device, sync and look at the changes before you do the same on the others. The old location may contain edits made since the switch.
