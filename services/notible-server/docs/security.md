# Security and recovery model

## Boundaries

The device encrypts and authenticates a workspace snapshot or media **before upload**. Keep the workspace key on paired devices. The service treats the request as opaque bytes. It cannot prove a client encrypted them. A misconfigured client could upload plaintext. The scripted HTTPS test checks a real encrypted fixture for round-trip integrity, byte equality on disk, entropy and absence of known plaintext and key bytes. Entropy is a diagnostic only.

The server sees vault and device IDs, object names, sizes, SHA-256 digests, revision history, usage timing, network peers and bearer tokens in transit at the TLS endpoint. Deduplication reveals identical payloads within one installation. Do not put titles, user filenames or secret material in IDs, lease names, idempotency keys or server names. The normal request logger records time, event, method and status. It omits paths, headers, IP addresses, bodies and credentials. Check proxy logging separately.

The authentication adapter is trusted. A stolen token can read the entire vault's ciphertext, replace or delete its own snapshot and create new media. It cannot mutate another device's snapshot or replace existing media. A stolen device with the workspace key is a different threat. Revoking a token cannot retract copies already downloaded. Rate limits are in-process and reset on restart. A reverse proxy should limit concurrent connections, body times and unauthenticated traffic. Never expose a development adapter.

## Durable writes

Use a private local data path. SQLite uses [WAL](https://sqlite.org/wal.html) with FULL synchronization. Keep the database and writer lock off network shares. The lock prevents a second writer using this directory. The schema version is SQLite user_version. Each migration runs inside a transaction.

An upload streams to a unique temporary file in `blobs/`. The server verifies length and optional digest, synchronizes the staged file and rechecks authorization. A synchronous transaction checks the expected revision, lease, retry key and quotas. A new file is renamed to `blobs/ab/cd/<sha256>` before the metadata commit. Identical ciphertext reuses the indexed file. A crash before commit can leave an orphan. Startup removes abandoned staging files and unindexed digest paths. Do not put unrelated files inside the blob tree.

The live head, change event, vault counters, idempotency result and prior revision are changed together. The server never uses the client's name as a disk path. Reserve space for history, SQLite journals, concurrent uploads and filesystem overhead in addition to the live quota.

## Optional second encryption layer

Prefer volume encryption covering metadata, logs and other operational files. If the storage platform cannot provide that, enable `atRest` before first startup. Generate an independent random key outside the data volume, for example in a private secret directory with a restrictive umask.

```sh
umask 077
node -e "require('node:fs').writeFileSync('storage.key',require('node:crypto').randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})"
```

Mount this file read-only. Configure `atRestKeyFile` to point to it. Never reuse the workspace key. The server derives a per-file key with HKDF-SHA256, a random 32-byte salt and a format label. Each 64 KiB chunk uses AES-256-GCM with its own 96-bit index nonce and 16-byte tag. A range read verifies each touched chunk before releasing its bytes using [Node crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html). The implementation does not protect against a compromised running service or malicious changes to the metadata database.

The volume records the mode and a key check value. A mismatch prevents startup. Do not change the mode or replace a key on a populated volume. Keep a separate protected copy of the key. Losing it requires rebuilding the server copy from devices that still hold the data.

## Retention and rollback

Replaced and deleted snapshots remain available for the configured number of days **from replacement or deletion**, subject to the per-name revision cap. The default is 30 days and 50 previous versions. Feed retention is time-based. Pruning runs on startup and hourly. Physical cleanup can lag logical retirement. Shared files survive until the last reference disappears.

Rollback is a trusted storage operation. There is deliberately no device HTTP endpoint for browsing or restoring history. Stop the service and use the same configuration and OS account. After independently verifying the vault, snapshot name and desired revision, an operator can use a local script like this from the package root.

```js
import { config } from "./src/config.ts"
import { Store } from "./src/store.ts"
const store = new Store(config())
try {
  const vault = "demo", name = "device-A.json"
  console.table(store.all(
    "SELECT revision,mtime,retired,size FROM history WHERE vault=? AND name=? ORDER BY seq DESC",
    vault, name
  ))
  // Only after selecting and verifying a revision, run the following call.
  // console.log(store.restore(vault, name, "chosen-revision-uuid"))
} finally {
  store.close()
}
```

The restore creates a fresh revision and change event pointing to the selected ciphertext. Devices decrypt it normally after reconnecting. Coordinate the original writer to prevent an immediate replacement. Rapid repeated writes can exhaust the history cap. Retention does not protect against loss of the data directory. Backups and an authenticated administrative UI are separate components.
