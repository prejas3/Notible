# nginx with certbot

## Ports and protocol

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) and [compose.nginx.yaml](../../deploy/compose.nginx.yaml). Complete [LAN setup](lan.md). Replace **every** notes.example.com occurrence in [nginx.conf](../../deploy/nginx.conf) and the commands. Publish A and working AAAA records. Keep TCP 7444 private. The public TCP 80 listener serves HTTP-01 and redirects other requests to HTTPS on TCP 443.

## TLS first issue and renewal

Install [certbot](https://certbot.eff.org/instructions?os=snap&ws=nginx) on the host. With port 80 free, forward TCP 80 and run the standalone challenge once. Switch renewal to webroot after nginx starts.

```sh
sudo mkdir -p /var/www/acme
sudo certbot certonly --standalone -d notes.example.com --email operator@example.com --agree-tos
docker compose -f compose.proxy.yaml -f compose.nginx.yaml up -d
docker compose -f compose.proxy.yaml -f compose.nginx.yaml exec nginx nginx -t
sudo certbot reconfigure --cert-name notes.example.com --webroot -w /var/www/acme
sudo certbot renew --dry-run
```

Forward TCP 443. Keep the certbot renewal timer enabled. Install this root-owned executable hook in /etc/letsencrypt/renewal-hooks/deploy/notible, adjusting the absolute deploy directory. Keep it and the referenced Compose files writable only by trusted administrators.

```sh
#!/bin/sh
set -eu
cd /opt/notible/deploy
docker compose -f compose.proxy.yaml -f compose.nginx.yaml exec -T nginx nginx -t
docker compose -f compose.proxy.yaml -f compose.nginx.yaml exec -T nginx nginx -s reload
```

## Secrets

Use a dedicated certificate directory on a dedicated host. Mount the whole live/archive tree read-only so renewed symlinks resolve. Never place tokens in nginx configuration or log Authorization. The config overwrites forwarded addresses and streams uploads. The proxy uses fixed IP .2 and the [private admin](admin.md) uses .4 on the isolated network.

## Hardening checklist

- [ ] Set PUBLIC_DOMAIN and ADMIN_OPERATOR_IP in .env. Enforce [the operator firewall](admin.md).
- [ ] Keep TLS 1.2 and 1.3, the shared session cache and disabled tickets. Enable the commented HSTS line only after a renewal drill. Start at 300 seconds and increase once every client works.
- [ ] For native dual-stack containers enable the two commented `listen [::]` directives in nginx.conf. Check IPv6 Docker publication, router policy and AAAA separately before publishing DNS.
- [ ] Check renewal hooks with `sudo certbot renew --dry-run --run-deploy-hooks`. Keep the deploy hook executable and root-owned.

## Verify sync and isolation

From a network you control outside the LAN, substitute the actual public name. Repeat for each published IP family with `-4` and `-6`. Inspect `docker compose ps` with the active file list and compare the host's `sudo ss -lntup` output with firewall and router mappings.

```sh
curl -fsS https://notes.example.com/v1/info
curl -sS -o /dev/null -w '%{http_code}\n' https://notes.example.com/v1/vaults/test/blobs
for port in 7443 7444; do nc -vz -w 3 notes.example.com "$port"; done
curl -I http://notes.example.com/
```

Expect server information and 401 without a device token. All listed TCP attempts should fail. Compare certificate serials after renewal. Check HTTP redirects, [HTTPS sync and unauthorized requests](README.md#acceptance-checks-for-every-guide), then verify the public IP has no raw server or admin listener. For the private lab use [the local CA procedure](checks.md).

## Rollback

Close forwards, remove DNS and the dedicated deploy hook, stop the stack with its two file arguments and restore LAN. Keep unrelated renewal jobs and certificates intact.
