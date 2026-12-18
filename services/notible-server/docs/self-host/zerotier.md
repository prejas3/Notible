# ZeroTier private network

Use [ZeroTier Central](https://docs.zerotier.com/start/) to create a private network on a separate managed range, for example 10.89.0.0/24. Install the client on the Linux host and authorized devices. Allow outbound UDP including 9993 and peer traffic per your network policy. No inbound router mapping is required. Restrictive NAT can force relaying.

1. On the host run `sudo env ZT_NETWORK_ID=0123456789abcdef sh zerotier.sh` with the real ID. [The join script](../../deploy/zerotier.sh) disables managed default routes, global routes and DNS changes. Join each client separately. Check node identities out of band before authorizing them. Protect the service's identity.secret and local control token. No Central API key belongs in Compose.
2. Assign the server 10.89.0.10. Check `sudo zerotier-cli listnetworks`. Set OVERLAY_IP=10.89.0.10 and start [compose.overlay.yaml](../../deploy/compose.overlay.yaml) with `docker compose -f compose.overlay.yaml up -d` after the interface is ready. Allow overlay clients only TCP 7443 on this address. Keep TCP 7444 on the operator LAN. Disable bridging and subnet routes.
3. Check `https://10.89.0.10:7443` in the app, compare its certificate with the server console and pair using the private panel. The VPN identity alone does not grant a device token.

**Verify.** Check [the sync round trip](README.md#acceptance-checks-for-every-guide), then test from a nonmember and a deauthorized device. Neither should reach /v1/info. Confirm no panel or router mapping exists on the overlay.

**Rollback.** Stop the overlay stack, deauthorize the node, run `sudo zerotier-cli leave 0123456789abcdef` with the actual ID, revoke the Notible device and restore the LAN stack.
