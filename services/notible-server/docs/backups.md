# Backups, recovery and storage

**A server backup contains no workspace E2E key.** Keep that key on a trusted device and a separate recovery sheet. Losing every copy of it makes the backed-up notes unreadable. Account recovery codes cannot decrypt notes.

## Plan the volumes

| Purpose | Default | Suitable storage |
|---|---|---|
| SQLite, WAL, local locks, certificate directory and staging | `/data` | Local filesystem on the server or a local container volume |
| Encrypted files | `/data/blobs` | Local volume, attached disk, USB disk or mounted NAS with reliable rename and sync semantics |
| Version directories | `/backups` | Separate physical disk, mounted SMB or NFS share, or externally replicated volume |

**Keep SQLite on a local disk.** The server rejects UNC paths, Windows network drives and recognized SMB/NFS mounts. Filesystem detection cannot reliably identify every remote volume behind virtualization or unusual drivers. Verify the host mount yourself. Do not mount individual database files, including WAL or lock files, over a network share. Online SQLite snapshots and verification databases are staged locally. The server sends only closed database copies and encrypted files to a remote backup directory.

Run as a dedicated service account. Protect all three locations. A backup includes account metadata, password hashes, token digests, TOTP state, audit history and device addresses. Restrict write access. Keep an independent or immutable copy off site. File hashes detect damage, but an attacker with write access could replace both the data and the manifest. Restore only trusted snapshots.

### Configuration example

Set `NOTIBLE_DATA` before starting the process. Store `config.toml` there. Paths are absolute as seen **inside** the server environment.

```toml
blobDir = "/mnt/ssd/notible-blobs"
backupDir = "/mnt/backup/notible"
backupTime = "03:30"
keepDaily = 7
keepWeekly = 4
keepMonthly = 6
storageTargets = "/mnt/second/blobs;/mnt/other/backups"
```

Mount the destination before starting the service. Arrange a service dependency on the mount and deny the service account write access to the underlying unmounted parent. Otherwise a disconnected disk might be replaced by an ordinary directory on the system drive. Use stable mount names and fixed drive letters. In TOML, single-quoted Windows paths such as `'E:\NotibleBackups'` preserve backslashes.

- **USB or attached SSD.** Mount by stable volume identifier and reserve free space for at least one full additional copy. Do not unplug the disk during a backup, move or restore.
- **SMB or NFS.** Mount the share with host-managed credentials. Point `backupDir` at the mounted directory. Test a backup and test restore as the service account. A NAS used for blobs must also allow staging and atomic renames within the volume. Never store mount credentials in the TOML file.
- **Docker.** Bind the host's local database directory to `/data`, a separate local or mounted disk to `/blobs` and a backup target to `/backups`. Set `NOTIBLE_BLOB_DIR=/blobs`. A typical volume mapping is `-v /srv/notible:/data -v /mnt/ssd/notible:/blobs -v /mnt/nas/notible:/backups`. Check container UID permissions. Avoid mounting an empty folder over existing data.
- **Proxmox LXC.** Mount USB or network storage on the host. A mount point such as `mp0: /mnt/usb-backup,mp=/backups` exposes it to the container. Account for unprivileged UID mapping. Keep the LXC database on local storage.
- **VM.** Use a separate virtual disk or mount a network share in the guest. Different virtual volumes may share one physical fault domain.

## Operator panel

After setup, open `https://localhost:7444/backups` or the configured management address. Check the certificate and sign in as owner with an authenticator code if enabled. The page shows the server's schedule, last successful backup and drill, version IDs, available space and warnings. Refresh after an external CLI run. A warning appears for less than 10% or 2 GiB free, an unavailable path, or a backup destination sharing the database filesystem. Device IDs cannot reliably distinguish physical spindles under virtual storage.

Use **Back up now** before maintenance. **Verify** checks the selected version without changing the workspace. **Test restore** exercises a temporary local database and blob tree. **Restore** requires confirmation and replaces accounts as well as workspaces. Review the recovery instructions below before accepting it.

### Change a storage path

The host operator lists approved, existing directories in `storageTargets` separated by semicolons. Use private, dedicated directories without symlinks. The panel only offers these exact paths. Values set through environment variables or Docker secrets are locked. The database directory is a host setting and cannot be changed online.

After confirming a move the server pauses requests, checks writability and space, copies indexed blobs to a new directory, validates the bytes against the index, then commits the active path and generation together. A failed copy leaves the old source active. The old files remain available for inspection. After a successful switch, verify a restart and an independent backup before reclaiming old storage. Panel selections are recorded in the local database and override TOML defaults. An environment override must point to a volume containing the active generation.

Changing `backupDir` selects where to list and write versions. Existing versions stay on their original disk. To move the database, stop the server, copy the complete local data directory including its SQLite sidecars, update `NOTIBLE_DATA` and any mount paths, then check health, sign in and test a download. Never run two instances over the same files.

## Backup lifecycle

The scheduler checks once a minute after onboarding. At or after 03:30 server-local time it takes one scheduled snapshot per local date. A server starting later that day catches up. Failed runs retry at most hourly. Set `backupTime = "off"` to disable automatic backups and drills. Manual operations remain available.

Every version has its own UUID directory containing

```text
notible-server.db
blobs/ab/cd/<sha256>
manifest.json
COMPLETE
```

The manifest records the ID, epoch time in milliseconds, kind, package version, database schema version, relative paths, lengths and SHA-256 digests of the stored bytes. COMPLETE contains the manifest digest. Older marker-only copies lack a checksummed manifest and are not listed. Preserve those separately.

An online SQLite backup captures a consistent index during writes. A local maintenance lock keeps pruning from removing referenced files during the copy. Immutable files matching the preceding version can share a hard link across backup versions. The first copy is independent of the live files. Unsupported links fall back to copies. Never edit backup files in place because a linked file can belong to multiple versions.

Every new version is read back and checked against the manifest and SQLite index. The first successful scheduled run also performs a test restore. The next drill runs with a scheduled backup after seven days. It copies into temporary local storage, opens SQLite, runs integrity and foreign-key checks and verifies indexed blobs, including authenticated decryption of the optional storage layer. No workspace key is involved. Keep enough local free space for this full drill. A failed run leaves the previous retention set intact. A failed backup is retried at most hourly. If only the drill fails, the new version is kept, no further copy is made that day, and the drill runs again with the next scheduled backup. Review the panel status and supervisor log.

Retention selects the newest scheduled version in each of the most recent 7 daily, 4 Monday-based weekly and 6 monthly buckets by default. Overlapping selections keep one version. At least one bucket count must be positive. Automatic pruning applies only to tracked scheduled versions on this instance. Manual and before-restore snapshots have no automatic expiry. Monitor their space separately.

## CLI and disaster recovery

Run `node src/cli.ts` from the package or use the installed `notible-server` executable with the service's environment, configuration and operating-system account.

```sh
notible-server backup
notible-server backup list
notible-server backup verify BACKUP_ID
notible-server backup test BACKUP_ID
notible-server status
```

`backup create` is equivalent to `backup`. `backup /private/destination` writes a manual copy to a different directory. Set `NOTIBLE_BACKUP_DIR` to its parent when listing, checking or restoring that copy. For a single bad device revision, use [history and restore](accounts.md) instead of replacing all accounts.

1. Pause device writes. Select a version by ID and time. Verify it and run a test restore. The destination must use a compatible schema and the same storage encryption mode and key.
2. Keep configuration, TLS certificates and the independent server storage key separately. Backups do not install these files. If the certificate changes, verify the new fingerprint out of band.
3. For an existing installation, ensure room for both a safety backup and a new blob generation. The panel pauses incoming work and drains requests before switching. For CLI restore stop the service first. The writer lock prevents an offline restore racing the live service.
4. For a fresh container mount the backup parent, an empty local data volume and the intended blob directory. Provide the original storage key if used. Do **not** create a new owner first. Run the following before normal startup.

```sh
notible-server backup restore BACKUP_ID
```

5. The server verifies the selected copy and makes a verified before-restore version when accounts or vaults already exist. If the safety copy fails, replacement stops. It stages a new blob generation and local database, then switches the workspace and account tables and the generation pointer in one SQLite transaction. Existing host storage choices and local audit history remain local. The panel resumes serving requests automatically. For CLI restore, start the service again.
6. Sign in with credentials from the selected version. Reset the password from the CLI if necessary. Sessions, pairing codes, devices and bearer tokens are invalidated to avoid reviving revoked access. Reissue script credentials and pair devices again. Review restored users and review local edits made since the backup before resuming sync. Verify a download on a device with its original workspace key. Keep the safety ID until recovery is confirmed.

## Proxmox Backup Server and filesystem snapshots

Use `notible-server backup prepare` as a pre-snapshot hook. It runs `PRAGMA wal_checkpoint(TRUNCATE)` and exits unsuccessfully if the checkpoint is busy. Abort the host snapshot on a nonzero exit. The checkpoint does not freeze subsequent writes. For a consistent volume copy, stop the service, run the hook, snapshot the local database and every active blob volume together, then restart the service. Include SQLite sidecars if present. With independent disks or externally mounted shares, the safer online workflow is to run `notible-server backup` first, verify the returned ID and point PBS at that completed version. Check which mounted volumes your hypervisor actually includes.

## Management endpoints

Use the [management session and POST header](accounts.md). GET `/admin/api/backups` returns status and version summaries. POST the same path with an empty JSON object for a manual version. POST `/admin/api/backups/verify` or `/admin/api/backups/test` with `{"id":"…"}`. Interactive owner sessions can POST `/admin/api/backups/restore` with matching `id` and `confirm` fields or `/admin/api/storage` with `key` (blobDir or backupDir) and `target`. Conflicting operations return 409. Do not retry a restore blindly if a connection drops. Check the audit trail and selected data first.
