# Deployment checks

## Ports and protocol

The disposable lab uses loopback TCP 443, 7443, 7444 and 18443. WireGuard UDP 51820 stays on its private container network. No router changes are needed.

## TLS

The script issues short-lived fixture certificates and uses a separate Caddy CA. Compare the production pin through an independent console. A successful lab connection conveys no trust in production credentials.

## Secrets

Use a private temporary directory and synthetic credentials only. Do not copy deployment .env files into the test directory. Keep command traces disabled and redact setup codes from logs.

## Hardening checklist

- [ ] Use a disposable host, dedicated volumes and a clean source checkout.
- [ ] Check `docker ps` and `ss -lntup` before and after the run.
- [ ] Ensure test names resolve only in the lab and use no real DNS credentials.

## Verify the deployment

### Without Docker

From the server root, with Node.js 24.16+, dependencies and OpenSSL 3 available, run

```sh
npm run check
node --test test/exposure.test.ts test/container.test.ts
```

[The TLS test](../../test/exposure.test.ts) creates disposable keys and a Node sync server. It checks the LAN fingerprint, verifies an operator certificate, rejects a stale trust root, runs the actual mTLS gateway on loopback and checks both client identity and device authentication. It uses a test authentication adapter. Public CA issuance and DNS propagation require live checks.

### Docker host or Proxmox VM

Use a disposable Linux VM with Docker Compose 2.24.4+, OpenSSL, curl, Bash, Node.js 24, kernel WireGuard support, free loopback ports 443, 7443, 7444 and 18443 and no overlapping example subnets. Do not copy production volumes or secrets. Run from the server root:

```sh
docker build -t notible-server:test .
(umask 022 && bash test/exposure.sh)
```

Use the standard fixture umask inside a private disposable directory. UID 10001 must be able to traverse the mounted certificate directory. Keep production credentials outside the lab.

[The script](../../test/exposure.sh) uses a unique project, temporary credentials and test-only volumes. It removes its project's volumes between variants. It needs registry access for images, Alpine packages and the Caddy DNS module. It renders provider configurations with dummy values, validates the custom DNS provider with a dummy file, then starts the following lab cases.

| Case | Expected result |
| --- | --- |
| LAN | Non-root image, readiness, pairing, encrypted-blob transport round trip and disconnect |
| Own TLS | Same checks with a temporary CA and DNS name verified |
| Caddy local CA | Caddy validates, exports its public root and proxies the round trip |
| nginx | Fixture PEM files in a certbot-shaped directory, nginx syntax check and HTTPS round trip |
| mTLS | Verified round trip with the test identity and denial without it |
| WireGuard | Two containers with NET_ADMIN on an isolated network, fresh keys, handshake and /v1/info over wg0 |

The LAN smoke client accepts its disposable certificate and the WireGuard lab checks reachability. Verify real pins separately before using a device. For manual Caddy tests substitute the lab overlay in [the root export](admin.md), then run `curl --fail --resolve notes.example.com:443:127.0.0.1 --cacert admin-root.pem https://notes.example.com/v1/info`. For manual nginx tests point LE_DIR to a private fixture directory with live/notes.example.com/fullchain.pem and privkey.pem and set ACME_WEBROOT to a separate empty directory.

### Site checks

Record the image digest, network path, expected and actual port bindings, issuer and expiry, allowed and denied clients, and rollback result. Redact credentials, IPs and device identifiers. Run the [common acceptance checks](README.md#acceptance-checks-for-every-guide) for each selected method.

- Check LAN and host-network mDNS, Docker forwarding and admin source filtering from independent networks.
- Test Serve, the Tailscale sidecar and Funnel separately. Verify tailnet-denied and public behavior. Test a real WireGuard phone and ZeroTier membership removal.
- Test Cloudflare Tunnel with service credentials, a denied request, private Access site restriction and no public admin route.
- Test issuance and renewal for built-in HTTP-01 and DNS-01, Caddy HTTP-01 and DNS-01, Traefik, NPM and certbot. Test proxy limits and revocation.
- Check DDNS after an address change, both IP families and actual router filters. Confirm that neither raw sync nor admin bypasses the selected gateway. Verify mTLS rotation with a compatible client.

From a denied device check `nc -vz -w 3 192.168.1.10 7444` with the actual address. It must fail. Confirm `curl --fail --cacert lan.pem https://192.168.1.10:7443/v1/info` succeeds on the allowed path using the verified leaf.

### Distinguish a private panel from a login requirement

1. On the management LAN, verify the certificate fingerprint against the server console. Open the panel on 7444 and confirm that the login page loads. An unauthenticated request to its `/admin/api/status` should return 401.
2. From a separate network with Wi-Fi and private tunnels disabled, check your own configured public address. On a sync-only HTTPS gateway, confirm that `/v1/info` identifies the expected server. Neither `/` nor `/admin/api/status` should serve the panel. Check the proxy routes too. A 401 alone cannot tell you which listener answered.
3. Check TCP 7444 on the gateway and any separately reachable origin, including IPv6 where configured. Expect refusal or timeout. A login prompt, TLS handshake or HTTP 401 on that port means the listener is reachable. For LAN-only installations expect no external sync access either.

Record which network each check used. An isolated proxy test cannot verify the actual router or public firewall.

## Rollback

The script removes its temporary project on exit. If interrupted check `docker compose ls -a` and inspect project labels before cleaning up only its disposable resources. Keep production volumes and other projects intact. Verify the baseline listeners and device sync again.
