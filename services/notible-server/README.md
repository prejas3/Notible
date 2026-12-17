# Notible Server

A standalone Node.js and TypeScript service for synchronizing **client-encrypted** Notible workspaces. Devices send encrypted snapshots and media over HTTPS. The server indexes opaque bytes, enforces one writer per snapshot, and tells other devices what changed. A rollback copies an older reference without using the workspace key.

This package implements protocol v1. It is the storage and transport component. Account setup, pairing policy and token storage belong to the separate authentication component. **Without completed onboarding and a trusted authentication adapter the normal entry point refuses to listen.** There is no default login, admin panel or backup service here.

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

Run `npm start` with an authentication adapter for a persistent instance. See [installation](docs/install.md) for a local exercise and the adapter contract. Node runs the TypeScript directly. The package has its own lockfile and MIT license and can be copied without the monorepo or its dependencies.

## Operator and client guides

- [Installation and lifecycle](docs/install.md)
- [Configuration and HTTPS](docs/configuration.md)
- [HTTP API and client examples](docs/api.md)
- [Security, storage, and recovery](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)

For development, change the protocol handler in `src/server.ts`, storage transactions in `src/store.ts`, streaming in `src/files.ts` and certificates in `src/tls.ts`. Keep tests independent of real credentials. Run `npm audit` after dependency changes. Certificate issuance tests inject a local issuer and DNS tests use a mock HTTP transport. Live ACME issuance requires a domain under your control.
