# Keep administration private

Anyone with an owner session can enroll devices, issue tokens, restore backups and change accounts. A public login page increases the exposure of those powers. Keep TCP 7444 separate from the public sync hostname, including during setup and recovery. Use a unique [owner password](secrets.md), TOTP, offline recovery codes and short-lived scoped tokens. Never publish admin via Funnel, a general public tunnel or a catch-all proxy rule.

| Method | Enforcement |
| --- | --- |
| LAN, own TLS, ACME, router, IPv6, mTLS | Bind admin to HOST_IP only. Deny WAN and guest access, including IPv6. No 7444 port forward. |
| Serve or Funnel | Proxy localhost:7443 only. Keep 7444 on the operator LAN. |
| Tailnet sidecar | Allow only group:operators on tcp:7444 in [tailnet policy](../../deploy/tailscale-policy.json). No host publish. |
| WireGuard and ZeroTier | Publish 7443 on the overlay IP, 7444 on LAN only. Deny forwarding from the overlay to the LAN. |
| Caddy, Traefik, NPM, nginx | Caddy terminates admin TLS on private HOST_IP:7444. Public upstream always ends in :7443. Keep NPM 8181 on loopback and Docker API private. |
| Cloudflare | Use LAN Caddy or [private Access](cloudflare.md) with no host publish. Never use a public panel route. |

## Restrict Docker-published ports on Linux

Publishing on a private address alone does not filter source addresses. Docker forwarding can bypass host INPUT rules. [admin.nft](../../deploy/admin.nft) filters packets addressed to this host before Docker DNAT. It allows operator 192.168.1.25 through lan0 and drops other inbound IPv4 and IPv6 TCP 7444. It does not open ports, filter outgoing host traffic or protect directly routed container addresses. Keep Docker direct routing disabled and secure the host itself.

Edit the interface and authorized operator address before applying. Keep an independent console. Use `sudo nft -c -f admin.nft`, then `sudo nft -f admin.nft`. Verify with `sudo nft list table inet notible_admin`. Persist it using your distribution's nftables configuration only after testing. Do not flush other tables. For a dedicated host tailnet mapping, bind admin only to its 100.x address, replace lan0 and the allowed IP with tailscale0 and the operator address and enforce the tailnet grant too. The full 100.64.0.0/10 range does not prove tailnet identity.

## Verify the certificate and boundary

For Caddy, from a trusted host console export only its public CA using the active stack. Example for the Caddy variant:

```sh
docker compose -f compose.caddy.yaml exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > admin-root.pem
openssl x509 -in admin-root.pem -noout -fingerprint -sha256
curl --fail --cacert admin-root.pem https://192.168.1.10:7444/
```

For the shared proxy base use service admin, for Cloudflare use admin-proxy. Use the actual Compose arguments. Verify the root fingerprint independently and trust it only in the intended operator profile. Never export the CA key. For built-in TLS follow [LAN](lan.md) or [own TLS](tls.md). Match the certificate name via private DNS.

Check unauthenticated /admin/api/status returns 401 on the private endpoint after onboarding. Confirm a denied LAN device and outside connections cannot reach the panel. Check both IP families. Ensure all proxies overwrite untrusted client headers and accept traffic only from known upstreams. Verify owner actions in the audit log.

**Rollback.** Close all external paths first. From the console remove only this guide's table with `sudo nft delete table inet notible_admin` and remove its persistence entry. Restore the previous private rules, then test both allowed and denied clients.
