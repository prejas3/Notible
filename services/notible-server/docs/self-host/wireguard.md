# Self-managed WireGuard

Install [WireGuard tools](https://www.wireguard.com/quickstart/) on a Linux host with reachable UDP 51820. Forward only that UDP port to the host if behind NAT. With CGNAT use a reachable hub or choose [Serve](tailscale.md). The tunnel carries HTTPS to 10.77.0.1:7443. No default route, LAN subnet forwarding or NAT inside the VPN is needed.

1. Choose a non-overlapping subnet. Generate [peer keys](secrets.md). Copy [wg-server.conf](../../deploy/wg-server.conf) to /etc/wireguard/wg0.conf as root, mode 600. Replace both placeholders. Each additional peer gets a unique key and /32.
2. On the phone create a tunnel in WireGuard or import [wg-phone.conf](../../deploy/wg-phone.conf) after substituting its private key, the server public key and your real public endpoint. A QR code for the file contains the private key. Never send it to an online generator. Keep the 25-second keepalive for a NATed phone.
3. Run `sudo systemctl enable --now wg-quick@wg0`. Set OVERLAY_IP=10.77.0.1 in .env. Switch from LAN to [compose.overlay.yaml](../../deploy/compose.overlay.yaml) with `docker compose -f compose.overlay.yaml up -d`. Start Docker publishing only once the address exists. Restrict ingress to wg0 on 7443 and the operator LAN on 7444 using the host's pre-DNAT filter. Deny peer forwarding to other destinations.
4. Compare the new self-signed SHA-256 pin over a trusted channel as in [LAN setup](lan.md). Use a fresh Notible pairing code on a supported client. A phone browser can verify reachability independently of app support.

**Verify.** On mobile data enable the tunnel, check `sudo wg show wg0` for a recent handshake, then open `https://10.77.0.1:7443/v1/info`. Confirm that the panel is inaccessible through the tunnel, sync fails when disconnected and no TCP service is forwarded. Run the [common checks](README.md#acceptance-checks-for-every-guide).

**Rollback.** Revoke lost peers immediately with `sudo wg set wg0 peer PUBLIC_KEY remove` and delete the matching config section. Revoke their Notible device too. Stop the overlay stack before `sudo systemctl disable --now wg-quick@wg0`. Remove UDP forwarding and return to LAN.
