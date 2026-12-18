# Nginx Proxy Manager

## Ports and protocol

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) with [compose.npm.yaml](../../deploy/compose.npm.yaml). Prepare the [LAN server](lan.md) first. Keep WAN forwarding closed until both administration accounts are secured.

## TLS and proxy setup

1. Run `docker compose -f compose.proxy.yaml -f compose.npm.yaml up -d`. Connect with `ssh -N -L 8181:127.0.0.1:8181 operator@192.168.1.10`. Open http://127.0.0.1:8181 on your workstation. Follow [NPM setup](https://nginxproxymanager.com/guide/), set a unique administrator password and enable MFA where available. TCP 81 inside the container is bound only to host loopback on 8181.
2. Add a Proxy Host for notes.example.com, scheme http, forward hostname notible-server and port 7443. Disable caching. Paste [npm-advanced.conf](../../deploy/npm-advanced.conf) into Advanced. Keep the standard forwarded protocol and client address headers. No custom location may target 7444.
3. Point DNS at the server. Forward TCP 80 and 443. Under SSL request a Let's Encrypt certificate with your contact address, accept the terms after review and enable Force SSL. Preserve npm-data and npm-certs. Check renewal before enabling HSTS.
4. Pair via the private Notible panel on HOST_IP:7444. Keep its credentials separate from NPM. See [admin isolation](admin.md).

### DNS-01 alternative

Open SSL Certificates → Add SSL Certificate → Let's Encrypt. Enter the exact hostname, enable Use a DNS Challenge and select Cloudflare. Supply `dns_cloudflare_api_token = VALUE` using a token with DNS edit for that zone only. Allow time for TXT propagation and accept the terms after review. Save, attach the certificate to the Proxy Host and enable Force SSL. Only TCP 443 needs forwarding for this method. Verify the [Certbot integration](https://nginxproxymanager.com/certbot/) after upgrades.

## Secrets

The npm-data volume at `/data` contains the default SQLite database, account hashes, generated configuration and potentially DNS credentials. npm-certs mounts `/etc/letsencrypt` with account material, keys and renewal files. Back up both encrypted. Do not copy private keys into Advanced. Rotate the provider token and check renewal after staff changes.

## Hardening checklist

- [ ] Set PUBLIC_DOMAIN and ADMIN_OPERATOR_IP in .env and apply [admin filtering](admin.md).
- [ ] Bind the GUI to loopback and use an authenticated SSH tunnel only.
- [ ] Check `nginx -T` privately inside the container for generated location overrides. Keep request and response buffering off and the read timeout above 30 seconds.
- [ ] Deny unused hostnames and keep raw port 7443 unpublished.

## Verify sync and isolation

From a network you control outside the LAN, substitute the actual public name. Repeat for each published IP family with `-4` and `-6`. Inspect `docker compose ps` with the active file list and compare the host's `sudo ss -lntup` output with firewall and router mappings.

```sh
curl -fsS https://notes.example.com/v1/info
curl -sS -o /dev/null -w '%{http_code}\n' https://notes.example.com/v1/vaults/test/blobs
for port in 81 8181 7443 7444; do nc -vz -w 3 notes.example.com "$port"; done
```

Expect server information and 401 without a device token. All listed TCP attempts should fail. Run `docker compose -f compose.proxy.yaml -f compose.npm.yaml exec npm nginx -t`. Check /v1/info, [large uploads and polling](README.md#acceptance-checks-for-every-guide). Confirm 81, 8181, 7443 and 7444 cannot be reached from WAN. No public page may show either admin UI.

## Rollback

Remove router mappings, disable the Proxy Host, remove DNS and stop both Compose services with the same file list and `down`. Retain certificates and restore LAN.
