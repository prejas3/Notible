# Private remote access with Tailscale Serve

## Ports and protocol

Use host Serve for ordinary remote clients. Only tailnet TCP 443 carries sync. Docker publishes 7443 and 7444 on host loopback. Use [operator forwarding](admin.md) over the management LAN. Allow outbound HTTPS 443 for coordination and DERP fallback, UDP 3478 for STUN and outbound UDP for peers. [Direct connections](https://tailscale.com/docs/reference/faq/firewall-ports) typically use UDP 41641. No router forward is required. Check `tailscale netcheck` for relay dependence.

## TLS and host setup

1. Complete [LAN onboarding](lan.md) and stop that stack without deleting volumes. Use a dedicated Linux host. Download and review the [installer](https://tailscale.com/download/linux), then install on both endpoints.
2. In the admin console open **DNS**, enable **MagicDNS**, then enable **HTTPS Certificates**. Choose a neutral machine name because certificate transparency reveals it. These are tailnet settings. The client command below accepts DNS settings locally.
3. Merge [the grants](../../deploy/tailscale-policy.json) after replacing identities. Remove overlapping wildcard grants, keep an independent operator session and tag only this server. Don't share it publicly.

```sh
installer=$(mktemp)
curl -fsSLo "$installer" https://tailscale.com/install.sh
less "$installer"
sudo sh "$installer"
sudo systemctl enable --now tailscaled
sudo tailscale up --hostname=notible --accept-dns=true --advertise-tags=tag:notible
docker compose -f compose.private.yaml up -d --wait
sudo sh tailscale-serve.sh
tailscale serve status
```

Approve interactive login and any Serve prompt. Use the exact full name printed by [Serve](https://tailscale.com/docs/reference/tailscale-cli/serve). The daemon renews the HTTPS certificate. Only the local hop accepts an unverified self-signed certificate. Keep the host single-purpose. Pair through the private panel and leave Cloudflare credential fields empty.

## Keep pinned LAN sync alongside Serve

For a dual-access deployment, keep the existing [LAN stack](lan.md) running. Skip the switch to Compose private and the Serve helper above. Keep 7443 and 7444 bound to the LAN address and restrict 7444 to management clients. Use the same tailnet grant for TCP 443 only.

On the server host, run a dedicated reverse proxy listening only on `127.0.0.1:17443`. Forward only `/v1/*` to the LAN sync listener over HTTPS. Trust the independently verified server certificate and verify its LAN address. Return 404 for every other path. Never forward the admin port. Check the relay before enabling Serve.

```sh
curl -fsS http://127.0.0.1:17443/v1/info
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:17443/admin/api/status
sudo tailscale serve --bg --https=443 http://127.0.0.1:17443
sudo tailscale serve status
```

Expect server information and 404 respectively. Repeat both checks over the Serve URL from an authorized remote device. After rotating the LAN certificate, verify the new fingerprint, update the relay trust file and restart the relay. To remove remote access, run `sudo tailscale serve --https=443 off` and stop the dedicated relay. Leave the LAN stack running.

## Secrets and sidecar enrollment

Protect `/var/lib/tailscale/` on the host. For a container-only deployment skip host Serve and use [the sidecar](../../deploy/compose.tailscale.yaml) with `/dev/net/tun` and NET_ADMIN. Change the grant from TCP 443 to 7443. Set TS_HOSTNAME and TS_DOMAIN to the assigned name in `.env`. Create a tagged single-use short-lived auth key under Settings → Keys. Save it without history using the following Bash commands from deploy.

```bash
sudo install -d -m 700 /etc/notible
read -rsp 'One-time key ' key
printf '%s' "$key" | sudo tee /etc/notible/tailscale.key >/dev/null
unset key
sudo chmod 600 /etc/notible/tailscale.key
docker compose -f compose.tailscale.yaml -f compose.enroll.yaml up -d
docker compose -f compose.tailscale.yaml exec tailscale tailscale status
```

After login run `docker compose -f compose.tailscale.yaml -f compose.enroll.yaml down`, retain tailscale-state, revoke the one-time key, remove its file and run `docker compose -f compose.tailscale.yaml up -d`. The [file argument](https://tailscale.com/docs/reference/tailscale-cli/up) keeps key material out of Compose metadata. This variant serves pinned HTTPS directly on 7443. Follow [LAN pin verification](lan.md) using the tailnet name and use the CLI for pairing. Run `docker compose -f compose.tailscale.yaml exec notible-server notible-server user list` privately, select the intended vault and run `docker compose -f compose.tailscale.yaml exec notible-server notible-server device pair VAULT_ID`. Protect the single-use code. Admin is confined to namespace loopback even under permissive grants.

## Hardening checklist

- [ ] Remove broad grants and old machine shares. Require MFA on the identity provider.
- [ ] Keep TCP 7444 out of all tailnet grants and never expose the Docker socket.
- [ ] Protect state backups as machine credentials and remove lost devices immediately.
- [ ] Check [shared pairing limits](funnel.md#recover-from-shared-pairing-limits) before enabling public access.

## Verify sync and isolation

```sh
tailscale ping notible
curl -fsS https://notible.example-tailnet.ts.net/v1/info
nc -vz -w 3 notible.example-tailnet.ts.net 7444
tailscale funnel status
```

An allowed user gets server info. The 7444 check must fail even from an allowed non-operator. Repeat both from an excluded member and off-tailnet. Neither should connect. For the sidecar replace the curl URL with port 7443 and supply `--cacert lan.pem` using the verified leaf. Confirm no public Funnel listeners and complete [device checks](README.md#acceptance-checks-for-every-guide).

## Rollback

Run `sudo tailscale serve --https=443 off` and `docker compose -f compose.private.yaml down` or stop the sidecar stack with its own file. Revoke the machine and obsolete grants, restore LAN and verify the tailnet URL fails.
