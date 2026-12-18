# Self-managed WireGuard

## Ports and protocol

Reserve a non-overlapping 10.77.0.0/24. Forward UDP 51820 alone to the Linux host and permit that port in its ordinary input policy. The phone routes only 10.77.0.1/32 through WireGuard. No TCP forwarding or masquerading is needed. With CGNAT choose a reachable hub or [Serve](tailscale.md).

## Secrets and peers

On Debian run `sudo apt install wireguard-tools qrencode nftables`. Generate keys on each endpoint where possible. For an offline phone import, use a protected workstation and separate files.

```sh
umask 077
mkdir "$HOME/wg-notible" && cd "$HOME/wg-notible"
wg genkey | tee server.key | wg pubkey > server.pub
wg genkey | tee phone.key | wg pubkey > phone.pub
```

Copy [the server template](../../deploy/wg-server.conf) to `/etc/wireguard/wg0.conf` as root, mode 600. Replace SERVER_PRIVATE_KEY and PHONE_PUBLIC_KEY with the corresponding single lines. In [the phone template](../../deploy/wg-phone.conf) substitute PHONE_PRIVATE_KEY, SERVER_PUBLIC_KEY and the public endpoint. Save as phone.conf mode 600. Display `qrencode -t ansiutf8 < phone.conf` only on a private terminal, import it in WireGuard, then clear the terminal history and retire the import copy. The QR contains a private key. Keep the 25-second NAT keepalive.

Apply the firewall below first. Run `sudo systemctl enable --now wg-quick@wg0`. To add a laptop append a separate [Peer] with its own PublicKey and AllowedIPs = 10.77.0.3/32. Reload from the persistent file in Bash with `sudo bash -c 'wg syncconf wg0 <(wg-quick strip wg0)'`. For loss run `sudo wg set wg0 peer PUBLIC_KEY remove`, remove that stanza on disk too and revoke the paired device.

## TLS and startup

Complete [LAN onboarding](lan.md), stop that stack and preserve the data volume. Set `OVERLAY_IP=10.77.0.1` in deploy/.env. [Compose](../../deploy/compose.overlay.yaml) publishes HTTPS at `10.77.0.1:7443` and admin on localhost. Use [operator forwarding](admin.md). The tunnel protects packets, while the pinned certificate verifies the sync server.

Use a root-owned checkout in `/opt/notible/deploy` with Python 3, iproute2 and Docker Compose. [The service](../../deploy/notible-overlay.service) requires Docker and the VPN daemon. [Its readiness check](../../deploy/wait-overlay.sh) waits for the configured IP on the intended interface because daemon readiness alone can precede address assignment. Use wg0 as shown.

```sh
sudo install -m 644 notible-overlay.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now notible-overlay.service
sudo systemctl status notible-overlay.service
ip -4 addr show dev wg0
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
openssl s_client -connect 10.77.0.1:7443 </dev/null 2>/dev/null | openssl x509 -out overlay.pem
openssl x509 -in overlay.pem -noout -fingerprint -sha256
curl --fail --cacert overlay.pem https://10.77.0.1:7443/v1/info
nc -vz -w 3 10.77.0.1 7444
nc -vz -w 3 10.77.0.1 22
```

Expect server info and two failed connections. Check `sudo nft list table inet notible_overlay` for drops and `docker compose -f compose.overlay.yaml ps` for only the two expected bindings. Check `sudo wg show wg0` for a recent handshake while the phone uses mobile data. Pair with a fresh code, [sync both ways](README.md#acceptance-checks-for-every-guide) and verify that disconnecting the tunnel removes access.

## Rollback

Run `sudo systemctl disable --now notible-overlay.service` then `docker compose -f compose.overlay.yaml down`. Disable the dedicated tunnel with `sudo systemctl disable --now wg-quick@wg0` and remove the UDP forwarding rule. Only after retiring all protected interfaces remove the table with `sudo nft delete table inet notible_overlay` and its persistence entry. Restore LAN, check its fingerprint and confirm the overlay endpoint is gone.
