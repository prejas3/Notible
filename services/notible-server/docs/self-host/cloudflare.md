# Cloudflare Tunnel and Access

## Ports and protocol

Cloudflare terminates public TLS and can see request headers including device tokens. Use [Serve](tailscale.md) if that trust is unacceptable. No public inbound ports are needed. Permit outbound tunnel traffic on UDP or TCP 7844 and DNS and HTTPS as required. Check plan upload limits against real attachments.

Clients use TCP 443. [Plan upload ceilings](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/) are 100 MB on Free and Pro, 200 MB on Business and up to 5 GB on Enterprise. A lower zone or origin limit still applies. Test a representative attachment. HTTP 413 at the edge requires a smaller upload, plan change or a private route.

## TLS and sync

1. After [LAN onboarding](lan.md), create a remotely managed tunnel. Set PUBLIC_DOMAIN=notes.example.com. Write the connector token to a protected file readable by the container user. Set TUNNEL_FILE to its absolute path and TUNNEL_TOKEN=unused in .env. Use [compose.cloudflared.yaml](../../deploy/compose.cloudflared.yaml) with [the token-file override](../../deploy/compose.cloudflared-secret.yaml) and [cloudflared supporting token files](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/run-parameters/).
2. In the dashboard publish only notes.example.com to `http://notible-server:7443`. Require HTTPS at the edge, bypass caching, disable response transformations and preserve Authorization, request lengths and conditional headers. The final HTTP hop stays on the isolated bridge. Never route a public hostname to 7444.
3. For an additional gate, create a [self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for notes.example.com before publishing. Use a Service Auth policy with a unique service token per client and no bypass. In Notible, on the step with the server address, choose **Connecting from outside your home?**, then **Add a service token**, and enter the client ID and secret. If you paste a link, choose **The server is behind Cloudflare Access** instead. The app still needs a code or a link. Rotate both credentials separately.
4. Start `docker compose -f compose.cloudflared.yaml -f compose.cloudflared-secret.yaml up -d`. The default private panel uses Caddy's internal CA on HOST_IP:7444.

## Secrets

Use a dedicated connector token file with a restrictive parent directory. Grant read access only to the container UID and operator. The [connector image](../../deploy/compose.cloudflared.yaml) is pinned to 2026.12.2 by digest. Verify its user with `docker image inspect --format '{{.Config.User}}' IMAGE` after pulling that exact image. Rotate a leaked token in the dashboard and recreate the connector. Keep separate Access credentials in each client's protected store. Use `ADMIN_OPERATOR_IP` for the private Caddy site.

## Hardening checklist

- [ ] Require valid edge HTTPS and disable caching for the whole sync host.
- [ ] Check that no public or fallback service points at 7444.
- [ ] Apply [operator filtering](admin.md) or remove the host binding with private Access.
- [ ] Revoke unused connector replicas and Access credentials. Restrict dashboard changes to MFA-protected operators.

## Optional Access in front of private administration

Use [Access for private IPs](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/non-http/self-hosted-private-app/), with managed Cloudflare One clients on the operator LAN. This variant removes the direct LAN mapping. Keep console recovery access. Verify the bridge range does not overlap any client network.

1. Configure Gateway TCP proxying and an Access self-hosted **private** destination 172.31.72.4/32, TCP 7444. Require your IdP with MFA and the operator site's fixed egress /32. [Policy example](../../deploy/cloudflare-access.json) uses documentation addresses. Replace both values. Do not rely on an egress IP shared by strangers. For changing or shared egress keep the default LAN panel.
2. Require enrolled devices and default-deny all other Gateway traffic to that destination. Include only that host route in the managed client tunnel, adjusting private-range split exclusions. Leave HTTPS decryption off and use client-managed sessions. Add the tunnel private network route for 172.31.72.4/32 only after policy enforcement is active.
3. Append `-f compose.access.yaml` before `up -d` in the previous command. [The override](../../deploy/compose.access.yaml) removes published admin ports. [Caddy](../../deploy/Caddyfile.access) accepts only the connector address and proxies to the private admin listener. Obtain the Caddy root through the operator console as described in [admin isolation](admin.md). Connect to `https://172.31.72.4:7444` from the enrolled operator device. Keep Notible TOTP enabled.

## Verify sync and isolation

```sh
curl -i https://notes.example.com/v1/info
docker compose -f compose.cloudflared.yaml -f compose.cloudflared-secret.yaml ps
nc -vz -w 3 192.168.1.10 7444
nc -vz -w 3 192.168.1.10 7443
```

Run curl externally and the TCP checks from a denied LAN machine. Both TCP connections must fail. Check the actual WAN address separately for 7443 and 7444, since public DNS points to Cloudflare. Without Access expect server info. With Service Auth use a mode-600 curl config containing two `header = "CF-Access-Client-Id: VALUE"` and `header = "CF-Access-Client-Secret: VALUE"` lines and run `curl -q -K /private/access.conf -fsS https://notes.example.com/v1/info`. Expect server info.

Without service credentials a protected sync hostname must challenge or deny access. With credentials, test [sync and revocation](README.md#acceptance-checks-for-every-guide). Verify the private panel fails from public networks, unauthorized users, unenrolled clients and the former host port. Stop if the Access policy does not enforce the site boundary.

## Rollback

Remove the public route and private /32 first. Stop the stack with its exact file list. Revoke tunnel and service tokens, remove Access and split-tunnel rules, then restore LAN access.
