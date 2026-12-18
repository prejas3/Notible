# nginx with certbot

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) and [compose.nginx.yaml](../../deploy/compose.nginx.yaml). Complete [LAN setup](lan.md). Replace **every** notes.example.com occurrence in [nginx.conf](../../deploy/nginx.conf) and the commands. Publish A and working AAAA records. Keep TCP 7444 private. The public TCP 80 listener serves HTTP-01 and redirects other requests to HTTPS on TCP 443.

## First issue and renewal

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

**Harden.** Use a dedicated certificate directory on a dedicated host. Mount the whole live/archive tree read-only so renewed symlinks resolve. Never place tokens in nginx configuration or log Authorization. The config overwrites forwarded addresses and streams uploads. The proxy uses fixed IP .2 and the [private admin](admin.md) uses .4 on the isolated network.

**Verify.** Compare certificate serials after renewal. Check HTTP redirects, [HTTPS sync and unauthorized requests](README.md#acceptance-checks-for-every-guide), then verify the public IP has no raw server or admin listener. For the private lab use [the local CA procedure](checks.md).

**Rollback.** Close forwards, remove DNS and the dedicated deploy hook, stop the stack with its two file arguments and restore LAN. Keep unrelated renewal jobs and certificates intact.
