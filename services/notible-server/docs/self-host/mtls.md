# Client certificates in front of sync

Use [compose.mtls.yaml](../../deploy/compose.mtls.yaml) for clients that can present a TLS identity. **The current desktop Own server form cannot supply a client certificate.** Choose [Serve](tailscale.md) for normal desktop sync. Test this profile with curl or a compatible managed client. A certificate supplements the normal Notible device token.

The [Node gateway](../../deploy/mtls.mjs) accepts TLS 1.2 or newer on host TCP 443, checks the client against a dedicated CA and sends the stream over a second verified TLS connection to notible-server:7443. It cannot route to the panel. Keep its bridge exclusive to these containers. The gateway sees decrypted HTTP headers and the origin sees a shared source IP. Do not log request data. The separate admin port 7444 uses server TLS, password and TOTP on the private LAN.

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

**Verify.** Only the trusted identity should succeed. Repeat the second command against /v1/vaults/test/blobs without a bearer and expect 401. Check the gateway externally, 7443 closed, and [admin isolation](admin.md). Recreate the gateway and server after certificate renewal. The gateway loads trust files at startup.

**Lost key and rollback.** Revoke the device token immediately. This example has no per-leaf revocation list. For immediate certificate exclusion replace the client CA, issue new leaves for retained clients and restart the gateway. To remove the gateway close 443 first, stop the stack and return to private LAN operation. Never forward raw 7443 as a workaround.
