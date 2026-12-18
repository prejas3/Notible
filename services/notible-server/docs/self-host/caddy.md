# Caddy and automatic HTTPS

Start with [LAN onboarding](lan.md) and a verified backup. Set HOST_IP, PUBLIC_DOMAIN=notes.example.com and ACME_EMAIL in .env. Use a real DNS name and publish only working A and AAAA records. The private network trusts Caddy at 172.31.71.2 for forwarded addresses. Keep other containers out. The panel uses the [private CA](admin.md) on HOST_IP:7444.

## HTTP-01

Use [compose.caddy.yaml](../../deploy/compose.caddy.yaml) and [Caddyfile](../../deploy/Caddyfile). Forward TCP 80 for validation and redirects and TCP 443 for HTTPS. UDP 443 is optional for HTTP/3. Run `docker compose -f compose.caddy.yaml up -d`. Caddy obtains and renews the Let's Encrypt certificate. Retain caddy-data. No DNS API credential is needed.

## DNS-01

For a Cloudflare-managed zone, issue a token restricted to DNS edit and zone read for the single zone. Put CF_API_TOKEN in the private .env. The environment is visible to Docker administrators. Rotate it after exposure. The [custom build](../../deploy/Dockerfile.caddy) adds [the DNS module](https://github.com/caddy-dns/cloudflare). Review and pin module and image versions for production.

```sh
docker compose -f compose.caddy.yaml -f compose.caddy-dns.yaml up -d --build
```

[This override](../../deploy/compose.caddy-dns.yaml) and [DNS configuration](../../deploy/Caddyfile.dns) require only inbound TCP 443 for public clients. Allow outbound HTTPS and DNS. For private service restrict 443 to private networks and use split DNS. DNS proof also works behind CGNAT but does not bypass NAT for users.

## Lab without a public CA

Use `docker compose -f compose.caddy.yaml -f compose.caddy-local.yaml up -d` on an isolated host. [The lab site](../../deploy/Caddyfile.local) uses the internal CA. Resolve notes.example.com to 127.0.0.1 on that host, export the public root and verify with curl as in [checks](checks.md). Do not enable WAN forwarding.

**Verify.** Validate the loaded file with `docker compose -f compose.caddy.yaml exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` using the active overlays too. Check issuer, hostname and expiry. Test [uploads and long polling](README.md#acceptance-checks-for-every-guide). Confirm the public hostname serves no panel and 7443 and 7444 are closed externally.

**Rollback.** Close forwarding, remove DNS, stop with the same file list, retain Caddy state and revoke unused DNS credentials. Restore the LAN stack. [Caddy TLS reference](https://caddyserver.com/docs/caddyfile/directives/tls).
