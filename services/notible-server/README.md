# Notible Server

A standalone Node.js and TypeScript service for synchronizing **client-encrypted** Notible workspaces. Devices send encrypted snapshots and media over HTTPS. The server indexes opaque bytes, enforces one writer per snapshot, and tells other devices what changed. A rollback copies an older reference without using the encryption key.

Notible Server has [independent releases](docs/releases.md) starting at 1.0.0. This package implements protocol v1 and built-in accounts. The default HTTPS listeners use loopback ports 7443 for sync and 7444 for management. Before setup only health and server information are public on the sync port. See [accounts, pairing and recovery](docs/accounts.md) for credential handling and the local CLI.

Already using Notible? Follow [Moving an existing Notible to your own server](docs/self-host/moving.md) before switching devices.

## Try it locally

Use Node.js 24.16 or later in the 24.x line and npm. From this directory run

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run demo
npm run load
```

The demo creates a temporary profile, starts an HTTPS listener on an automatically selected loopback port and pins its certificate. A fictional device encrypts a document locally, uploads and downloads it, checks the decrypted result and inspects the data directory for plaintext and key leakage. The load test uploads 3,000 unique 1 KiB objects with ten concurrent writers, walks the paged listing and drains the feed. Both stop their listener and remove their own temporary directory. They need no account, public port or remote test service.

Follow [installation](docs/install.md) to start and provision a persistent instance. Node runs the TypeScript directly. The package has its own lockfile and MIT license and can be copied without the monorepo or its dependencies.

## Operator and client guides

- [Choose a private or public connection, configure TLS and verify exposure](docs/self-host/README.md)
- [Local AI with Ollama or LM Studio and server management over MCP](docs/mcp.md)
- [Backups, storage, and disaster recovery](docs/backups.md)
- [Installation and lifecycle](docs/install.md)
- [Running with Docker: variants, upgrade and rollback](docs/docker.md)
- [Running on Proxmox VE](docs/proxmox.md)
- [Configuration and HTTPS](docs/configuration.md)
- [HTTP API and client examples](docs/api.md)
- [Security, storage, and recovery](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)

For development, change the protocol handler in `src/server.ts`, storage transactions in `src/store.ts`, streaming in `src/files.ts` and certificates in `src/tls.ts`. Keep tests independent of real credentials. Run `npm audit` after dependency changes. Certificate issuance tests inject a local issuer and DNS tests use a mock HTTP transport. Live ACME issuance requires a domain under your control.
