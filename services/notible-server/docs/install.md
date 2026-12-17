# Installation and lifecycle

This page installs the server directly with Node.js. For the container image see [Docker](docker.md), and for a Proxmox VM [Proxmox](proxmox.md).

## Start a private instance

1. Copy the complete package, including `package-lock.json`, to a dedicated directory. Use Node.js 24.16+ and `npm ci --ignore-scripts`. A deployment that omits test tools can use `npm ci --omit=dev --ignore-scripts`.
2. Run as a dedicated, unprivileged user. Create a private, persistent data directory on local storage. Grant that user access to the data directory and read access to its separate secret files. Keep the application read-only to the service.
3. Set `NOTIBLE_DATA` to the absolute data directory. It defaults to `/data`. Decide about optional volume encryption before creating the database. See [configuration](configuration.md).
4. With the defaults, run `npm start`. The first launch generates a self-signed certificate for localhost. Verify the SHA-256 fingerprint in the listening event before accepting the certificate in a browser. Keep the console private because it displays a one-time setup code.
5. On the same machine open `https://localhost:7444/`. Enter the setup code, username and password. Save the ten recovery codes once. Write down the vault ID. Use the [accounts guide](accounts.md) for pairing or enabling two-factor login.
6. Verify `GET https://localhost:7443/health` and `GET https://localhost:7443/v1/info`. Readiness means SQLite is writable and disk space meets the configured floor. Check `onboarded` separately. Before setup, all other sync routes return 503.

To reach the setup page from another LAN device, set both `host` and `adminHost` to the machine's specific private IP and `domain` to its stable LAN DNS name or IP before starting. Avoid wildcard addresses at setup. Do not publish the management port. A reverse proxy must follow the [trusted proxy rules](configuration.md). The setup page is available only until an owner exists. The [backup and storage panel](backups.md) then opens at the same address. Other administration uses the API or local CLI.

For unattended initialization, use a password file or `admin set-password` as described in [accounts](accounts.md). There is no default password. Older test adapters and `NOTIBLE_AUTH_MODULE` are no longer loaded by the process. Databases from the transport-only prototype retain their blob index, but test credentials and unassigned vaults do not automatically become accessible to the first owner.

## Operation

Run one service per data directory. The CLI can connect to the same SQLite database while the server runs. On startup the service holds an exclusive writer lock, applies numbered migrations, checks the volume key marker and removes abandoned staging files. Before migrating an existing database the service writes a consistent copy to `pre-migration/` in the data directory (the newest three are kept) and refuses to start if it cannot. Migration errors or a newer schema stop startup. Rolling back one version means putting that copy back, as described in [Docker, upgrade and roll back](docker.md#upgrade-and-roll-back); the steps are the same without Docker. Keep secrets separate.

SIGINT and SIGTERM stop new work and wake long polls. The service allows ten seconds for open HTTP connections, then closes remaining sockets, waits for handlers and any certificate renewal, and closes SQLite. Allow extra time for an ACME order. Request logs are JSON lines on stdout. Startup errors go to stderr. Limit access and configure rotation in the supervisor. Restarting before setup invalidates the previous code.
