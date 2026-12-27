# Self-hosted sync: a Notible server you run yourself

Status: design (NO-377), 1.3 self-host track. No code yet.
Audience: maintainers and contributors. Examples use invented names
(`notes.example.net`, `homelab`, "Laptop A"), never real hosts or people.

## 0. Summary

Notible gets a small server, **Notible Server**, that you run in Docker (or
as a plain service) on a home server, NAS, Proxmox host or VPS. Your devices
sync through it from anywhere, with no Google account involved.

- **The server stores ciphertext only.** End-to-end (E2E) encryption stays in
  the client exactly as in Notible Sync today: the server never gets the key
  and cannot read notes, titles or images.
- **Sync gets one target interface with three implementations:** Google Drive
  (today), a plain folder (NAS share, USB disk, Syncthing or Nextcloud
  folder), and Notible Server.
- **The server is a household appliance, like Home Assistant:** first-run
  onboarding on the LAN creates the owner account, more users can be added,
  devices pair with a short code or QR, and an admin panel in the browser
  covers devices, tokens, storage, backups, logs, settings and updates.
- **It is reachable on the LAN by default and nowhere else.** For access
  from anywhere the recommended way is Tailscale. Cloudflare Tunnel and a
  reverse proxy with Let's Encrypt are documented alternatives.
- **Tech: Node.js (TypeScript), SQLite plus a blob directory, one container,
  amd64 and arm64, published on GHCR**, with independent server versions (§9.6).
- **AI and MCP:** the server itself cannot read notes. MCP on the server is
  limited to managing the server. Note access for an AI stays on a device
  (today's MCP server), or, opt-in and later, in a separate "trusted agent"
  container that holds the key. That trade-off is stated plainly in §13.

Decisions for the maintainer are collected in §17.

---

## 1. Today

### 1.1 Notible Sync (`plugins/notible-sync`, "with pairing")

- **Data source.** The plugin never reads notes through `objects.query`. It
  uses `context.data.sync` (permission `data.sync`, docs/plugin-api/REFERENCE.md
  "Change journal"):
  - `export()` returns the journal Core keeps on every save: objects,
    relations, real tombstones, relation tombstones, a stable `deviceId`, and
    `pluginData` records;
  - `apply()` writes a peer's state in one transaction, with an `expected`
    map so a row the user saved in the meantime is refused (`staleObjects`)
    rather than overwritten;
  - `markOutboxAttempts()` records which outbox operations were tried.
- **Payload.** Each device writes **one file**, `device-<id>.json`: its whole
  snapshot (format `v: 1`), gzip-compressed, then sealed with AES-GCM
  (`seal()`/`open()` in main.js). The layout is a 12-byte random IV, then the
  ciphertext and tag. Before upload the plugin hashes the snapshot and skips
  the upload if nothing changed. Every device reads every other device's
  file. **Nobody writes another device's file**, so there are no write
  conflicts on the remote and no locks. In a folder and on Drive the name is
  `device-<id>-<mark>.json`: two copies of one Notible folder share the id, but
  not the installation's mark (NO-499).
- **Key.** 32 random bytes, shown as Crockford base32 (no I, L, O, U). It is
  created on the first device and typed on the next. It never leaves the
  devices. GCM's tag proves that a file was written by a key holder; paired
  devices are equally trusted.
- **Images.** Pasted images travel as separate files, named by UUID, in a
  `media/` subfolder, once each, never deleted remotely (an orphan costs
  space; a file tombstone could lose data).
- **Merge.** A three-way merge (SYNC-MERGE-A) with a per-peer lineage: the
  base is the object as last seen from that peer. Paragraphs, titles,
  properties, tables (cell by cell), whiteboards, tags and dependencies merge.
  A deterministic conflict copy appears when the same unit changed on both
  sides or the base is unknown. Receipts tell peers about restores and moves.
- **Validation and limits.** `validateSnapshot()` caps objects (200 000),
  relations, tombstones, a 512 MB inflate ceiling, a timestamp window and
  clock skew, so a broken or hostile file cannot wipe a workspace.
- **Plugin data.** `pluginData` records (API 1.31) ride inside the snapshot;
  `apply()` reports `pluginDataRejected`.
- **Transport.** All remote access goes through one shape (SYNC-TRANSPORT,
  main.js around line 2200): `signedIn/signIn/signOut`,
  `folderId/mediaFolderId`, `list`, `download`, `upload`, `delete`.
  Two implementations exist:
  - `Google` (Drive API, scope `drive.file`, a visible `Notible Sync` folder);
  - `SharedFolder` over `context.data.sync.sandboxFolder`, which exists only
    in agent sandboxes started with `--shared` (docs/AGENT_SANDBOX.md); a real
    build refuses every call. It already has a create-only write
    (`write(name, data, { ifAbsent: true })`) and a content-digest revision
    per file.
- **Schedule.** At start, about a minute after a change, and every N minutes
  (15 by default). Not real time.

### 1.2 Notible Sync Simple (`plugins/notible-sync-simple`, "without pairing")

The same engine, with its own Drive folder (`Notible Sync Simple`) and id.
The difference: the key is stored on Drive as `workspace-key.txt`, next to the
snapshots. Encryption then protects against a leaked file, **not** against
anyone with access to the Google account; its README states this plainly. Two
devices starting at the same moment can create two key files; the plugin
resolves that deterministically.

### 1.3 Other server code in the repo

| Code | What it is | Reuse for this design |
|---|---|---|
| `server/` | Legacy Cloudflare Worker + D1: email/Google accounts, **plaintext** object sync (`/v1/sync/push`, `/pull`), AI proxy | Not a base: the server reads content. Its auth tests are a useful reference. |
| `services/notible-teams/` | Teams prototype (Worker + D1 + R2): spaces, members, invites, **opaque ciphertext items with a per-space `seq`**, media, export | **The closest model.** Ciphertext-only items, a monotonic `seq` as the change feed, invite tokens stored hashed, size limits, bearer tokens with no cookies. Port its patterns to Node + SQLite. |
| `mcp-server/` | Node MCP server over the app's SQLite (`better-sqlite3`), core-document.js | The same runtime and SQLite driver; the readability rules (§13). |
| `src-tauri/src/db.rs` | The app database, including `sync_export`/`apply_sync_*` | Not the server's job: the server never applies notes. Relevant only to the trusted agent (§13). |

### 1.4 What can be reused

- **Client:** the whole sync engine (snapshot, crypto, merge, lineage,
  validation, media). Only a new transport class is needed per target.
- **Server:** the Teams model (ciphertext items, `seq`, hashed tokens,
  invites) and its limits.
- **Tests:** the `--shared` sandbox pair (docs/AGENT_SANDBOX.md) already runs
  two real Notible instances against one remote. Pointing it at a server is a
  configuration change.

---

## 2. Sync target abstraction

### 2.1 The interface

Today's transport gains two optional capabilities: a conditional write and a
change feed. The engine stays target-agnostic.

```ts
interface SyncTarget {
  readonly kind: "google-drive" | "folder" | "notible-server";
  readonly capabilities: { conditionalWrite: boolean; changeFeed: boolean; leases: boolean };

  status(): Promise<{ ready: boolean; detail?: string }>;   // signed in / reachable / paired
  connect(): Promise<void>;                                 // sign in, pair, pick a folder
  disconnect(): Promise<void>;

  list(prefix: string): Promise<Array<{ name: string; revision: string; size: number; modified: number }>>;
  get(name: string): Promise<{ bytes: Uint8Array; revision: string } | null>;
  // ifRevision: write only if the current revision matches; null = create only.
  put(name: string, bytes: Uint8Array, opts?: { ifRevision?: string | null }): Promise<{ revision: string } | { conflict: true }>;
  delete(name: string, opts?: { ifRevision?: string }): Promise<void>;

  // Optional: wait for changes after a cursor (long-poll or a folder watcher).
  changes?(cursor: string | null, waitMs: number): Promise<{ cursor: string; names: string[] }>;
  // Optional: a short exclusive lease, e.g. for creating the first key file.
  lease?(name: string, ttlMs: number): Promise<{ release(): Promise<void> } | null>;
}
```

Names are flat strings with `/`-separated prefixes: `device-<id>.json`,
`media/<uuid>.png`, `key/…` (Simple only). The engine needs no locks for
snapshots, because each device owns its file. The conditional write and the
lease are there for the few create-once files (the Simple key file, a
workspace marker) and to detect a second device writing under the same id
after a disk clone.

### 2.2 The three targets

| | Google Drive | Plain folder | Notible Server |
|---|---|---|---|
| Where | the user's Drive, `drive.file` scope | any path the OS can open: NAS share (SMB/NFS), USB disk, Syncthing or Nextcloud folder | the user's own server (§3) |
| Auth | Google OAuth | the OS's file permissions | device token from pairing (§4) |
| Conditional write | Drive `ifMatch`-style check via revision | create-only through exclusive create (`O_EXCL`); replace by write-temp-then-rename; best effort on SMB and Syncthing | yes, `If-Match` / `If-None-Match: *` |
| Change feed | polling | file watcher plus polling (a watcher misses events on network shares) | long-poll on `seq` (§3.4) |
| Works offline | no | yes (USB, LAN) | LAN yes, internet depends on exposure |
| Who can read ciphertext | Google | anyone with the folder | the server admin, at the file level |

Folder target notes:

- **Syncthing and Nextcloud** sync the folder between machines themselves.
  Because each device writes only its own file, they rarely produce
  conflicts. If one appears (`*.sync-conflict-*`, `* (conflicted copy)*`),
  the engine ignores it and logs a warning.
- **Never put SQLite on the share.** The folder target holds only the sealed
  files, which is safe on SMB/NFS. The app's own database stays local.
- The folder target needs a Core capability: today plugins cannot touch
  arbitrary paths. A narrow API is proposed: the user picks the folder in a
  native dialog, and the plugin can read and write only inside it (§16,
  NO-378).

### 2.3 E2E on every target

Every target receives only `seal()`ed bytes. The pairing-key model (Notible
Sync) is the default for the folder and server targets. A "key stored with
the data" mode (as in Sync Simple) is **not** offered for the server: a
self-hosting user chose the server for privacy.

---

## 3. Server protocol

### 3.1 Shape

HTTPS, JSON for metadata, raw binary bodies for blobs. All paths sit under
`/v1/`. Bearer tokens in `Authorization`, no cookies on the sync API (the
admin panel uses a cookie on its own port, §8).

The server is **a dumb, careful blob store with a change feed**. It never
parses a blob.

### 3.2 Endpoints

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /v1/info` | none | Server name, independent version, optional feature identifiers, protocol range (`{min: 1, max: 1}`), TLS fingerprint hint, whether onboarding is done. No user data. |
| `POST /v1/pair` | pairing code | Exchange a one-time pairing code for a device token (§4.3). |
| `GET /v1/vaults/{vault}/blobs?prefix=&cursor=&limit=` | device | List names, revisions, sizes, mtimes, paged. |
| `GET /v1/vaults/{vault}/blobs/{name}` | device | Download. `ETag` = revision. Supports `Range` for large media. |
| `PUT /v1/vaults/{vault}/blobs/{name}` | device | Upload. `If-Match: <rev>` or `If-None-Match: *`; `Idempotency-Key`; `Content-Length` required; optional `X-Content-SHA256`. |
| `DELETE /v1/vaults/{vault}/blobs/{name}` | device | Soft delete (kept for the retention period, §3.7). |
| `GET /v1/vaults/{vault}/changes?since=<seq>&wait=<s>` | device | Long-poll change feed (§3.4). |
| `POST /v1/vaults/{vault}/leases` / `DELETE …/leases/{id}` | device | Short exclusive lease on a name (TTL ≤ 60 s). |
| `GET /v1/devices/me`, `POST /v1/devices/me/rotate` | device | The device's own record; rotate its token. |
| `GET /health` | none | Liveness and readiness (DB writable, disk space above the floor). |
| `/admin/api/*` | admin session | The admin panel's API, on the admin listener only (§8). |

A **vault** is one synced workspace (one E2E key). A user can own several;
most have one.

### 3.3 Versioning

- The path carries the major version (`/v1`). Additive changes do not bump it.
- `GET /v1/info` returns the supported range; the client sends
  `X-Notible-Protocol: 1` and the app version. The server answers `426` with
  a readable message when a client is too old or too new, so the app can say
  "Update Notible" or "Update the server".
- Each app release supports every protocol shipped by stable servers in
  the preceding 12 months and the current stable protocol. A breaking
  revision needs a new path and an overlapping support period.
- Compare protocol ranges. On a disjoint range show both package versions
  and protocol versions. An unrelated HTTP error proves no mismatch.
- Missing `features` means baseline v1 sync. Ignore unknown names.
  Only `device-invite` enables Add a device. Otherwise show the server
  requirement beside the disabled control and keep panel pairing available.

### 3.4 Change feed

Each vault has a monotonic `seq`, as Teams has. Every put or delete
increments it and records `(seq, name, revision, size, deleted)`.

- `GET …/changes?since=120&wait=25` returns at once if anything is newer;
  otherwise it holds the request for up to `wait` seconds (capped at 30 s),
  then returns an empty list and the same cursor.
- **Long-poll is chosen** over SSE and WebSocket. It survives every proxy and
  tunnel in §6 (Cloudflare and some reverse proxies buffer or cut SSE and
  idle WebSockets), needs no keepalive tuning, and degrades to polling.
- The client uses the feed to sync within seconds of another device's
  upload, instead of every 15 minutes. It still polls on a timer as a backstop.
- If `since` is older than the feed's retained history, the server answers
  `410 Gone`; the client then does a full `list`.

### 3.5 Limits

Defaults, all configurable:

| Limit | Default | Why |
|---|---|---|
| One blob | 256 MB | Snapshots are gzip'd; the client already caps an inflated snapshot at 512 MB. |
| Body without `Content-Length` | refused | No streaming of unknown size. |
| Blobs per vault | 1 000 000 | Media count, not notes. |
| Vault quota | none, or set per user | The disk is the user's own. |
| Requests | 120/min per device, 10/min per IP for pairing and login | §4.6 |
| Long-polls open | 4 per device | |
| Name | `^[A-Za-z0-9._/-]{1,200}$`, no `..`, no leading `/` | Path safety: names map to opaque blob ids on disk, never to paths. |

### 3.6 Idempotency and conflicts

- `PUT` with an `Idempotency-Key` that the server saw in the last 24 hours
  returns the stored response, so a retry after a dropped connection is safe.
- **Ownership.** A device may create or replace only:
  - `device-<its own id>.json`;
  - create-only names under `media/` (content named by UUID);
  - names its vault policy allows (the key file in Simple mode, if ever
    allowed).

  The server enforces this. A stolen or rogue device token therefore cannot
  overwrite other devices' snapshots. At worst it can stop sending its own.
- **Conflicts** on the remote mostly cannot happen (single writer per file).
  When a conditional write fails, the server answers `412`; the client
  re-reads and retries. **Content conflicts** (the same note edited on two
  devices) stay where they are today: in the client's three-way merge. The
  server knows nothing about notes.

### 3.7 Retention: the server as a safety net

The server keeps previous revisions of each blob for a retention period
(default: 30 days, at most 50 revisions per name), and deleted blobs as soft
deletes for the same time. A device that writes a bad snapshot (a bug, a
restored old backup, malware) can then be rolled back from the admin panel
without needing the key: "restore the snapshot of Laptop A from 3 days ago".
That is ciphertext; the devices decrypt it as usual.

### 3.8 What the server can see

The server sees no note content, titles, tags, properties, file names of
images, or the E2E key. It **does** see:

- the number of users, vaults and devices, device names (set by the user; the
  client should default to a generic name such as "Device 3"), and the
  device ids inside file names;
- blob sizes and the times of every upload and download, hence roughly how
  much and how often a person writes;
- the number and sizes of images;
- client IP addresses, app version and OS (from the User-Agent; the client
  sends only "Notible/<version>");
- the admin's own account data (username, password hash, TOTP secret).

Mitigations: generic device names by default; optional padding of snapshot
sizes to the next power of two (off by default, costs bandwidth); logs keep
IPs for 14 days by default.

### 3.9 Optional encryption at rest on the server

A second layer, off by default: blobs are sealed again on the server with a
server key (AES-256-GCM, key from a Docker secret or a key file). It protects
against theft of the data volume or of a backup copy, not against the running
server.

**Recommendation:** document disk encryption instead (LUKS on the VM, ZFS
native encryption on Proxmox, an encrypted NAS volume). It covers the
database, logs and backups too. Keep the option for users whose storage
cannot be encrypted. If the server key is lost, the server copy is lost; the
devices still hold everything and can re-upload.

---

## 4. Accounts, auth and secrets

### 4.1 Model (Home Assistant style)

- **Owner**: created at first-run onboarding. Can manage the server, users,
  storage, backups and settings. **Cannot read anyone's notes** (E2E).
- **Users**: added by the owner (household, small team). Each user has their
  own vaults and devices, and their own E2E keys. An admin can disable a
  user, set a quota or delete their vaults, but not read them.
- **Devices**: belong to one user and are paired into one or more of that
  user's vaults.
- **API tokens**: for scripts and server-management MCP (§13); scoped, and
  never able to decrypt notes.

### 4.2 First run and onboarding

1. The container starts with no owner. It prints a **one-time setup code** to
   its log (`docker logs notible-server`) and shows a "Set up this server"
   page on the admin port.
2. Onboarding needs that code. This stops someone else on the LAN, or on the
   internet if it was exposed too early, from claiming the server first.
3. The owner chooses a username and password (argon2id) and can turn on TOTP.
   They download a **recovery code sheet** (§4.8).
4. The page then offers "Add your first device" (§4.3) and exposure
   (§6) as optional next steps.

Until onboarding is done, the sync API refuses everything except `/v1/info`,
and the server refuses to listen on anything other than LAN addresses (§6.1).

### 4.3 Device pairing

1. In the admin panel, or in Notible on an already-paired device: "Add a
   device". This creates a **pairing code**: one-time, 10 minutes, bound to
   a user and vault, and stored hashed.
2. The new device needs four things: the server address, the TLS
   fingerprint (if self-signed), the pairing code, and **the E2E key**. They
   travel together as one string or QR:

   ```
   notible://pair?u=https://homelab.local:7443&fp=sha256:3F9A…&c=K7QX-2M9D#k=4N8P-…-Q2ZT
   ```

   The key travels in the **fragment** (`#k=`). When the code is shown by
   another Notible device, the key comes from that device and never passes
   through the server. When the code is made in the admin panel (no key
   there), the new device asks for the key separately.
3. The new device calls `POST /v1/pair` with the code and gets a **device
   token**. The server records the device name, the time and the IP, and
   writes an audit event.

**Discovery on home Wi-Fi.** The server advertises `_notible._tcp` over mDNS,
so the app can list "Notible Server on homelab" on the same network. In
Docker this needs `network_mode: host` (multicast does not cross the default
bridge); with a bridge network the QR or code is the way. mDNS only finds the
address; pairing still needs the code.

### 4.4 Tokens

| Token | Format | Lifetime | Scope | Stored on server |
|---|---|---|---|---|
| Pairing code | 8 base32 chars, grouped | 10 min, one use | one user and vault | SHA-256 |
| Device token | `nts_d_` + 32 random bytes, base64url | 180 days sliding; refreshed on use | the vaults it was paired to, blob API only | SHA-256 |
| API token | `nts_a_` + 32 random bytes | set by the admin (30, 90, 365 days, or no expiry) | named scopes: `server:read`, `server:admin`, `vault:<id>:read-ciphertext` | SHA-256 |
| Admin session | cookie, `HttpOnly; Secure; SameSite=Strict` | 12 h idle, 7 days max | admin API, admin port only | SHA-256 |

- Rotation: `POST /v1/devices/me/rotate` returns a new token; the old one
  stays valid for 5 minutes, so a dropped response does not lock the device
  out.
- Revocation: in the admin panel, per device or "sign out every device". A
  revoked token gets `401` with a reason the app shows ("This device was
  removed from the server").
- The client stores its device token in Windows Credential Manager (as other
  secrets today), never in plugin data.

### 4.5 Passwords and 2FA

- argon2id (64 MiB memory, 3 iterations; tuned at start so one hash takes
  about 250 ms on the host) with a per-user salt.
- TOTP (RFC 6238), optional per user and recommended for the owner, plus 10
  single-use recovery codes.
- Passkeys (WebAuthn) for the admin panel: later, when the panel is behind a
  real domain name.

### 4.6 Rate limits, lockout and audit

- Login and pairing: 10 attempts per IP per 10 minutes, then exponential
  back-off. 5 failures for one account locks it for 15 minutes, with no
  permanent lockout (a family member cannot be locked out by a stranger).
- Responses never reveal whether a username exists.
- **Audit log** (in the database, shown in the admin panel, exportable as
  JSON lines): logins, failed logins, pairings, token creation, rotation and
  revocation, user changes, setting changes (with the previous value),
  backups and restores, exposure changes, upgrades. It never holds secrets or
  blob contents. Kept 1 year by default.

### 4.7 Where secrets live

| Secret | Where | Notes |
|---|---|---|
| E2E key | user's devices only (Credential Manager) and the user's recovery sheet | **Never on the server**, never in a pairing request body, never in logs. |
| Admin password hash, TOTP secrets | server database | Hashed (argon2id); TOTP secrets encrypted with the server key when one is set. |
| Token hashes | server database | SHA-256 only. |
| Server at-rest key (optional) | Docker secret (`/run/secrets/notible_at_rest_key`) or a key file outside the data volume | Never an env var (env vars leak into `docker inspect` and crash dumps). |
| TLS private key | data volume, mode 0600, or mounted read-only | |
| ACME account key | data volume | |
| Setup code | log and memory only, until onboarding | |

Configuration that is not secret (ports, paths, limits) comes from a config
file and env vars (§11).

### 4.8 Recovery

| Lost | What happens |
|---|---|
| Admin password | Log in with a recovery code. Without one: `docker exec notible-server notible-server admin reset-password` (needs shell access to the host, which is the real trust boundary). Audit-logged. |
| TOTP device | A recovery code, or the same CLI reset. |
| A device (stolen) | Revoke its token in the admin panel. Its local data is the device's own problem (NO-271's disk encryption helps). The E2E key stays valid. To rotate it, see §4.9. |
| All devices, but the server is fine | Pair a new device and type the E2E key from the recovery sheet; it downloads everything. **Without the key the server copy cannot be read, by design.** |
| The E2E key everywhere | Not recoverable. Onboarding and the app say so plainly, and ask the user to print or save the key once. |
| The server | Every device still has the full workspace; set up a new server or restore a backup (§9.3), then re-pair. |

### 4.9 Key rotation (later)

Rotating the E2E key means every device re-encrypts and re-uploads its
snapshot and media under a new key, then the old blobs are deleted. It is
needed after a device with the key is stolen. It is not in the first release;
the design keeps a `keyId` in each sealed file's header so it can be added
without a format break.

---

## 5. Server tech

### 5.1 Node.js (TypeScript): recommended

| | Node.js | Rust |
|---|---|---|
| Code to reuse | Teams server logic (JS, the same ciphertext-item model); `mcp-server` (Node, `better-sqlite3`); the sync engine is JS, so shared test fixtures and a future headless client run as-is | `db.rs` is the app's note database and sync *apply*, which the server never does; the Tauri crates do not apply |
| Admin panel | Same language and build (Vite) as the app's UI kit | A separate frontend build anyway |
| Contributors | Most of the repo's non-Core code is JS | Smaller pool |
| Image size and memory | ~60–80 MB image, ~60 MB RAM idle | ~15 MB image, ~10 MB RAM |
| Performance | Plenty: the server streams opaque blobs from disk | More than plenty |
| Risk | npm supply chain: pin and audit, few dependencies | Fewer dependencies |

Node is chosen because the server is a thin blob store whose closest existing
code (Teams) and whose neighbours (mcp-server, the sync engine, the UI kit)
are all JavaScript. Rust's advantages (size, memory) do not matter at this
load. Its main reuse argument does not hold, because the server never applies
notes.

Proposed dependencies: Node 24 LTS, `better-sqlite3`, a small HTTP framework
(`fastify` or plain `node:http`), `@node-rs/argon2` (prebuilt for amd64 and
arm64), `otpauth`, `acme-client` for built-in ACME, `bonjour-service` for
mDNS, `pino` for logs.

### 5.2 Storage

One data path (`/data`) by default:

```
/data/
  notible-server.db      SQLite (WAL): users, devices, tokens, vaults, blob index, seq, audit, settings
  blobs/ab/cd/<sha256>   content-addressed ciphertext files (de-duplicates identical revisions)
  tls/                   certificates (if built-in TLS)
/backups/                backup target (§9), may be another disk
```

- **SQLite must live on a local disk** (not SMB or NFS; locking is unreliable
  there). Blobs and backups may live on network storage (§10).
- Writes are atomic (temp file, fsync, rename, then the index row in a
  transaction). A crash leaves an orphan file, which a sweep removes, never a
  dangling index row.

### 5.3 Folder in the repo

`services/notible-server/`, beside `services/notible-teams/` (the name
`server/` is taken by the legacy Worker). The admin panel source lives in
`services/notible-server/admin/` and imports the UI kit from `src/core`.

---

## 6. Exposure: every way, with a default

The server listens on two ports:

- **7443**: the sync API (HTTPS, or HTTP only behind a proxy on the same
  host);
- **7444**: the admin panel and its API.

Both bind to the LAN by default. The admin port is never meant for the
internet (§8).

### 6.1 Overview

| Way | Ports open on the router | TLS | Client setup | Effort | Good for |
|---|---|---|---|---|---|
| LAN only (**default**) | none | built-in, self-signed + pinned fingerprint | pair on home Wi-Fi | none | sync at home only |
| **Tailscale** (**recommended for remote**) | none | WireGuard; plus a real `*.ts.net` cert via `tailscale serve` | install Tailscale on each device | low | everyone |
| Tailscale Funnel | none | real cert, public URL | none | low | devices that cannot run Tailscale; public, so auth matters |
| WireGuard (self-run) | 1 UDP port | WireGuard | WireGuard app plus a config per device | medium | people who already run it |
| ZeroTier | none | ZeroTier's encryption | ZeroTier app | low | as Tailscale |
| Cloudflare Tunnel | none | Cloudflare's edge cert | none, or Access service-token headers | low–medium | a public URL without opening ports |
| Reverse proxy (Caddy, Traefik, Nginx Proxy Manager, nginx) + port forward | 443 TCP | Let's Encrypt | none | medium | people with a domain |
| Built-in TLS + port forward | 7443 TCP | ACME (HTTP-01 or DNS-01), own cert, or self-signed + pinning | none | medium | no proxy wanted |
| DDNS | (with any port forward) | — | — | low | changing home IPs |
| IPv6 direct | firewall rule for one address | as above | none | low–medium | ISPs with IPv6 and CGNAT on IPv4 |
| mTLS client certificates (add-on) | — | client cert per device | import a cert | medium–high | defence in depth on public exposure |

### 6.2 Each way

**LAN only (default).** Threat model: the home network. Built-in TLS with a
self-signed certificate, whose SHA-256 fingerprint travels in the pairing
code, so the client pins it. Plain HTTP is refused unless the operator sets
`NOTIBLE_ALLOW_HTTP=1` and binds to localhost behind a proxy. Pros: nothing
to configure, nothing exposed. Cons: no sync away from home.

**Tailscale.** Run Tailscale on the host (or as a sidecar container with
`tailscale serve --https=443 → http://notible-server:7443`). Devices on the
tailnet reach `https://homelab.tail1234.ts.net` with a real certificate, so
no pinning is needed. Threat model: only the user's tailnet can connect;
Tailscale's coordination server sees which devices exist, not the traffic.
Pros: no open ports, works behind CGNAT, real TLS, free for personal use.
Cons: an account at Tailscale; the Tailscale app on every device.
**Funnel** publishes the same URL to the internet: good for a device that
cannot run Tailscale, but then the server's own auth is the only gate (rate
limits, device tokens, admin port not funneled).

**WireGuard (self-run).** Run wg on the router or host, with one UDP port
forwarded and a peer config per device. The server binds to the wg address.
Threat model: as Tailscale, with no third party. Pros: no vendor. Cons:
manual keys, a port forward, no MagicDNS (use the IP or local DNS), and the
self-signed cert pinned as on the LAN.

**ZeroTier.** Like Tailscale (virtual LAN, no open ports). Pros: also self-
hostable controller. Cons: no automatic real certificate; pin the
self-signed one.

**Cloudflare Tunnel.** `cloudflared` (sidecar container) opens an outbound
tunnel; `notes.example.net` routes to `http://notible-server:7443`. Threat
model: Cloudflare terminates TLS and sees metadata and bearer tokens, but
blob contents stay E2E ciphertext. Put **Cloudflare Access** in front with a
**service token**; the client then sends `CF-Access-Client-Id` and
`CF-Access-Client-Secret` headers (a client setting, §16 NO-383). Pros: no
open ports, real certificate, Cloudflare's DDoS protection. Cons: Cloudflare
in the path; free-plan upload limit of 100 MB per request (snapshots above
it need chunking, §15); long-poll capped at about 100 s (fine with our 30 s).

**Reverse proxy.** Forward 443 to the proxy; the proxy gets a Let's Encrypt
certificate and forwards to `notible-server:7443` over the Docker network.
Ready configs in the guide for:

- Caddy, the simplest: a two-line Caddyfile;
- Traefik, labels in the compose file;
- Nginx Proxy Manager, a GUI;
- plain nginx, with `client_max_body_size 256m;` and
  `proxy_read_timeout 60s;` for long-poll.

Threat model: public on 443, so the server's own auth, rate limits and
lockout carry the load; mTLS optional. Pros: a standard homelab pattern.
Cons: a domain, a port forward, keeping the proxy patched.

**Built-in TLS.** For people without a proxy:

- **ACME:** HTTP-01 needs port 80 reachable; DNS-01 supports a few common DNS
  APIs through `acme-client` (Cloudflare first);
- **own certificate:** mount `cert.pem` and `key.pem`;
- **self-signed:** generated at first start and pinned.

The server renews ACME certificates itself and reloads them without a
restart.

**Port forwarding, DDNS, IPv6.** Port forwarding is documented with the
risks. DDNS through the router or a small `ddclient`/`duckdns` sidecar. With
IPv6, open the firewall for one address and port only. CGNAT on IPv4 is
common: then only Tailscale, ZeroTier or Cloudflare Tunnel work.

**mTLS (add-on).** The server can require client certificates on 7443
(`NOTIBLE_MTLS=required`), issued per device from a small CA in the admin
panel and imported into Windows' store. Note: a TLS-terminating proxy or
Cloudflare must pass the client certificate through or verify it itself. This
is defence in depth for public exposure, not a default.

### 6.3 Default and recommendation

- **Out of the box: LAN only**, built-in self-signed TLS pinned through
  pairing, admin on the LAN only.
- **Recommended for "sync anywhere": Tailscale** (`tailscale serve`): no open
  ports, a real certificate, works behind CGNAT.
- Documented alternatives, in this order: Cloudflare Tunnel with Access;
  Caddy reverse proxy; built-in ACME; WireGuard; ZeroTier; Funnel.
- The server refuses to start listening on a public interface without TLS,
  or with onboarding not done, unless an explicit flag says a proxy handles
  it (`NOTIBLE_BEHIND_PROXY=1` plus `NOTIBLE_TRUSTED_PROXIES`).

### 6.4 Client consequence: a Core HTTP path with pinning

Today a plugin's `fetch()` runs in the app's webview. That rules out two
things:

- WebView2 rejects a self-signed certificate, so pinning is impossible from
  JavaScript;
- the app's CSP allows `https:` and localhost only, so a plain-HTTP LAN
  address cannot be reached either.

The server target therefore needs a **Core API that does the HTTP from Rust**
(reqwest, as `market_fetch` does). It must accept a pinned SHA-256 fingerprint
for self-signed servers, and send the device token from Credential Manager
without exposing it to other plugins. This is part of NO-378 and NO-383.

---

## 7. Users, devices and home network setup (flow)

1. Install the container (§9) or the LXC (§12) and open
   `https://homelab.local:7444` on the LAN. The browser warns about the
   self-signed cert once; the page shows the fingerprint to compare with the
   log.
2. Onboarding (§4.2): the setup code, then the owner account, TOTP and the
   recovery sheet.
3. In Notible, Settings → Sync → "Notible Server". The app finds the server
   over mDNS, or the user pastes the address. On the first device the app
   creates the E2E key and shows it once to save.
4. On the next device: in the app of the first device, "Add a device" shows a
   QR or code (§4.3), which the new device scans or pastes. Done.
5. Optional: Settings → Exposure in the admin panel walks through Tailscale or
   another way and runs a reachability check from the server's side.

---

## 8. Admin panel (GUI)

### 8.1 Feasibility and scope

Yes, and worth it: self-hosters judge a server by its panel. Scope for the
first release:

| Page | Contents |
|---|---|
| Status | version, uptime, storage used and free, last backup, connected devices in the last hour, warnings (cert expiring, backup failing, disk low, update available) |
| Users | add, disable, reset password, quota, TOTP status |
| Devices | per user: name, last seen, IP, app version; rename, revoke, "sign out all" |
| Pairing | create a code or QR for a user and vault, with a countdown |
| Tokens | API tokens: create (shown once), scopes, expiry, revoke |
| Storage | data and backup paths, usage per vault, retention (§3.7), "restore a previous snapshot of a device" |
| Backups | schedule, keep policy, target, run now, verify, restore (§9.3) |
| Exposure | current listeners, TLS mode and certificate, guided setup per way (§6), a reachability test |
| Settings | everything in §11, with the source of each value shown (file, env, panel) |
| Logs | live tail with filters, download; audit log separately |
| Updates | current and latest version, changelog link, migration preview, "back up then update" instructions (§11.3) |

Not in the panel: anything that reads notes (it cannot).

### 8.2 Stack

- Vite + React, the same build as the app. It reuses `src/core`'s UI kit
  (CoreSwitch, themed Select, Combobox, DatePicker and buttons) and tokens,
  following the app's rule: **no default browser controls**, every control is
  a themed custom one. Paper and Night themes follow the system.
- Built to static files and served by the server; a CSP of `default-src 'self'`.
- Its own port (7444), so a reverse proxy or tunnel exposes the sync API
  without the panel by default. The panel answers only from private ranges
  (RFC 1918, link-local, the Tailscale range `100.64.0.0/10`, loopback)
  unless `NOTIBLE_ADMIN_PUBLIC=1` is set (with TOTP required). CSRF
  protection: `SameSite=Strict` cookie, plus an `Origin` check.

Effort: medium to large. The pages are simple, but there are many; about as
much as the server itself.

### 8.3 A read-only web view of notes?

Possible only in the browser, client-side. The page would download the
sealed snapshots, ask for the E2E key, decrypt with WebCrypto and render with
Core's Markdown renderer (already JS). The server still sees nothing.

The cost is trust. The JavaScript comes from the server, so whoever controls
the server (or a proxy that injects code) could ship a page that sends the
key away. That is the same weakness every web-based E2E app has. For a server
you run yourself it is an acceptable opt-in; it is not acceptable as a
default.

Recommendation: **not in 1.3.** Revisit as an opt-in "web reader" card,
off by default and on a separate path.

---

## 9. Container, backups and updates

### 9.1 Image

- Base `node:24-bookworm-slim` (glibc, so `better-sqlite3` and argon2 use
  their prebuilt binaries), multi-stage build, production dependencies only,
  `tini` as PID 1.
- **Non-root:** user `notible` (uid 10001), read-only root filesystem,
  `cap_drop: [ALL]`, `no-new-privileges`. It writes only to `/data`,
  `/backups` and `/tmp` (tmpfs).
- **amd64 and arm64** via `docker buildx` (QEMU in CI); arm64 covers
  Raspberry Pi 4/5 and ARM NAS boxes.
- `HEALTHCHECK` calls `/health` over loopback.
- Logs: JSON lines to stdout (`docker logs`), with the level set in config.
  The panel reads a bounded in-memory ring plus rotated files under
  `/data/logs` (7 days by default).
- Published as `ghcr.io/prejas3/notible-server`. Tags: `1.0.0`, `1.0`, `1`,
  `latest`. Images are signed with cosign and carry an SBOM.

### 9.2 Compose example

```yaml
services:
  notible-server:
    image: ghcr.io/prejas3/notible-server:1.0
    restart: unless-stopped
    ports:
      - "7443:7443"   # sync API (LAN)
      - "7444:7444"   # admin panel (LAN only)
    volumes:
      - notible-data:/data
      - /mnt/backup-disk/notible:/backups
    environment:
      NOTIBLE_SERVER_NAME: homelab
    secrets:
      - notible_at_rest_key      # optional, §3.9
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

volumes:
  notible-data:

secrets:
  notible_at_rest_key:
    file: ./secrets/at-rest.key
```

The guide adds variants: one with `network_mode: host` for mDNS, one with a
Tailscale sidecar, one with cloudflared, and one with Caddy.

### 9.3 Backups

- **Scheduled** in the server: daily by default at 03:30 local time. Each
  backup is an SQLite online backup (consistent under load) plus the blob
  files, hard-linked when on the same filesystem so that unchanged blobs cost
  nothing.
- **Versioned:** keep 7 daily, 4 weekly, 6 monthly (configurable), with a
  manifest per backup (file list, SHA-256, server version, schema version).
- **Targets:** `/backups` (any mounted disk: a USB disk, a second volume, an
  SMB or NFS share mounted by the host), and later S3-compatible storage
  (§15). Backups contain ciphertext, metadata and hashes, no plaintext notes.
  They are still worth protecting, because the metadata in §3.8 is in them.
- **Verified:** after each backup the server re-reads the manifest and checks
  hashes. Weekly it does a **test restore** into a temporary directory, opens
  the database, checks the blob index and reports the result on the Status
  page.
- **Restore:** from the panel (stop the sync API, restore, start again) or
  the CLI (`notible-server backup restore <id>`). A restore never overwrites
  the current data without first saving it as another backup.
- **Proxmox Backup Server / volume copies** work as well (§12). The server
  documents a `notible-server backup prepare` hook that checkpoints the WAL,
  so a filesystem snapshot is consistent.
- **The E2E key is not in any server backup.** The guide says so in bold: a
  server backup without the key on a device or the recovery sheet is useless.

### 9.4 Upgrades and migrations

- Schema migrations are versioned and run at start in one transaction each.
  **Before any migration the server takes an automatic backup** and refuses
  to start if it cannot.
- Downgrades: a database with a newer schema makes an older server refuse to
  start with a clear message, rather than corrupt it. Rollback means
  restoring the pre-migration backup with the older image.
- The panel shows "update available" from GHCR's tag list or the existing
  update feed. **This check is off-able**, matching the privacy work (NO-407).
  The server never updates itself. The guide documents `docker compose pull`
  and warns against unattended updaters (Watchtower) for a data service.
- **Change history:** every settings change, upgrade and migration lands in
  the audit log with old and new values, and the panel shows it as a
  timeline.

### 9.5 Testing images

CI builds both architectures and runs the API test suite inside the amd64
image, plus a smoke test of the arm64 image under QEMU (§16.1).

### 9.6 Independent server releases

Notible Server starts public releases at 1.0.0. Its package manifest drives
the panel, discovery and server image tags. The earlier 0.1.0 lab image
remains a v1 compatibility fixture. Release a server only for server changes.
Server 1.5 can keep syncing with Notible 1.7 when their protocols overlap.
Mark security fixes as important and other updates as optional. Before each
app release run the [compatibility gate](../RELEASE_OPERATIONS.md#server-compatibility-gate).

---

## 10. Storage: disks, NAS and where things live

| What | Default | Can live on | Must not |
|---|---|---|---|
| Database (`notible-server.db`) | `/data` | a local disk or volume | **SMB or NFS** (SQLite locking) |
| Blobs | `/data/blobs` | a local disk, an extra volume, a USB disk, NFS (acceptable: write-once files) | — |
| Backups | `/backups` | a different physical disk, USB, NAS share, later S3 | the same disk as `/data` (warn) |
| Logs | `/data/logs` | anywhere | — |

- Paths are set in the config and the panel (Storage page), with a free-space
  check and a write test before a change is saved. Moving blobs to a new path
  is a guided copy, then verify, then switch.
- **Docker:** extra disks are bind mounts or named volumes. **Proxmox LXC:**
  mount points (`mp0: /mnt/usb-backup,mp=/backups`). Network shares are
  mounted on the Proxmox host and bound in, because an unprivileged LXC
  cannot mount NFS or SMB itself. **VM:** a second virtual disk, or an
  NFS or SMB mount inside the VM.
- The server warns on the Status page when the backup target sits on the same
  device as `/data`, or when free space is under 10 % or 2 GB.

---

## 11. Configuration and updates

### 11.1 Sources and precedence

The default comes first, then the config file (`/data/config.toml`), then
environment variables, then Docker secrets. A value set by env or secret is
**shown in the panel as locked** ("set by the environment"), so the panel never
silently fights the compose file. Everything else is editable in the panel,
which writes `config.toml` atomically and logs the change.

### 11.2 Settings (first release)

Server name; listeners and ports; TLS mode (self-signed, own cert, ACME with
its challenge and DNS provider, off behind proxy) and trusted proxies; admin
reachability; mDNS on or off; HTTP allowed (proxy on localhost only); limits
(§3.5); retention (§3.7); backup schedule, policy and target; log level and
retention; IP retention; update check on or off; at-rest encryption on or off
(it needs a secret); mTLS mode; session lengths; TOTP required for admins;
CORS (off: the client is not a browser).

### 11.3 Updates

See §9.4. The panel's Updates page shows the release notes and any migration
that will run, with the steps: "Back up now" → `docker compose pull && docker
compose up -d` → verify on the Status page.

---

## 12. Proxmox

| | LXC with Docker inside | VM with Docker | LXC running the server natively (no Docker) |
|---|---|---|---|
| Resources | ~150 MB RAM, shared kernel | ~1 GB RAM for the guest OS, 1 vCPU | ~100 MB RAM |
| Isolation | weakest (needs `nesting=1`, often `keyctl=1`) | strongest (own kernel) | shared kernel, no nested runtime |
| Proxmox's own advice | Docker in LXC is **discouraged**; overlayfs and AppArmor issues after upgrades | the supported way to run Docker | fine |
| Backups | vzdump snapshot to PBS, fast | vzdump/PBS with dirty bitmaps, incremental | as LXC |
| Disks | mount points; bind host-mounted NFS or SMB | a second virtual disk; NFS or SMB inside the guest | mount points |
| mDNS | works with host networking | works with host networking | works |
| Upgrade path | `docker compose pull` | `docker compose pull` | a script, Proxmox community-script style |

**Recommendation:** a **VM with Docker** for most people:

- Debian 13, 1 vCPU, 2 GB RAM, a 16 GB system disk plus a data disk;
- compose from §9.2;
- PBS backing up the VM, plus the server's own backups to another disk.

For a lighter footprint, offer a **native LXC** later through a community-
script style installer (§15). Do not recommend Docker inside LXC.

---

## 13. MCP and AI with a self-hosted server

The server never has the key, so **no process on the server can read notes**
unless the user deliberately gives one the key. The options, with the trust
each needs:

| Option | What an AI can do | Trust needed | Effort |
|---|---|---|---|
| **A. MCP on a device (today)** | Read and propose or apply edits through the desktop app's MCP server, with Protect from AI and Hide from AI (NO-404) | the device and the AI client the user connects | done |
| **B. Server-management MCP** | Read server status, devices, storage and backups; optionally revoke a device or run a backup. **No notes.** | an API token with `server:read` (or `server:admin`) | small |
| **C. Trusted agent container (opt-in)** | Read and write notes on the server host: an AI on the LAN, or a local model, works with notes while every laptop is off | **The host becomes a device that holds the key and the notes in plaintext.** Whoever controls that host or container can read everything. | large |
| **D. Local model** (Ollama / LM Studio) with A or C | Same as A or C, with no data leaving the LAN | as A or C; the model runs locally | small on top of A; part of C |

Details of C:

- It is a **separate container** (`notible-agent`), never the server. It is
  paired like any device and holds the E2E key in a Docker secret. It keeps
  a local SQLite copy of the vault and exposes MCP over streamable HTTP on the
  LAN, with an API token, plus Protect from AI and Hide from AI rules.
- It needs a headless sync client. The engine is JS (reusable), but
  `export` and `apply` live in Rust in `src-tauri/src/db.rs`. The agent needs
  either a Node port of that apply logic with the same tests, or a headless
  Rust binary built from `db.rs` without Tauri. The second option is safer
  (one implementation) and is the recommendation.
- With a local model: an `ollama` service in the same compose file; the agent
  offers it to MCP-capable clients, or runs simple jobs itself (summaries,
  tagging), all on the LAN.
- The panel and the docs state the trust in one sentence: "The agent can read
  all notes in this vault. Anyone who controls this server can too."

**Recommendation:** in 1.3, A stays the way to use AI with notes, D is
documented for A (a local model in LM Studio or Ollama talking to the
desktop's MCP server), and B ships with the server. C is a separate, later
card, after the headless sync client exists.

---

## 14. Plugins and the server

- **Plugin data syncs already:** `pluginData` records ride inside the E2E
  snapshot, so every plugin using `context.pluginData` syncs through any
  target with no server change.
- **No server-side plugins in 1.3.** Plugins run in the app. The server
  cannot run plugin logic on notes it cannot read, and executing third-party
  code on a server multiplies the attack surface.
- **Plugin install on the server: no.** A possible later feature is the
  server acting as a **private plugin mirror** for offline or LAN-only homes:
  the admin uploads a signed plugin zip, and devices install it from the
  server, with the same signature checks as the market. This belongs with
  NO-272 (offline plugin install).
- **Plugins with their own backend** (Teams) stay separate. Teams' server
  uses the same ciphertext-item model, so a later step could serve Teams
  spaces from the same container for self-hosters (new card, after 1.3).

---

## 15. Alternatives (what others do, and when each makes sense)

| Option | What it is | Pros | Cons | Verdict |
|---|---|---|---|---|
| **Hosted Notible Sync** (paid, E2E) | Same protocol, run by the project (like Obsidian Sync or Standard Notes) | zero setup; funds the project | operations, support, GDPR, payments | **Later.** The protocol here is the same, so the hosted service is "this server, run for you". |
| **Standalone binary or service** | The same server without Docker: Node SEA single file; a Windows service (WinSW) on an always-on PC; a systemd unit | for people without Docker | more packaging per OS | **Yes, cheap:** ship a Linux tarball and a Windows service wrapper after the image. |
| **One-click templates** | Proxmox community scripts (LXC), Unraid CA template, TrueNAS app, Synology Container Manager (compose), CasaOS and Umbrel app stores, Coolify, Railway, Fly.io | reach; each is a small file once compose exists | upkeep per catalog | **Yes, after 1.3:** compose first, then Unraid, TrueNAS, CasaOS and Proxmox script. PaaS (Railway, Fly) need a volume and TLS by the platform: document only. |
| **Peer-to-peer or LAN without a server** | Syncthing-style device-to-device, CRDT, WebRTC | no server at all | NAT traversal, discovery, both devices online at once; CRDT not needed with today's merge | **Covered mostly by the folder target plus Syncthing.** True P2P later, if ever. |
| **Existing storage as a target** | WebDAV (Nextcloud), S3 or MinIO | uses what people already run | WebDAV locking varies; S3 needs conditional writes (`If-None-Match`, now supported by AWS S3 and MinIO) | **Good next targets after the server:** WebDAV first (Nextcloud users), then S3. They fit §2's interface. |
| Business models | open-core; paid hosting; support or sponsorship | — | — | Keep the app and the server free and open source; earn from hosted sync and optional support later. Like Obsidian's model, but with the self-hosted server free. |

**Recommendation:** Docker image first (the request, and the base for every
template), then the folder target, the standalone service and the templates,
then WebDAV and S3. Hosted sync is a business decision for later; the
protocol keeps that door open.

Note for large workspaces: a whole-snapshot upload works up to the 256 MB
blob limit (and 100 MB behind Cloudflare's free plan). Chunked snapshots, or
per-object items as in Teams, are the follow-up once real users hit those
sizes.

---

## 16. Build plan (cards)

Order, with the existing cards adjusted:

1. **NO-378 Sync targets in the client.** The `SyncTarget` interface (§2.1)
   in the shared sync engine; the Drive target refactor with no behaviour
   change; the **folder target**, which needs a Core API: a user-picked folder
   with read and write inside it only. Also the **Core HTTP path with
   pinning** (§6.4), so plugins never hold a raw fetch to the server. Tests:
   the existing sync self-checks for all targets, and the `--shared` sandbox
   pair through the folder target.
2. **NO-379 The server core.** `services/notible-server`: the blob API,
   ownership rules, the change feed, retention, limits, idempotency, SQLite
   plus blobs, built-in TLS, health, logs, config precedence (§11.1) and the
   refusal of unsafe start-up. Its tests include "stored data is ciphertext
   only".
3. **NO-380 Accounts and access.** Onboarding with a setup code; owner and
   users; argon2id; TOTP and recovery codes; pairing codes; device and API
   tokens; rate limits and lockout; the audit log; the CLI reset. *(Edit: add
   users and the onboarding flow from the 17.12 decision.)*
4. **NO-381 Docker image.** As §9.1–9.2: multi-arch, non-root, read-only,
   healthcheck, GHCR, signed, SBOM, compose variants.
5. **New: Server backups and storage.** §9.3 and §10: schedule, keep policy,
   verify, weekly test restore, restore from panel and CLI, storage paths and
   moves, the WAL hook for PBS. *(Split out of NO-379, which is big enough.)*
6. **NO-383 App side.** Settings → Sync → Notible Server: mDNS discovery,
   address, pairing string and QR (key in the fragment), status, "Add a
   device", revoked-device handling, Cloudflare Access headers. *(Edit: add
   discovery and the pairing string.)*
7. **NO-382 Admin panel.** §8.1 pages, UI kit, port 7444, LAN-only by
   default. *(Edit: add Users, Backups, Storage, Exposure, Updates and change
   history; it may split into "panel core" and "panel: backups, storage,
   exposure".)*
8. **NO-384 Exposure guides.** One page per way in §6, with tested configs.
9. **NO-385 Automated tests.** §16.1: compose with the server and
   two sandboxes, security tests, and the arm64 smoke test.
10. **New: Server-management MCP (option B).** A small MCP surface on the
    server with API tokens; docs for a local model with the desktop MCP
    (option D).
11. **NO-386 Live test on Proxmox.** A VM per §12; every exposure way in §6;
    a backup and restore drill; an upgrade drill.
12. **NO-387 Release** with Notible 1.3.
13. **Later (new cards, not 1.3):**
    - the trusted agent container (option C), with a headless sync client
      from `db.rs`;
    - the web reader (§8.3);
    - WebDAV and S3 targets;
    - the standalone service and the one-click templates;
    - E2E key rotation (§4.9);
    - chunked snapshots;
    - a private plugin mirror (with NO-272);
    - Teams spaces on the same server.

### 16.1 Test plan

- **Automated (`docker compose`, CI and local):**
  - the server container;
  - two Notible sandboxes (docs/AGENT_SANDBOX.md) paired to it;
  - scenarios: a first pair, edits on both sides with a merge, a conflict
    copy, images, a revoke, a token rotation, a server restart in the middle
    of an upload, restore of an older snapshot from retention, a backup and
    restore round trip, an upgrade from the previous image with migration.
- **Security tests:**
  - every stored blob is ciphertext (an entropy check plus a search for known
    plaintext from the fixtures);
  - the ownership rules (device B cannot write `device-A.json`);
  - token scopes;
  - rate limits and lockout;
  - path-safety fuzzing of blob names;
  - oversized bodies;
  - the admin port refusing public IPs;
  - refusal of an unsafe start-up configuration;
  - CSRF on the panel;
  - the setup code being required.
- **arm64:** the image built and the API suite run under QEMU in CI.
- **Live (maintainer's Proxmox, NO-386):**
  - one pass per exposure way: LAN, Tailscale, Funnel, WireGuard,
    Cloudflare Tunnel with Access, Caddy, built-in ACME, IPv6;
  - for each: pair a device away from home (a phone hotspot), sync both ways,
    revoke, and check what a port scan from outside sees;
  - a backup and restore drill to an attached disk.

---

## 17. Decisions for the maintainer

| # | Decision | Recommendation |
|---|---|---|
| 1 | Server tech | **Node.js (TypeScript)**, SQLite plus a blob directory, in `services/notible-server`. |
| 2 | Default exposure | **LAN only**, built-in self-signed TLS pinned through pairing; **Tailscale** as the recommended way to sync from anywhere; Cloudflare Tunnel and Caddy documented. |
| 3 | GUI | **Yes.** An admin panel on its own LAN-only port, built with Notible's UI kit, with the §8.1 pages. **No** web view of notes in 1.3. |
| 4 | Accounts | **Owner plus users**, Home Assistant style: onboarding with a setup code from the log, TOTP optional (required for public admin access), devices paired by code or QR, with the E2E key passed device to device. |
| 5 | MCP and AI | **Desktop MCP stays the way AI works with notes** (option A), with a local model documented (D). **Server-management MCP ships in 1.3** (B). The trusted agent with the key (C) is a later, opt-in card, labelled with its trust cost. |
| 6 | Plugins | Plugin data syncs inside the snapshot; **no server-side plugins**; a private plugin mirror later with NO-272. |
| 7 | At-rest encryption on the server | Available, **off by default**; recommend disk encryption (LUKS or ZFS) instead. |
| 8 | Proxmox | **VM with Docker** as the documented setup; a native LXC script later. |
