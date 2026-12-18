# Traefik with Docker labels

## Ports and protocol

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) and [compose.traefik.yaml](../../deploy/compose.traefik.yaml) on a dedicated Linux Docker host. Complete [preparation](README.md) first. Set PUBLIC_DOMAIN=notes.example.com and ACME_EMAIL, point DNS at your public IP and forward TCP 80 and 443 only.

## TLS and ACME

Use the HTTP challenge on TCP 80 or the DNS alternative below. Both serve clients on HTTPS 443.

## Secrets and account storage

For a fresh deployment initialize storage first. Use the same Compose project throughout. `touch` preserves an existing account file.

```sh
docker compose -f compose.proxy.yaml -f compose.traefik.yaml run --rm --no-deps --entrypoint sh traefik -ec 'umask 077; touch /acme/acme.json; chmod 600 /acme/acme.json'
docker compose -f compose.proxy.yaml -f compose.traefik.yaml up -d
```

The Host rule selects the HTTPS entry point and explicit HTTP upstream port 7443. The [ACME resolver](https://doc.traefik.io/traefik/reference/install-configuration/tls/certificate-resolvers/acme/) uses port 80 for HTTP-01. Use HTTPS links directly. Persist traefik-data and protect acme.json as a private key. The server trusts only Traefik at 172.31.73.2 and private admin Caddy at .4. Admin remains on HOST_IP:7444 with its own [CA](admin.md).

### DNS-01 alternative

In a protected copy of compose.traefik.yaml replace the HTTP challenge argument with `--certificatesresolvers.le.acme.dnschallenge.provider=cloudflare`. Under traefik add this environment mapping and replace its volumes list with the following. Preserve the existing ACME email, storage and resolver labels.

```yaml
    environment:
      CF_DNS_API_TOKEN_FILE: /run/secrets/cloudflare
    volumes:
      - traefik-data:/acme
      - ${DNS_TOKEN_FILE:?set DNS_TOKEN_FILE}:/run/secrets/cloudflare:ro
```

Set DNS_TOKEN_FILE to a mode-600 file containing a [zone-scoped DNS edit and zone read token](https://go-acme.github.io/lego/dns/cloudflare/). Use the copied file for all commands. DNS validation requires outbound DNS and HTTPS. Remove the TCP 80 mapping and forward if you want HTTPS only. Otherwise the web entry point redirects clients to websecure.

## Hardening checklist

- [ ] Keep the socket proxy's pinned digest and restrict access to its internal network.
- [ ] Set ADMIN_OPERATOR_IP and load the host admin filter.
- [ ] Back up acme.json encrypted and restrict Docker group membership.
- [ ] Verify public HTTP redirects with `curl -I http://notes.example.com/` when 80 is enabled.

Keep exposedByDefault false. Never enable the insecure dashboard. Only the socket proxy mounts the Docker socket. Its control network stays internal with no host ports. Container inspection can reveal environment secrets. Use file mounts, pin reviewed images and never share this daemon with unrelated sensitive workloads. A read-only socket mount alone does not restrict Docker API operations.

## Verify sync and isolation

From a network you control outside the LAN, substitute the actual public name. Repeat for each published IP family with `-4` and `-6`. Inspect `docker compose ps` with the active file list and compare the host's `sudo ss -lntup` output with firewall and router mappings.

```sh
curl -fsS https://notes.example.com/v1/info
curl -sS -o /dev/null -w '%{http_code}\n' https://notes.example.com/v1/vaults/test/blobs
for port in 2375 8080 7443 7444; do nc -vz -w 3 notes.example.com "$port"; done
```

Expect server information and 401 without a device token. All listed TCP attempts should fail. Inspect Traefik logs for a successful resolver and no service selection errors. Test the correct Host name and [sync checks](README.md#acceptance-checks-for-every-guide). A different host must not route to Notible. Verify 2375, 8080, 7443 and 7444 are closed from WAN.

## Rollback

Close public ports and DNS. Run `docker compose -f compose.proxy.yaml -f compose.traefik.yaml down` to remove socket access too. Keep ACME state private. Restore the previous LAN configuration.
