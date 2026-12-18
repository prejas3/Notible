# Nginx Proxy Manager

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) with [compose.npm.yaml](../../deploy/compose.npm.yaml). Prepare the [LAN server](lan.md) first. Keep WAN forwarding closed until both administration accounts are secured.

1. Run `docker compose -f compose.proxy.yaml -f compose.npm.yaml up -d`. Connect with `ssh -N -L 8181:127.0.0.1:8181 operator@192.168.1.10`. Open http://127.0.0.1:8181 on your workstation. Follow [NPM setup](https://nginxproxymanager.com/guide/), set a unique administrator password and enable MFA where available. TCP 81 inside the container is bound only to host loopback on 8181.
2. Add a Proxy Host for notes.example.com, scheme http, forward hostname notible-server and port 7443. Disable caching. Paste [npm-advanced.conf](../../deploy/npm-advanced.conf) into Advanced. Keep the standard forwarded protocol and client address headers. No custom location may target 7444.
3. Point DNS at the server. Forward TCP 80 and 443. Under SSL request a Let's Encrypt certificate with your contact address, accept the terms after review and enable Force SSL. Preserve npm-data and npm-certs. Check renewal before enabling HSTS.
4. Pair via the private Notible panel on HOST_IP:7444. Keep its credentials separate from NPM. See [admin isolation](admin.md).

**Verify.** Run `docker compose -f compose.proxy.yaml -f compose.npm.yaml exec npm nginx -t`. Check /v1/info, [large uploads and polling](README.md#acceptance-checks-for-every-guide). Confirm 81, 8181, 7443 and 7444 cannot be reached from WAN. No public page may show either admin UI.

**Rollback.** Remove router mappings, disable the Proxy Host, remove DNS and stop both Compose services with the same file list and `down`. Retain certificates and restore LAN.
