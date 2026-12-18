# Router forwarding, DuckDNS and IPv6

## Ports and protocol

Choose this only for intentional public access. Compare your router WAN address with the ISP assignment. Private or shared IPv4 usually needs upstream forwarding or a different method such as [Serve](tailscale.md). Reserve 192.168.1.10 for the server. Complete setup on the [LAN](lan.md) first.

## TLS and IPv4 with dynamic DNS

1. Register a DuckDNS label. Put the token alone in a mode-600 file outside the repository. Test [duckdns.sh](../../deploy/duckdns.sh) using `DUCK_LABEL=example DUCK_TOKEN_FILE=/etc/notible/duck.token sh duckdns.sh`. Replace example with your label. The [DuckDNS update](https://www.duckdns.org/spec.jsp) detects the outgoing address. Do not run through a VPN or HTTP proxy. Never enable shell tracing. For dynamic IPv4 use this private crontab entry with your actual paths.

   ```cron
   */5 * * * * DUCK_LABEL=example DUCK_TOKEN_FILE=/etc/notible/duck.token /bin/sh /opt/notible/deploy/duckdns.sh
   ```
2. Set PUBLIC_DOMAIN to the resulting DNS name. Use [built-in HTTP-01](../../deploy/compose.acme.yaml) with the [TLS settings](tls.md). Map WAN TCP 80 to 192.168.1.10:80 and TCP 443 to 192.168.1.10:443. Do not forward 7444 or expose a DMZ host. Disable UPnP and router WAN administration. The DNS name and URL must match the certificate. Enter only the HTTPS URL in Notible.
3. For internal clients use split DNS or verified NAT loopback. Keep the panel on a private DNS answer and TCP 7444. Protect the DDNS account and revoke its token if lost.

## Secrets and Cloudflare DDNS

For Cloudflare create a DNS-only A record and, for IPv6, a separate DNS-only AAAA record at the same name. Use the dashboard zone ID and the individual record IDs from the DNS API. Create a DNS edit token for that zone alone. Store it in `/etc/notible/ddns.token` mode 600 under a root-only directory. Use a separate credential for ACME. The [updater](../../deploy/cloudflare-ddns.py) checks name, address family and proxy status before [patching the record](https://developers.cloudflare.com/api/dns/records/methods/edit/). It keeps the token out of command arguments.

Install Python 3 and run the following from the deploy directory as the credential owner. Substitute real IDs and addresses from your ISP or router event. Documentation addresses will be rejected. Use the same commands in the router's trusted address-change hook, supplying the current public IPv4 and stable server IPv6 in the two variables. Do not select temporary privacy addresses.

```sh
export DNS_TOKEN_FILE=/etc/notible/ddns.token PUBLIC_DOMAIN=notes.example.com
export DNS_ZONE=00000000000000000000000000000000
DNS_RECORD_ID=11111111111111111111111111111111 python3 cloudflare-ddns.py "$WAN_IPV4"
DNS_RECORD_ID=22222222222222222222222222222222 python3 cloudflare-ddns.py "$SERVER_IPV6"
```

Schedule retries on failure. Verify `dig +short A notes.example.com` and `dig +short AAAA notes.example.com` independently. Remove stale records when a family loses connectivity.

## Global IPv6 without NAT

Use a stable global IPv6 address assigned to the host, for example 2001:db8:20::10. Create an AAAA record only after testing routing. Run [compose.own.yaml](../../deploy/compose.own.yaml) with [compose.ipv6.yaml](../../deploy/compose.ipv6.yaml) as an overlay using `docker compose -f compose.own.yaml -f compose.ipv6.yaml up -d`. Set PUBLIC_IPV6 without brackets and use an externally renewed certificate matching the name. This mapping needs Docker support for IPv6 host publication to the container network. On an IPv4-only bridge that requires the userland proxy. If disabled, configure native dual-stack container networking and an IPv6 listener first or leave AAAA unpublished. Do not enable a shared proxy blindly as it may mask client addresses.

Allow inbound IPv6 TCP 443 to this one host in both router and host firewalls. Deny other unsolicited traffic including TCP 7443 and 7444. Preserve necessary ICMPv6. No port translation is needed. A changing ISP prefix requires updating both AAAA and the mapping. The DuckDNS job shown handles IPv4 only. For a prefix change update the stable host address, router rule, PUBLIC_IPV6 and host firewall first. Recreate Compose and test the new address with `curl -6 --resolve 'notes.example.com:443:[2001:db8:20::10]' https://notes.example.com/v1/info` before running the Cloudflare AAAA command.

Edit [ipv6.nft](../../deploy/ipv6.nft) for the actual dedicated global address. From an independent console run `sudo nft -c -f ipv6.nft` then `sudo nft -f ipv6.nft`. This pre-DNAT filter permits replies, ICMPv6 and TCP 443, dropping other unsolicited traffic to that address including SSH. Persist it before Docker startup. Other global addresses need separate protection. On the router allow established traffic, essential ICMPv6 and WAN TCP 443 to that /128 only. Deny other unsolicited forwarding.

For built-in HTTP-01 set PUBLIC_DOMAIN to the DDNS name, ACME_EMAIL to your contact and ACME_AGREE=true after reviewing CA terms. Start `docker compose -f compose.acme.yaml up -d`. For the own-certificate IPv6 example set NOTIBLE_DOMAIN to that same DNS name, supply fullchain.pem and key.pem in CERT_DIR for UID 10001 and verify SAN and expiry before every renewal. Only use one stack at once. The IPv6 overlay leaves the LAN 7443 mapping in place. If publishing both families with that stack, map WAN TCP 443 to LAN TCP 7443 and use external DNS validation for renewal.

## Hardening checklist

- [ ] Disable UPnP, exposed-host mode and router WAN management.
- [ ] Constrain every public address and remove stale AAAA records promptly.
- [ ] Apply [operator-only access](admin.md) on the host. Keep both router and host firewalls active.
- [ ] Restrict update scripts and their parent directories to the credential owner.

## Verify sync and isolation

Run `nc -4 -vz -w 3 notes.example.com 7444` and `nc -6 -vz -w 3 notes.example.com 7444` externally. Repeat for 7443. No connection should succeed. From mobile data run `curl -4 https://notes.example.com/v1/info` and `curl -6 https://notes.example.com/v1/info` for the families you published. Run [the common checks](README.md#acceptance-checks-for-every-guide). Confirm TCP 7444 fails for each address family even with a valid hostname.

## Rollback

After closing the router and stopping publication, remove the dedicated host filter with `sudo nft delete table ip6 notible_public` and remove its persistence entry. Remove both families' inbound rules, stop DDNS and revoke its token, remove DNS records, stop the selected stack and restore LAN. Check the addresses directly during DNS cache expiry.
