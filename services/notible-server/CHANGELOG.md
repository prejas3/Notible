# Changelog

Notible Server has its own version numbers, independent of the Notible app. See [releases](docs/releases.md) for the compatibility policy.

## 1.0.0

First public release. Protocol v1.

- Stores client-encrypted Notible workspaces. Devices send encrypted snapshots and media over HTTPS, and the server never receives the workspace key.
- One writer per snapshot, a change feed that tells other devices what changed within seconds, and rollback to an older snapshot without the key.
- Owner panel on a separate management port: guided setup, accounts, two-factor sign-in with recovery codes, devices and pairing codes, audit log, storage, and update checks that mark security releases.
- Pairing by code with a pinned certificate fingerprint, mDNS discovery on the local network, and device invitations for Notible 1.3 and later (`device-invite` in `/v1/info`).
- Scheduled and verified backups, restore drills, and blob garbage collection.
- Guides for Docker, Proxmox, LAN, Tailscale, WireGuard, ZeroTier, Cloudflare Tunnel and Access, Caddy, nginx, Traefik, mTLS and moving an existing workspace to your own server.
- Management over MCP for local AI clients, with a scoped token and an audit log.
- Container image for amd64 and arm64 on GHCR, signed with cosign, with an SBOM and provenance. The application is MIT licensed; the Debian base keeps its packages' own licences (see docs/releases.md).
