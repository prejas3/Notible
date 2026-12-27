# Built-in TLS

## Ports and protocol

Both listeners use the same certificate but different ports. Use a private LAN or split-DNS route for the panel on TCP 7444. Follow [initial setup](README.md) and [pin verification](lan.md) first. No reverse proxy is required.

| Mode | Start from deploy | Requirements |
| --- | --- | --- |
| Self-signed | `docker compose up -d` | [Default file](../../deploy/compose.yaml), TCP 7443, verify the SHA-256 pin manually. |
| Own certificate | `docker compose -f compose.own.yaml up -d` | [Own file](../../deploy/compose.own.yaml), TCP 7443. Set NOTIBLE_DOMAIN to the certificate name. |
| ACME HTTP-01 | `docker compose -f compose.acme.yaml up -d` | [HTTP challenge](../../deploy/compose.acme.yaml), TCP 443 maps to 7443 and public TCP 80 maps to unprivileged 8080. |
| ACME DNS-01 | `docker compose -f compose.acme.yaml -f compose.acme-dns.yaml up -d` | [DNS override](../../deploy/compose.acme-dns.yaml), TCP 443 only. Cloudflare authoritative DNS. |

## TLS and pinning

For self-signed HTTPS read the SHA-256 fingerprint in the trusted console. From a new directory on a trusted device run the first two commands and compare every byte before the third. Compare the same fingerprint in Notible when you connect a device.

```sh
openssl s_client -connect 192.168.1.10:7443 </dev/null 2>/dev/null | openssl x509 -out pinned.pem
openssl x509 -in pinned.pem -noout -fingerprint -sha256
curl --cacert pinned.pem -fsS https://192.168.1.10:7443/v1/info
```

Changing NOTIBLE_DOMAIN can regenerate the self-signed leaf. Verify the new pin independently and connect the affected devices again.

**Own certificate.** Set CERT_DIR to a protected absolute directory containing fullchain.pem (leaf then intermediates) and matching unencrypted key.pem, readable by UID 10001. Use a DNS SAN matching the client URL. Mount the directory rather than individual files. Replace both files atomically per file, check renewal logs after one minute or send SIGHUP. The process retains its previous certificate on a bad replacement. For a private issuer trust the CA on clients or plan to verify and update pins.

## Secrets and ACME

 Use PUBLIC_DOMAIN=notes.example.com and ACME_EMAIL=operator@example.com with your actual values. Set ACME_AGREE=true only after accepting the Let's Encrypt terms. The server uses production issuance. Confirm DNS and reachability before starting. HTTP-01 listens during the challenge only. Keep the port available for renewals. For DNS-01 set DNS_ZONE to the 32-character Cloudflare zone ID and DNS_TOKEN_FILE to an absolute host file holding a zone-specific DNS edit token readable by UID 10001. Allow outbound HTTPS to the CA and DNS API. Retain the account key and certificate cache under /data/tls. Renewal begins within 30 days of expiry. Monitor failures. [Server configuration](../configuration.md) covers native equivalents.

## Hardening checklist

- [ ] Protect `/data/tls` and restrict private key reads to UID 10001 and trusted operators.
- [ ] Test renewal before expiry and keep private DNS working for the panel.
- [ ] Apply [the admin firewall](admin.md) and never forward TCP 7444.
- [ ] Keep the HTTP challenge port closed when using DNS proof.

## Verify sync and isolation

Run `nc -vz -w 3 notes.example.com 7444` from outside and repeat for 7443 on ACME deployments. Both must fail. Check `curl -fsS https://notes.example.com/v1/info` or the pinned command above for LAN.

For public certificates run `openssl s_client -connect notes.example.com:443 -servername notes.example.com -verify_hostname notes.example.com -verify_return_error </dev/null` and check expiry. Use port 7443 for direct own TLS. Perform [the acceptance checks](README.md#acceptance-checks-for-every-guide). Confirm only the intended ports are forwarded and 7444 stays private. An unauthenticated vault request must fail even with valid TLS.

## Rollback

Close forwards, stop the selected stack, restore the previous certificate and configuration or return to pinned LAN mode. Verify the fingerprint independently and revoke DNS credentials after removing that renewal path.
