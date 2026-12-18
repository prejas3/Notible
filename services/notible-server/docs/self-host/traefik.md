# Traefik with Docker labels

Use [compose.proxy.yaml](../../deploy/compose.proxy.yaml) and [compose.traefik.yaml](../../deploy/compose.traefik.yaml) on a dedicated Linux Docker host. Complete [preparation](README.md) first. Set PUBLIC_DOMAIN=notes.example.com and ACME_EMAIL, point DNS at your public IP and forward TCP 80 and 443 only.

```sh
docker compose -f compose.proxy.yaml -f compose.traefik.yaml up -d
```

The Host rule selects the HTTPS entry point and explicit HTTP upstream port 7443. The [ACME resolver](https://doc.traefik.io/traefik/reference/install-configuration/tls/certificate-resolvers/acme/) uses port 80 for HTTP-01. Use HTTPS links directly. Persist traefik-data and protect acme.json as a private key. The server trusts only Traefik at 172.31.73.2 and private admin Caddy at .4. Admin remains on HOST_IP:7444 with its own [CA](admin.md).

**Harden.** Keep exposedByDefault false. Never enable the insecure dashboard. Only the socket proxy mounts the Docker socket. Its control network stays internal with no host ports. Container inspection can reveal environment secrets. Use file mounts, pin reviewed images and never share this daemon with unrelated sensitive workloads. A read-only socket mount alone does not restrict Docker API operations.

**Verify.** Inspect Traefik logs for a successful resolver and no service selection errors. Test the correct Host name and [sync checks](README.md#acceptance-checks-for-every-guide). A different host must not route to Notible. Verify 2375, 8080, 7443 and 7444 are closed from WAN.

**Rollback.** Close public ports and DNS. Run `docker compose -f compose.proxy.yaml -f compose.traefik.yaml down` to remove socket access too. Keep ACME state private. Restore the previous LAN configuration.
