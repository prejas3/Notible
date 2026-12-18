# Client certificates in front of sync

Use [compose.mtls.yaml](../../deploy/compose.mtls.yaml) for clients that can present a TLS identity. **The current desktop Own server form cannot supply a client certificate.** Choose [Serve](tailscale.md) for normal desktop sync. Test this profile with curl or a compatible managed client. A certificate supplements the normal Notible device token.

## Ports and protocol

The [Node gateway](../../deploy/mtls.mjs) accepts TLS 1.2 or newer on host TCP 443, checks the client against a dedicated CA and sends the stream over a second verified TLS connection to notible-server:7443. It cannot route to the panel. Keep its bridge exclusive to these containers. The gateway sees decrypted HTTP headers and the origin sees a shared source IP. Do not log request data. The separate admin port 7444 uses server TLS, password and TOTP on the private LAN.

## TLS and origin verification

Use the same DNS name for the client and the verified upstream. The gateway must trust the origin issuer and the client issuer independently.

## Secrets and mounted files

1. Complete [onboarding](lan.md) and generate [the client CA and one client](secrets.md). Set PUBLIC_DOMAIN=notes.example.com. Set CERT_DIR to an absolute directory readable by UID 10001 containing exactly the following files.

   | File | Contents |
   | --- | --- |
   | fullchain.pem | Server leaf for PUBLIC_DOMAIN and intermediates |
   | key.pem | Matching server private key |
   | origin-ca.pem | Trusted root for the origin's server certificate |
   | clients.pem | Dedicated client CA public certificate |

2. Do not mount the client CA private key or client private keys. Both containers use the same server identity. Start `docker compose -f compose.mtls.yaml up -d`. Permit 443 only from intended networks. No other proxy, router rule or Docker port should offer a route around the gateway to raw 7443.
3. On the client, verify the server with its trusted root. First run without a client identity, then with one. Repeat with an unrelated client issuer.

```sh
curl --fail --cacert origin-ca.pem https://notes.example.com/v1/info
curl --fail --cacert origin-ca.pem --cert laptop.pem --key laptop.key https://notes.example.com/v1/info
```

## Revocation and renewal

Keep the issued public leaves, serial file and [client-ca.conf](../../deploy/client-ca.conf) with the offline CA from [secrets](secrets.md). The optional PEM `clients.crl` is loaded at gateway startup. Without this file the gateway trusts all valid leaves from clients.pem. For a lost laptop revoke its device token immediately. In the offline CA directory use [OpenSSL ca](https://docs.openssl.org/master/man1/openssl-ca/) as follows. Keep index.txt across all revocations.

```sh
umask 077
touch index.txt
openssl ca -config client-ca.conf -revoke laptop.pem
openssl ca -config client-ca.conf -gencrl -out clients.crl
openssl crl -in clients.crl -noout -verify -CAfile clients.pem -nextupdate
```

Transfer only the signed CRL to CERT_DIR, readable by UID 10001. Recreate the gateway with `docker compose -f compose.mtls.yaml up -d --force-recreate mtls`. Test the lost identity on a controlled fixture and a retained identity. Refresh the seven-day CRL before expiry using the last two commands every five days, even without new revocations. An expired list can block all clients. Use a calendar alert for the offline signer. Generate a new CSR per client before day 75 and repeat the signing commands. Keep signing keys offline.

For automated server renewal install the following as a root-owned executable certbot deploy hook on a dedicated host. Set the private certificate directory in .env to `/etc/notible/mtls`. Keep the two trust bundles and CRL there. This assumes a stable issuing root and direct UID mapping. Review origin-ca.pem before any CA change.

```sh
#!/bin/sh
set -eu
[ "$RENEWED_LINEAGE" = /etc/letsencrypt/live/notes.example.com ] || exit 0
cd /opt/notible/deploy
for item in fullchain privkey; do
  target=fullchain.pem
  if [ "$item" = privkey ]; then target=key.pem; fi
  install -o 10001 -m 400 "$RENEWED_LINEAGE/$item.pem" "/etc/notible/mtls/$target.new"
  mv "/etc/notible/mtls/$target.new" "/etc/notible/mtls/$target"
done
docker compose -f compose.mtls.yaml up -d --force-recreate --wait
```

## Hardening checklist

- [ ] Keep TCP 7443 unpublished and restrict admin using [the operator filter](admin.md).
- [ ] Use unique client keys and a dedicated issuer. Back up the revocation database.
- [ ] Monitor CRL nextUpdate and both certificate expiries. Confirm the renewal timer runs.
- [ ] For HTTP 429 isolate untrusted clients and follow [shared pairing recovery](funnel.md#recover-from-shared-pairing-limits).

## Verify sync and isolation

From outside run `nc -vz -w 3 notes.example.com 7443` and repeat on 7444. Both must fail. Only the trusted identity should succeed. Repeat the second command against /v1/vaults/test/blobs without a bearer and expect 401. Check the gateway externally, 7443 closed, and [admin isolation](admin.md). Recreate the gateway and server after certificate renewal. The gateway loads trust files at startup.

## Rollback

For a compromised CA replace the client CA, issue new leaves for retained clients and restart the gateway. To remove the gateway close 443 first, stop the stack and return to private LAN operation. Never forward raw 7443 as a workaround.
