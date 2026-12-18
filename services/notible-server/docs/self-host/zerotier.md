# ZeroTier private network

## Ports and protocol

Create a private network in [Central](https://docs.zerotier.com/start/) using an unused subnet such as 10.88.0.0/24. Allow outbound UDP including 9993 and peer traffic. Restrictive NAT may require relaying. No inbound router mapping is required. HTTPS sync uses TCP 7443 inside the overlay.

## Secrets and enrollment

On a supported Linux distribution review the installer before running it. Install nftables and apply the host filter below **before** authorizing clients.

```sh
curl -fsSLo zerotier-install.sh https://install.zerotier.com
less zerotier-install.sh
sudo bash zerotier-install.sh
sudo systemctl enable --now zerotier-one
sudo env ZT_NETWORK_ID=0123456789abcdef sh zerotier.sh
sudo zerotier-cli info
sudo zerotier-cli listnetworks
```

Use your network ID from deploy. [The join script](../../deploy/zerotier.sh) disables default routes, global routes and managed DNS. Keep `/var/lib/zerotier-one/identity.secret` and `/var/lib/zerotier-one/authtoken.secret` root-only. Never clone identity files across live nodes. Protect Central with MFA. No Central token belongs in Compose.

Compare node IDs out of band. Assign 10.88.0.1 to the server and individual managed IPv4 addresses to clients. On a dedicated network replace the default allow rule in Central with [zerotier.rules](../../deploy/zerotier.rules). Review the [rule syntax](https://docs.zerotier.com/rules/) and save before authorizing clients. It permits ARP, requires authorized IPv4 addresses, permits TCP to the server's sync port and ACK-bearing replies from that port. The rules are stateless. Keep the host filter even if Central enforces this policy. Verify the interface name and substitute it for ztabcdef12 throughout.

## TLS and startup

Complete [LAN onboarding](lan.md), stop that stack and preserve the data volume. Set `OVERLAY_IP=10.88.0.1` in deploy/.env. [Compose](../../deploy/compose.overlay.yaml) publishes HTTPS at `10.88.0.1:7443` and admin on localhost. Use [operator forwarding](admin.md). The tunnel protects packets, while the pinned certificate verifies the sync server.

Use a root-owned checkout in `/opt/notible/deploy` with Python 3, iproute2 and Docker Compose. [The service](../../deploy/notible-overlay.service) requires Docker and the VPN daemon. [Its readiness check](../../deploy/wait-overlay.sh) waits for the configured IP on the intended interface because daemon readiness alone can precede address assignment. Replace both wg-quick@wg0.service references with zerotier-one.service and the final wg0 argument with the actual interface from zerotier-cli listnetworks.

```sh
sudo install -m 644 notible-overlay.service /etc/systemd/system/
sudo systemctl edit --full notible-overlay.service
sudo systemctl daemon-reload
sudo systemctl enable --now notible-overlay.service
sudo systemctl status notible-overlay.service
ip -4 addr show dev ztabcdef12
```

After a delayed boot check `sudo journalctl -u notible-overlay.service -b`. A missing IP causes a timeout and retry. Fix the address or authorization and run `sudo systemctl restart notible-overlay.service`. After a Docker-only restart or interface replacement restart this unit too. Avoid starting Compose separately at boot.

## Hardening checklist

- [ ] Use a dedicated overlay and restrict membership to known keys. Disable LAN routing and bridging.
- [ ] Load [overlay.nft](../../deploy/overlay.nft) before admitting peers. It affects **all** wg0 and zt* ingress. Narrow it to the actual dedicated interface on a shared host.
- [ ] Run `sudo nft -c -f overlay.nft` then `sudo nft -f overlay.nft` from a separate console. Persist it before network startup. It allows only local IPv4 TCP 7443 before Docker DNAT and drops other ingress including forwarded traffic and IPv6. Keep other host bindings on that port closed.
- [ ] Keep direct routing to Docker bridges disabled and revoke both VPN and Notible credentials on device loss.

## Verify sync and isolation

From a managed peer with the tunnel enabled run the following. Compare the SHA-256 fingerprint with the private server console before using the leaf. An existing certificate might name the previous LAN IP. In that case use its verified DNS SAN with curl `--resolve` or provision a matching certificate before pairing. Never silently replace a saved pin.

```sh
openssl s_client -connect 10.88.0.1:7443 </dev/null 2>/dev/null | openssl x509 -out overlay.pem
openssl x509 -in overlay.pem -noout -fingerprint -sha256
curl --fail --cacert overlay.pem https://10.88.0.1:7443/v1/info
nc -vz -w 3 10.88.0.1 7444
nc -vz -w 3 10.88.0.1 22
```

Expect server info and two failed connections. Check `sudo nft list table inet notible_overlay` for drops and `docker compose -f compose.overlay.yaml ps` for only the two expected bindings. Test again from a deauthorized node and verify the network rejects it. Pair with a fresh code, [sync both ways](README.md#acceptance-checks-for-every-guide) and verify that disconnecting the tunnel removes access.

## Rollback

Run `sudo systemctl disable --now notible-overlay.service` then `docker compose -f compose.overlay.yaml down`. Remove authorization in Central and run `sudo zerotier-cli leave 0123456789abcdef` with your real network ID. Only after retiring all protected interfaces remove the table with `sudo nft delete table inet notible_overlay` and its persistence entry. Restore LAN, check its fingerprint and confirm the overlay endpoint is gone.
