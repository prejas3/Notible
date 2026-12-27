# LAN only

## Ports and protocol

Use [compose.yaml](../../deploy/compose.yaml) after the [common preparation](README.md). Set HOST_IP and NOTIBLE_DOMAIN to 192.168.1.10 for this example. Start with `docker compose up -d`. HTTPS sync uses TCP 7443 and the private panel uses TCP 7444. Leave router forwarding, UPnP and public DNS off. For local discovery on Linux use [host networking](../../deploy/compose.host-network.yaml) instead and allow multicast UDP 5353 on the trusted LAN only.

## Secrets

Keep owner credentials and recovery codes in separate protected stores. The named volume holds the database and `/data/tls/self-signed.json` with the private key. The optional storage key belongs outside that volume, mounted read-only using `NOTIBLE_AT_REST_KEY_FILE` before first boot. Back it up separately. Keep the setup log private.

## TLS and first pairing

Read the listening fingerprint and single-use setup code from the server console (`docker compose logs notible-server`) in private. Compare the browser certificate SHA-256 fingerprint **before** entering anything at `https://192.168.1.10:7444`. Create the owner with a unique [password](secrets.md). In Notible open Settings → Sync, choose **No, this is the first**, then **Own server**, type `https://192.168.1.10:7443` and a code from the panel's **Add a device** page, and compare the same fingerprint. Preserve /data/tls across restarts.

For a command-line check copy only the public leaf after comparing with the console, using a fresh temporary directory.

```sh
openssl s_client -connect 192.168.1.10:7443 </dev/null 2>/dev/null | openssl x509 -out lan.pem
openssl x509 -in lan.pem -noout -fingerprint -sha256
# Stop on a mismatch.
curl --fail --cacert lan.pem https://192.168.1.10:7443/v1/info
```

## Hardening checklist

- [ ] Reserve the LAN IP and limit the trusted subnet to managed clients.
- [ ] Disable automatic forwards and separate guest Wi-Fi from the server VLAN.
- [ ] Enable owner TOTP and confirm a backup can be restored.
- [ ] Install the operator filter in [admin](admin.md). Restrict sync before Docker translates packets too.

Adapt the following file as `lan.nft` on a dedicated Linux host. Replace lan0 and the subnet. It drops inbound guest, WAN and IPv6 sync access to local addresses. Keep an independent console, check `sudo nft -c -f lan.nft`, load with `sudo nft -f lan.nft` and persist both tables before Docker starts.

```nft
table inet notible_lan {
  chain protect {
    type filter hook prerouting priority -110; policy accept;
    fib daddr type local tcp dport 7443 iifname "lan0" ip saddr 192.168.1.0/24 accept
    fib daddr type local tcp dport 7443 drop
  }
}
```

## Verify sync and isolation

Run `docker compose ps` and `sudo ss -lntup`. From a guest device run `nc -vz -w 3 192.168.1.10 7443` and repeat for 7444. Both must fail. From a trusted non-operator only 7443 should connect. From outside use the router's actual public addresses and verify neither port answers.

Allow sync from trusted LAN clients and [restrict admin](admin.md) to operators. Deny guest VLANs and WAN access on both ports. Repeat the [acceptance checks](README.md#acceptance-checks-for-every-guide) after restart. A changed pin requires independent verification and re-pairing.

## Rollback

Stop with `docker compose down` and retain the data volume. Remove only this filter with `sudo nft delete table inet notible_lan` and its persistence entry. For a discovery problem switch from the host-network file back to the bridge file.
