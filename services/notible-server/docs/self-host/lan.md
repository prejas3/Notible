# LAN only

Use [compose.yaml](../../deploy/compose.yaml) after the [common preparation](README.md). Set HOST_IP and NOTIBLE_DOMAIN to 192.168.1.10 for this example. Start with `docker compose up -d`. HTTPS sync uses TCP 7443 and the private panel uses TCP 7444. Leave router forwarding, UPnP and public DNS off. For local discovery on Linux use [host networking](../../deploy/compose.host-network.yaml) instead and allow multicast UDP 5353 on the trusted LAN only.

## Establish trust

Read the listening fingerprint and single-use setup code from the server console (`docker compose logs notible-server`) in private. Compare the browser certificate SHA-256 fingerprint **before** entering anything at `https://192.168.1.10:7444`. Create the owner with a unique [password](secrets.md). In Notible choose Own server, check `https://192.168.1.10:7443`, compare the same fingerprint and pair. Preserve /data/tls across restarts.

For a command-line check copy only the public leaf after comparing with the console, using a fresh temporary directory.

```sh
openssl s_client -connect 192.168.1.10:7443 </dev/null 2>/dev/null | openssl x509 -out lan.pem
openssl x509 -in lan.pem -noout -fingerprint -sha256
# Stop on a mismatch.
curl --fail --cacert lan.pem https://192.168.1.10:7443/v1/info
```

**Harden and verify.** Allow sync from trusted LAN clients and [restrict admin](admin.md) to operators. Deny guest VLANs and WAN access on both ports. Repeat the [acceptance checks](README.md#acceptance-checks-for-every-guide) after restart. A changed pin requires independent verification and re-pairing.

**Rollback.** Stop with `docker compose down`, remove LAN firewall exceptions and retain the data volume. For a discovery problem switch from the host-network file back to the bridge file.
