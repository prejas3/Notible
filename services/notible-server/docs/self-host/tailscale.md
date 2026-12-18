# Private remote access with Tailscale Serve

Use the host client for the recommended setup. No router forwards are needed. Devices use HTTPS on TCP 443 through the tailnet. Allow outbound HTTPS and Tailscale connectivity. Direct UDP connections improve performance. TCP 7443 stays on loopback and 7444 stays on the operator LAN.

1. Complete [LAN setup](lan.md). Install Tailscale on the host and devices. Enable MagicDNS and HTTPS certificates in the tailnet. Certificate transparency can reveal machine names. Choose a neutral hostname.
2. Merge [the policy example](../../deploy/tailscale-policy.json) in the tailnet policy editor. Replace identities, remove overlapping allow-all grants and test with an excluded identity before applying. Keep recovery access. Tag the server with `sudo tailscale up --advertise-tags=tag:notible`. Use interactive login or a single-use tagged key from a protected file. Approve only known devices.
3. Switch to [compose.private.yaml](../../deploy/compose.private.yaml) using `docker compose -f compose.private.yaml up -d`. On this dedicated host run `sudo sh tailscale-serve.sh` ([script](../../deploy/tailscale-serve.sh)). Approve the prompted capability. [Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) terminates public-CA TLS and accepts the self-signed upstream **only on localhost**. Trust local processes and isolate the host. The server sees a shared proxy IP, so monitor shared throttling.
4. Use the exact MagicDNS URL printed by `tailscale serve status`, for example `https://notible.example-tailnet.ts.net`. Pair with a fresh code from the private admin panel. Leave Access service token fields empty.

**Verify.** Run `tailscale ping notible` and request /v1/info over the full name. Check [sync and exposure](README.md#acceptance-checks-for-every-guide) from an approved client, then a denied member and a device signed out of the tailnet. Only the first should reach sync. Check `tailscale funnel status` for unwanted public listeners.

**Sidecar alternative.** [compose.tailscale.yaml](../../deploy/compose.tailscale.yaml) uses /dev/net/tun and NET_ADMIN on the sidecar. Set TS_DOMAIN, TS_HOSTNAME and a short-lived single-use tagged TS_AUTHKEY in protected .env. Remove the key after enrollment and retain the state volume. This variant serves pinned HTTPS on tailnet TCP 7443. Replace tcp:443 in the grant with tcp:7443. Admin is namespace-local. From a non-operator device `nc -vz -w 3 notible.example-tailnet.ts.net 7444` must fail. Do not start host Serve for this variant.

**Rollback.** Run `sudo tailscale serve --https=443 off` and confirm the status. For the sidecar stop its Compose stack. Remove the machine grant and key, return to [LAN](lan.md) and verify that the tailnet URL no longer works.
