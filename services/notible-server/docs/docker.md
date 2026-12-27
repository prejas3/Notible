# Running the server with Docker

The image `ghcr.io/prejas3/notible-server` runs the same server as [the plain Node install](install.md). It is built for **amd64 and arm64** (a Raspberry Pi 4/5, an ARM NAS). Use this guide for any Docker host. For Proxmox, also read [Proxmox](proxmox.md).

- [What is in the image](#what-is-in-the-image)
- [Quick start on a LAN](#quick-start-on-a-lan)
- [Choose a variant](#choose-a-variant)
- [Exposure and the bind address](#exposure-and-the-bind-address)
- [Client addresses and Docker's userland proxy](#client-addresses-and-dockers-userland-proxy)
- [Settings and secrets](#settings-and-secrets)
- [Certificates](#certificates)
- [Backups and the data volume](#backups-and-the-data-volume)
- [Upgrade and roll back](#upgrade-and-roll-back)
- [Command line inside the container](#command-line-inside-the-container)
- [Verify an image](#verify-an-image)
- [Build it yourself](#build-it-yourself)
- [Troubleshooting](#troubleshooting)

## What is in the image

| | |
|---|---|
| Base | `node:24.24.0-trixie-slim` (Debian 13), pinned by digest. The server needs Node's built-in `node:sqlite` and TypeScript type stripping, stable from Node 24.16. Node is not upgraded behind your back: a new Node comes with a new image release. |
| Process | `tini` as PID 1, then `node /app/src/main.ts`. SIGTERM (`docker stop`) drains connections and closes SQLite cleanly. Allow 30 s (`stop_grace_period`). |
| User | `notible`, uid and gid **10001**. Never root. |
| Filesystem | The app in `/app` is owned by root and read-only to the service. The server writes only to `/data`, `/backups` and `/tmp`. Run it with `read_only: true` and a tmpfs on `/tmp`. |
| Volumes | `/data` (database, blobs, TLS material, config), `/backups` (scheduled backups). |
| Ports | 7443 sync API, 7444 admin panel. |
| Health | `HEALTHCHECK` runs `node /app/src/healthcheck.ts`, which asks the server's own `/health` over loopback. Healthy means SQLite is writable and the disk floor is met. |
| Not included | npm, npx, corepack, yarn, a shell login, any secret, any default password, test files, docs. |
| Labels | OCI labels with version, git revision, build time, source and license. |

The image is signed with cosign (keyless, GitHub OIDC) and carries an SBOM and build provenance. See [Verify an image](#verify-an-image).

## Quick start on a LAN

You need a Linux host with Docker Engine and the compose plugin, and a second disk or a NAS share for backups.

```sh
mkdir notible && cd notible
curl -LO https://raw.githubusercontent.com/prejas3/notible-server/main/deploy/compose.yaml
curl -L -o .env https://raw.githubusercontent.com/prejas3/notible-server/main/deploy/.env.example
```

Edit `.env`:

- `HOST_IP`: the host's LAN address, e.g. `192.168.1.10`. Give the host a DHCP reservation so it stays the same.
- `NOTIBLE_DOMAIN`: the address or LAN name devices will use. It goes into the server's certificate.
- `BACKUP_PATH`: a folder on another disk or a mounted NAS share.

The backup folder must be writable by uid 10001:

```sh
sudo mkdir -p /mnt/backup-disk/notible
sudo chown 10001:10001 /mnt/backup-disk/notible
sudo chmod 700 /mnt/backup-disk/notible
```

Start it and read the log:

```sh
docker compose up -d
docker compose logs notible-server
```

The log shows a `listening` event with the certificate's **SHA-256 fingerprint** and a one-time **setup code**. Keep this output private. Then, from a computer on the same network:

1. Open `https://HOST_IP:7444/`, compare the fingerprint the browser shows with the one in the log, and accept it.
2. Enter the setup code, choose a username and a strong password, and store the ten recovery codes.
3. In Notible, open Settings → Sync, choose **No, this is the first**, then **Own server**. Type `https://HOST_IP:7443` and a code from the panel's **Add a device** page, and check that the fingerprint matches.

`docker compose ps` shows `healthy` once the server is ready.

To create the owner without the browser step, for example in automation, mount a password file and set `NOTIBLE_ADMIN_PASSWORD_FILE` (and optionally `NOTIBLE_ADMIN_USERNAME`, default `owner`) for the first start. See [accounts](accounts.md).

## Choose a variant

All variants are in [`deploy/`](../deploy). Each reads the same `.env`.

| File | Reach | TLS | Discovery by name | Notes |
|---|---|---|---|---|
| `compose.yaml` | LAN | the server's own self-signed certificate, pinned by devices | no | The default. Bridge network, ports published on `HOST_IP` only. |
| `compose.host-network.yaml` | LAN | own self-signed, pinned | **yes** (mDNS) | Linux only. The server binds `HOST_IP` directly. |
| `compose.caddy.yaml` | internet | Let's Encrypt through Caddy | no | Needs a public DNS name and ports 80/443 open. Set ADMIN_OPERATOR_IP to the private operator workstation address for Caddy admin. |
| `compose.cloudflared.yaml` | internet, no open port | Cloudflare | no | A Cloudflare Tunnel. Optional Cloudflare Access service token, which Notible supports. Admin stays on the LAN. |
| `compose.tailscale.yaml` | your tailnet | own self-signed, pinned | no | A Tailscale sidecar. Nothing is published on the LAN. Admin binds only inside the shared namespace. See [private access](self-host/tailscale.md). |

Start a variant with `docker compose -f compose.caddy.yaml up -d` (or rename it to `compose.yaml`). Put `Caddyfile` or `Caddyfile.admin` next to it when the variant uses one.

**mDNS** (Notible lists the server under "Servers on this network") works only with `compose.host-network.yaml`. Multicast does not cross Docker's bridge, so the other variants set `NOTIBLE_MDNS=false`. Devices then enter the address by hand or scan the pairing QR code.

## Exposure and the bind address

Outside a container the server binds `127.0.0.1` by default and refuses a wildcard address before onboarding, so a fresh server is never exposed by accident. Inside a container, `127.0.0.1` would be unreachable from the host, so the image sets:

```text
NOTIBLE_HOST=0.0.0.0
NOTIBLE_ADMIN_HOST=0.0.0.0
NOTIBLE_CONTAINER=true
```

`NOTIBLE_CONTAINER=true` is **container mode**. It allows a wildcard bind for both listeners, including before onboarding, because inside a container the wildcard only covers the container's own network namespace. **Who can reach the server is decided by how you publish the ports.** That is why every example publishes on `HOST_IP` (a LAN address) and never on `0.0.0.0`:

```yaml
ports:
  - "192.168.1.10:7443:7443"   # reachable from the LAN only
  - "192.168.1.10:7444:7444"   # admin: LAN only, never forward it on your router
```

What stays the same in container mode:

- The admin panel still answers **LAN client addresses only** (private, loopback, link-local, unique-local, Tailscale 100.64.0.0/10). This is checked for each request.
- Plain HTTP (`NOTIBLE_TLS=off`) still needs a trusted reverse proxy (`NOTIBLE_BEHIND_PROXY` and `NOTIBLE_TRUSTED_PROXIES`), as in the Caddy and Cloudflare variants.
- A specific address still works: the host-network variant binds `HOST_IP` instead of a wildcard.

Do not set `NOTIBLE_CONTAINER=true` outside a container.

## Client addresses and Docker's userland proxy

The server uses each client's address for rate limits, the device list, the audit log and the admin panel's LAN-only rule. Docker can hide that address:

- With the **default iptables NAT** for published IPv4 ports, the container sees the real client address. This is what you want.
- When traffic goes through Docker's **userland proxy** (`docker-proxy`), every client appears as the bridge gateway, e.g. `172.18.0.1`. That happens when iptables is disabled for Docker, for connections to a published port from the host itself, and for IPv6 clients reaching an IPv4-only container.

Behind the userland proxy all clients share one rate-limit bucket, the device list shows one address for everyone, and the admin panel treats everyone as local because the gateway is a private address. The last point is why the admin port must only ever be published on a LAN address.

Recommended:

1. Keep Docker's iptables management on (the default).
2. Turn the userland proxy off in `/etc/docker/daemon.json`, then `sudo systemctl restart docker`:

   ```json
   { "userland-proxy": false }
   ```

3. Check: connect a device, then look at Devices in the server panel. It should show the device's LAN address, not `172.x.y.1`.

The Caddy and Cloudflare variants are not affected: the proxy reports the client address in `X-Forwarded-For`, and the server trusts that header only from the proxy's fixed address on a private network.

## Settings and secrets

Every setting in [configuration](configuration.md) is read at start from, in order of precedence:

1. a secret file `/run/secrets/notible_<setting>`, e.g. `/run/secrets/notible_port`;
2. an environment variable `NOTIBLE_<SETTING>`, e.g. `NOTIBLE_BACKUP_TIME=02:00`;
3. `/data/config.toml`, which the admin panel writes;
4. the default.

A setting given by a secret or the environment is shown as locked in the panel. The image sets only `NOTIBLE_HOST`, `NOTIBLE_ADMIN_HOST`, `NOTIBLE_CONTAINER` and `NOTIBLE_DATA=/data`. Nothing secret is in the image or its layers.

Settings that hold **key material take a path**, so pass the file as a Docker secret and point the setting at it:

```yaml
services:
  notible-server:
    environment:
      NOTIBLE_AT_REST: "true"
      NOTIBLE_AT_REST_KEY_FILE: /run/secrets/at_rest_key
    secrets: [at_rest_key]
secrets:
  at_rest_key:
    file: ./secrets/at-rest.key
```

```sh
mkdir -p secrets
openssl rand -hex 32 > secrets/at-rest.key
sudo chown 10001:10001 secrets/at-rest.key && sudo chmod 400 secrets/at-rest.key
```

Compose mounts file secrets with the host file's owner and mode, so the file must be readable by uid 10001. The same applies to `NOTIBLE_ADMIN_PASSWORD_FILE`, `NOTIBLE_DNS_TOKEN_FILE`, and `NOTIBLE_CERT_FILE` / `NOTIBLE_KEY_FILE`.

Decide on at-rest encryption **before the first start**. Turning it on or off later makes the server refuse to start with `Storage mode or key mismatch`. Keep a copy of the key outside the server: backups of an encrypted server are useless without it. **The encryption key of your notes is never on the server** and is not in any server backup.

## Certificates

- **Self-signed (default).** Generated in `/data/tls` on first start and valid for 20 years, because devices pin its fingerprint. It changes only if `NOTIBLE_DOMAIN` changes or `/data/tls` is lost, and then every device must connect again. Set `NOTIBLE_DOMAIN` before the first start.
- **Own certificate** (`NOTIBLE_TLS=own`, `NOTIBLE_CERT_FILE`, `NOTIBLE_KEY_FILE`), e.g. from a NAS or certbot on the host. Mount both files read-only. The server **reloads them without a restart**: it checks the files every minute and loads a changed pair. A half-written pair (new certificate, old key) is refused and the old one keeps serving until the pair matches. To reload at once after a renewal, run `docker compose kill -s HUP notible-server`. The log shows `certificate_reloaded` or `certificate_reload_failed`. Devices that pinned the old fingerprint ask to confirm the new one unless the certificate is publicly trusted.
- **ACME in the server** (`NOTIBLE_TLS=acme`) needs port 80 or a DNS token. Behind Docker, prefer the Caddy variant.
- **Behind Caddy or Cloudflare** the server speaks HTTP on a private network and the proxy handles certificates.

## Backups and the data volume

`/data` holds the SQLite database, the encrypted blobs, the TLS material and `config.toml`. Keep it on **local storage** (a named volume or a local disk). SQLite must not live on SMB or NFS: the server refuses to start there.

`/backups` receives the scheduled backups (daily at 03:30 by default, 7 daily, 4 weekly and 6 monthly kept, each verified, with a weekly test restore). Point it at a different disk or a NAS share. It is a volume in the image, so without a mount the backups land in an anonymous Docker volume on the same disk. That works, but it is not a real backup. See [backups and storage](backups.md) for restore, verification and moving storage.

For a host-level snapshot (Proxmox Backup Server, LVM or ZFS snapshots, `restic` of the volume), first run

```sh
docker compose exec notible-server notible-server backup prepare
```

which checkpoints the SQLite WAL so the snapshot is consistent.

## Upgrade and roll back

### How upgrades work

1. On start the server opens the database and compares its schema version with its own.
2. If the database is older, the server first writes a consistent copy of it to `/data/pre-migration/schema-<old>-to-<new>-<time>.db`, then runs each migration in its own transaction. If the copy cannot be written, the server **refuses to start** rather than migrate without a way back. It keeps the three newest copies.
3. If the database is newer than the server (you started an older image on newer data), the server refuses to start with `startup_failed` and `detail: "Newer schema"`. It never changes a newer database.

**Never start a server from a raw pre-migration database copy.** It contains old credentials and may reference blobs that retention or storage reclamation has removed. Keep these diagnostic copies private. A rollback requires a verified full backup.

### Upgrade

Pause client writes and administrative changes. Before changing the image, record the exact running image tag or digest and save the configuration, TLS material and storage key securely. Use the current image to create a manual backup on separate storage. Record its ID and run a test restore.

```sh
docker compose exec notible-server notible-server backup create
BACKUP_ID=replace-with-the-returned-id
docker compose exec notible-server notible-server backup test "$BACKUP_ID"
```

**Stop if either command fails.** Keep this manual backup intact throughout the rollback window. Scheduled retention leaves it alone. Protect it against modification. Its database and blobs are independent of live storage.

Pin the new release in `.env` (for example `NOTIBLE_IMAGE=ghcr.io/prejas3/notible-server:1.0.1`), read the release notes, then run:

```sh
docker compose pull
docker compose up -d
docker compose logs -f notible-server
```

The first public server release is `1.0.0`. Tag `1.0` follows server patches, `1` follows stable server releases in that major, and `latest` follows the stable line. Use an exact tag or digest for controlled upgrades. App updates do not require new server images. Compatibility depends on the [protocol and capabilities](api.md). See [server releases](releases.md) for the support window and security notices.

Do not use unattended updaters such as Watchtower for a data service. Upgrade when you can watch the first start.

### Roll back one version

If the schema is unchanged and the previous release supports the current data, restart with the previous image and keep the live database, including current revocations. Otherwise use the following offline procedure.

1. Block client and admin traffic. Stop the upgraded server with `docker compose stop notible-server`. Preserve its volume and any external blob storage. Changes since the backup need separate reconciliation.
2. Pin the **exact previous image** in `.env`. In the Compose file change the server mount from `notible-data:/data` to a new named volume such as `rollback-data:/data` and add `rollback-data:` under top-level `volumes`. Keep the old volume declared. Use an empty blob destination and mount the original backup directory. Restore the previous configuration, TLS files and encryption key separately. Never copy database files or WAL files.
3. With the recorded backup ID, run the previous image offline. This requires an image supporting `backup rollback`. For older builds without that command follow the [fresh-volume restore procedure](backups.md) with the verified backup and confirm credential invalidation before opening access.

```sh
docker compose run --rm --no-deps --entrypoint notible-server notible-server backup rollback "${BACKUP_ID:?set the recorded backup ID}"
```

4. **Only after success**, confirm the returned ID matches and run `docker compose up -d notible-server` with the new volume still configured. On failure keep traffic blocked, correct the cause and retry with another fresh volume. The command checks the manual backup version, schema, storage key and blob hashes before activating the restored data. It revokes all devices and bearer tokens in the restore transaction and drops sessions and pairing codes.
5. Keep access restricted to the operator while reviewing restored accounts, passwords, MFA and recovery codes. Reapply later account removals and security changes. Reopen access, pair authorized devices again and issue new API tokens. Keep the upgraded volume until data has been reconciled.

## Command line inside the container

The image installs the CLI as `notible-server`:

```sh
docker compose exec notible-server notible-server status
docker compose exec notible-server notible-server device pair VAULT_ID
docker compose exec notible-server notible-server backup list
```

All commands are in [accounts](accounts.md) and [backups](backups.md). Shell access to the container is management access to the server.

## Verify an image

```sh
cosign verify ghcr.io/prejas3/notible-server:1.0.0 \
  --certificate-identity-regexp '^https://github.com/prejas3/notible-server/\.github/workflows/container\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com

docker buildx imagetools inspect ghcr.io/prejas3/notible-server:1.0.0 --format '{{ json .SBOM }}'
```

## Build it yourself

From the server package directory:

```sh
docker build -t notible-server:local .
# Both architectures (needs buildx and QEMU, or an arm64 builder):
docker buildx build --platform linux/amd64,linux/arm64 -t notible-server:local .
```

Then set `NOTIBLE_IMAGE=notible-server:local` in `.env`. Only `package.json`, `package-lock.json`, `LICENSE` and `src/` enter the build context; see `.dockerignore`.

To smoke-test a running image, start it with a password file and run the test from the package directory:

```sh
node test/smoke.ts https://127.0.0.1:7443 -- docker exec <container>
```

### Updating Node

`NODE_VERSION` and `NODE_DIGEST` at the top of the `Dockerfile` pin Node. To move to a newer 24.x release, update both together (the digest of the multi-architecture `node:<version>-trixie-slim` index), run the tests, and release a new image. Do not use a floating `node:24` tag.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `startup_failed`, `detail: "EACCES"` | `/data` or `/backups` is not writable by uid 10001. `chown 10001:10001` the bind-mounted folder. Named volumes are prepared by the image. |
| `startup_failed`, `detail: "Newer schema"` | An older image on data from a newer one. Use the newer image, or [roll back](#roll-back-one-version). |
| `startup_failed`, `detail: "Pre-migration backup failed"` | The upgrade could not copy the database first (disk full, permissions). Free space in `/data` and start again. Nothing was migrated. |
| `startup_failed`, `detail: "Storage mode or key mismatch"` | At-rest encryption or its key differs from the first start. Restore the original key file. |
| `Onboarding required on a LAN interface` | A specific `NOTIBLE_HOST` that is not a LAN address. Use the LAN address or remove the override. |
| Container `unhealthy` | `docker inspect --format '{{json .State.Health}}' <container>`. Usually a full disk (below `freeBytes`) or an unwritable `/data`. |
| Every device shows the same `172.x.y.1` address | Docker's userland proxy: see [above](#client-addresses-and-dockers-userland-proxy). |
| Notible does not list the server under "Servers on this network" | Only the host-network variant answers mDNS. Enter the address by hand. |
| Admin panel says `LAN only` | You are not on a LAN or tailnet address, or a proxy hides your address. |
