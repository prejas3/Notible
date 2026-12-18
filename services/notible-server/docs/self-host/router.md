# Router forwarding, DuckDNS and IPv6

Choose this only for intentional public access. Compare your router WAN address with the ISP assignment. Private or shared IPv4 usually needs upstream forwarding or a different method such as [Serve](tailscale.md). Reserve 192.168.1.10 for the server. Complete setup on the [LAN](lan.md) first.

## IPv4 with dynamic DNS

1. Register a DuckDNS label. Put the token alone in a mode-600 file outside the repository. Test [duckdns.sh](../../deploy/duckdns.sh) using `DUCK_LABEL=example DUCK_TOKEN_FILE=/etc/notible/duck.token sh duckdns.sh`. Replace example with your label. The [DuckDNS update](https://www.duckdns.org/spec.jsp) detects the outgoing address. Do not run through a VPN or HTTP proxy. Never enable shell tracing. For dynamic IPv4 use this private crontab entry with your actual paths.

   ```cron
   */5 * * * * DUCK_LABEL=example DUCK_TOKEN_FILE=/etc/notible/duck.token /bin/sh /opt/notible/deploy/duckdns.sh
   ```
2. Set PUBLIC_DOMAIN to the resulting DNS name. Use [built-in HTTP-01](../../deploy/compose.acme.yaml) with the [TLS settings](tls.md). Map WAN TCP 80 to 192.168.1.10:80 and TCP 443 to 192.168.1.10:443. Do not forward 7444 or expose a DMZ host. Disable UPnP and router WAN administration. The DNS name and URL must match the certificate. Enter only the HTTPS URL in Notible.
3. For internal clients use split DNS or verified NAT loopback. Keep the panel on a private DNS answer and TCP 7444. Protect the DDNS account and revoke its token if lost.

## Global IPv6 without NAT

Use a stable global IPv6 address assigned to the host, for example 2001:db8:20::10. Create an AAAA record only after testing routing. Run [compose.own.yaml](../../deploy/compose.own.yaml) with [compose.ipv6.yaml](../../deploy/compose.ipv6.yaml) as an overlay using `docker compose -f compose.own.yaml -f compose.ipv6.yaml up -d`. Set PUBLIC_IPV6 without brackets and use an externally renewed certificate matching the name. This mapping needs Docker support for IPv6 host publication to the container network. On an IPv4-only bridge that requires the userland proxy. If disabled, configure native dual-stack container networking and an IPv6 listener first or leave AAAA unpublished. Do not enable a shared proxy blindly as it may mask client addresses.

Allow inbound IPv6 TCP 443 to this one host in both router and host firewalls. Deny other unsolicited traffic including TCP 7443 and 7444. Preserve necessary ICMPv6. No port translation is needed. A changing ISP prefix requires updating both AAAA and the mapping. The IPv4 DDNS job above does not maintain AAAA.

**Verify.** From mobile data run `curl -4 https://notes.example.com/v1/info` and `curl -6 https://notes.example.com/v1/info` for the families you published. Run [the common checks](README.md#acceptance-checks-for-every-guide). Confirm TCP 7444 fails for each address family even with a valid hostname.

**Rollback.** Remove both families' inbound rules, stop DDNS and revoke its token, remove DNS records, stop the selected stack and restore LAN. Check the addresses directly during DNS cache expiry.
