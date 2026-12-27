# Connecting to Notible Server

**Start on the LAN with the pinned self-signed certificate. For remote devices use Tailscale Serve.** Neither needs router forwarding. Use a public service only when your clients cannot join a private network. Keep administration on a separate private address.

| Guide | Who reaches sync and main trust boundary | Effort | Behind CGNAT | Own domain | Typical cost |
| --- | --- | --- | --- | --- | --- |
| [LAN](lan.md) | Local clients, verified pin | Low | Yes, local only | No | Included |
| [Tailscale Serve](tailscale.md) | Authorized tailnet members | Low | Yes | No | Personal tier or plan |
| [Funnel](funnel.md) | Entire Internet, public HTTPS | Low | Yes | No | Plan and bandwidth limits |
| [WireGuard](wireguard.md) | Holders of allowed peer keys | Medium | Needs reachable endpoint | No | Host or relay |
| [ZeroTier](zerotier.md) | Authorized overlay members | Medium | Usually | No | Free tier or plan |
| [Cloudflare Tunnel and Access](cloudflare.md) | Edge provider terminates public TLS | Medium | Yes | Yes | Domain and plan |
| [Caddy](caddy.md) | Public HTTPS, automated renewal | Medium | No inbound IPv4 | Yes for public TLS | Domain |
| [Traefik](traefik.md) | Public HTTPS, container metadata access | Medium | No inbound IPv4 | Yes | Domain |
| [Nginx Proxy Manager](npm.md) | Public HTTPS plus private GUI | Medium | No inbound IPv4 | Yes | Domain |
| [nginx and certbot](nginx.md) | Public HTTPS, operator maintains renewals | Higher | No inbound IPv4 | Yes | Domain |
| [Built-in TLS](tls.md) | Pinned, operator-issued or ACME | Varies | Private or DNS proof only | For ACME | Domain if public |
| [Router, DDNS and IPv6](router.md) | Public listener, firewall critical | Higher | Public IPv6 can work | Optional | ISP and DNS |
| [mTLS](mtls.md) | Client certificate plus device authentication | Higher | Depends on route | DNS name in sample | PKI maintenance |
| [Admin isolation](admin.md) | Operator LAN or tailnet only | Medium | Yes | No | Included |

CGNAT blocks unsolicited inbound IPv4. A DNS challenge proves control of a name but creates no route. Costs exclude the host, storage and connectivity.

If you already have notes, start with [Moving an existing Notible to your own server](moving.md). Keep your current workspace and switch one device at a time.

## Ports and protocol

Sync uses HTTPS on TCP 7443 directly or 443 through most proxies. Funnel uses 8443 in these examples. The operator panel uses separate TCP 7444. Open only the selected guide's ports. Keep all other routes closed, including IPv6.

## TLS

Use [a verified pin](lan.md) for private addresses. Use the exact certificate hostname for public service. The proxy terminates TLS where indicated. Never send bearer credentials over public cleartext HTTP.

## Secrets

Keep passwords, provider tokens and key files outside version control. Follow [the generation page](secrets.md) before first boot.

## Hardening checklist

- [ ] Secure the owner account and keep recovery codes offline.
- [ ] Confirm the backup disk is mounted and the restore test succeeds.
- [ ] Restrict the panel before opening sync. Disable unwanted IPv6 and router paths.
- [ ] Verify image provenance and keep release digests with the rollback instructions.

### Prepare once

1. Use a supported Linux host with [Docker Engine 28 or newer for loopback isolation](https://docs.docker.com/engine/network/port-publishing/) and [Docker Compose 2.24.4 or newer](https://docs.docker.com/reference/compose-file/merge/) for the override tags. Run examples from [deploy](../../deploy/). Copy `.env.example` to `.env` with mode 600. Replace every example address. Set HOST_IP to a stable private IPv4 address, NOTIBLE_DOMAIN to its IP or DNS name, and BACKUP_PATH to a separate writable directory for UID 10001. Set ADMIN_OPERATOR_IP to the single trusted operator workstation for Caddy and install the [host filter](admin.md) before publishing. Pin an image you actually have. Before publication build from the server root with `docker build -t notible-server:local .` and set `NOTIBLE_IMAGE=notible-server:local`.
2. Read [secrets](secrets.md), [admin isolation](admin.md) and [volume setup](../docker.md). Complete LAN onboarding, enable TOTP, save recovery codes and test a backup before exposing sync. Preserve the same data volume, at-rest key, backup mounts and project name across variants. Add any custom secret mounts to each variant before switching. Never start two writers against the same volume.
3. Use exactly one stack at a time. With the same `-f` arguments as the page, run `docker compose … config --quiet`, then `up -d`. Avoid printing rendered secrets. Check `ps`, `docker compose … port notible-server 7444` and actual firewall rules. A proxy stack should publish no server ports directly. Replace conflicting Docker subnets and all corresponding trusted addresses together.
4. To change stacks, run `docker compose … down` with the old file list first. Keep volumes. For rollback close public ingress first, stop the new stack, restore the previous files and image, start the LAN stack and verify pins. See [schema rollback](../docker.md#roll-back-one-version) if versions changed.

## Verify connectivity and isolation

### Acceptance checks for every guide

- On an allowed device request `curl --fail https://notes.example.com/v1/info` with your actual URL. For private certificates use a verified CA or the [LAN pin procedure](lan.md). Confirm protocol and onboarding. The sync listener must not serve the panel at `/`. A request to `/v1/vaults/test/blobs` without a bearer must be denied.
- Connect a disposable device with a code from the private panel. Sync a test note both ways, send a representative attachment, leave a poll open for 30 seconds, then remove the device. Confirm that the old credential stops working. A TLS proxy sees bearer headers even though note bodies are encrypted.
- From the LAN and a separate network you control, check only the documented ports on your host. Confirm private services fail from outside, including TCP 7444, raw TCP 7443 unless intentionally published, and any proxy management port. Check both IPv4 and IPv6. Compare host listeners (`ss -lntup`), Docker port mappings, firewall counters and router rules. A successful health check alone does not test authentication or the proxy headers.
- From a denied network run `nc -vz -w 3 notes.example.com 7444` and `nc -vz -w 3 notes.example.com 7443` against your public host. Neither should connect for a proxy deployment.
- Review [the deployment test plan](checks.md) before rollout. Keep client and server logs free of credentials. Recheck after firewall, certificate or proxy changes.

## Rollback

Close inbound rules, retire external routes and stop the active stack with its exact file arguments and `down`. Preserve volumes and encryption keys. Restore the last compatible LAN configuration with `docker compose up -d --wait` and repeat the authenticated device checks.
