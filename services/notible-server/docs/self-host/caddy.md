# Caddy and automatic HTTPS

## Ports and protocol

Start with [LAN onboarding](lan.md) and a verified backup. Set HOST_IP, PUBLIC_DOMAIN=notes.example.com and ACME_EMAIL in .env. Use a real DNS name and publish only working A and AAAA records. The private network trusts Caddy at 172.31.71.2 for forwarded addresses. Keep other containers out. The panel uses the [private CA](admin.md) on HOST_IP:7444.

## TLS with HTTP-01

Use [compose.caddy.yaml](../../deploy/compose.caddy.yaml) and [Caddyfile](../../deploy/Caddyfile). Forward TCP 80 for validation and redirects and TCP 443 for HTTPS. UDP 443 is optional for HTTP/3. Run `docker compose -f compose.caddy.yaml up -d`. Caddy obtains and renews the Let's Encrypt certificate. Retain caddy-data. No DNS API credential is needed.

## Secrets and DNS-01

For a Cloudflare-managed zone, issue a token restricted to DNS edit and zone read for the single zone. Write the bare token without quotes to `/etc/notible/cloudflare.token` in a root-only directory. Set mode 600 and set only `DNS_TOKEN_FILE=/etc/notible/cloudflare.token` in .env. Caddy reads `/run/secrets/cloudflare` during provisioning. After rotation recreate the container to refresh the bind mount. Protect both Caddy volumes, which hold private keys and configuration. The [custom build](../../deploy/Dockerfile.caddy) adds [the DNS module](https://github.com/caddy-dns/cloudflare). Review and pin module and image versions for production.

```sh
docker compose -f compose.caddy.yaml -f compose.caddy-dns.yaml up -d --build
```

[This override](../../deploy/compose.caddy-dns.yaml) and [DNS configuration](../../deploy/Caddyfile.dns) require only inbound TCP 443 for public clients. Allow outbound HTTPS and DNS. For private service restrict 443 to private networks and use split DNS. DNS proof also works behind CGNAT but does not bypass NAT for users.

## Hardening checklist

- [ ] Set ADMIN_OPERATOR_IP to the operator workstation IPv4 and load [admin.nft](admin.md). Test a denied source too.
- [ ] Run `docker buildx imagetools inspect caddy:2` and replace the image tag with `caddy:2@sha256:...` using the reviewed manifest digest. Pin both FROM lines in Dockerfile.caddy for DNS builds and append a reviewed `@vX.Y.Z` to the Cloudflare module path.
- [ ] Restrict the bridge to the two services and keep Caddy's control API unpublished.
- [ ] After testing renewals add `header Strict-Transport-Security "max-age=300"` inside the public sync site only. Verify with `curl -sS -D - -o /dev/null https://notes.example.com/v1/info` before extending the lifetime. Serve max-age=0 over working HTTPS before reverting.

## Lab without a public CA

Use `docker compose -f compose.caddy.yaml -f compose.caddy-local.yaml up -d` on an isolated host. [The lab site](../../deploy/Caddyfile.local) uses the internal CA. Resolve notes.example.com to 127.0.0.1 on that host, export the public root and verify with curl as in [checks](checks.md). Do not enable WAN forwarding.

## Verify sync and isolation

From a network you control outside the LAN, substitute the actual public name. Repeat for each published IP family with `-4` and `-6`. Inspect `docker compose ps` with the active file list and compare the host's `sudo ss -lntup` output with firewall and router mappings.

```sh
curl -fsS https://notes.example.com/v1/info
curl -sS -o /dev/null -w '%{http_code}\n' https://notes.example.com/v1/vaults/test/blobs
for port in 7443 7444 2019; do nc -vz -w 3 notes.example.com "$port"; done
```

Expect server information and 401 without a device token. All listed TCP attempts should fail. Validate the loaded file with `docker compose -f compose.caddy.yaml exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` using the active overlays too. Check issuer, hostname and expiry. Test [uploads and long polling](README.md#acceptance-checks-for-every-guide). Confirm the public hostname serves no panel and 7443 and 7444 are closed externally.

## Rollback

Close forwarding, remove DNS, stop with the same file list, retain Caddy state and revoke unused DNS credentials. Restore the LAN stack. [Caddy TLS reference](https://caddyserver.com/docs/caddyfile/directives/tls).
