# Tailscale Funnel for public sync

[Funnel](https://tailscale.com/docs/reference/tailscale-cli/funnel) publishes a public HTTPS endpoint. Tailnet membership no longer gates callers. Use [Serve](tailscale.md) for private access. Funnel can work behind CGNAT and is subject to provider bandwidth limits.

1. Follow the host setup through [compose.private.yaml](../../deploy/compose.private.yaml), including MagicDNS, HTTPS and the tagged host. Keep TCP 7443 on loopback and TCP 7444 on the LAN.
2. In the policy editor grant the Funnel capability **only** to the intended node. Merge `"nodeAttrs":[{"target":["tag:notible"],"attr":["funnel"]}]` at the root and review any policy changes proposed during enablement. Keep that tag exclusive to this host.
3. Run `sudo sh tailscale-funnel.sh` ([script](../../deploy/tailscale-funnel.sh)). It uses TCP 8443, separate from private Serve on 443. Tailscale handles the external certificate. The only unverified hop is to the host's own self-signed localhost listener. Do not point it to another machine. Keep tailnet credentials in the host daemon and use Notible device tokens for sync.

## Recover from shared pairing limits

Funnel visitors share the proxy source address at the server. Anyone who can reach the public pairing endpoint can exhaust its ten attempts in ten minutes, even with invalid codes. Serve users and mTLS clients behind a shared gateway can also exhaust a common bucket. HTTP 429 can therefore lock the owner out of pairing. Existing device sync uses separate authentication.

Disable Funnel with `sudo tailscale funnel --https=8443 off`. Restrict private Serve to the operator or isolate the affected gateway. Stop automated retries. The first excess attempt starts a ten-minute block and repeated lockouts can double that to 320 minutes. The database preserves the block across restarts. Wait out the block, generate a fresh code in the private panel and pair once over a controlled route. Verify sync before restoring access. Keep Funnel disabled if abuse recurs.

**Harden and verify.** Complete onboarding first. Monitor shared IP limits, revocations and size limits. Use `tailscale funnel status` to get the public URL. From outside the tailnet request `https://notible.example-tailnet.ts.net:8443/v1/info`. Verify a vault requires authentication, the panel is absent, TCP 7444 is unreachable and [sync works](README.md#acceptance-checks-for-every-guide). No router inbound ports are needed.

**Rollback.** Run `sudo tailscale funnel --https=8443 off`, remove the Funnel attribute, confirm external failure and check private Serve separately.
