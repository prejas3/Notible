# Generate and store secrets

## Ports and protocol

Key generation needs no inbound ports. Issue tokens locally through the CLI or over the protected HTTPS panel on TCP 7444. Keep credentials off public sync routes.

## Secrets

Work on a trusted host outside the checkout. Use a new private directory and a password manager. Never paste secrets into chat, screenshots or shell arguments. Skip keys for methods you do not use.

```sh
umask 077
mkdir "$HOME/notible-private" && cd "$HOME/notible-private"
openssl rand -base64 36 > owner.password
openssl rand -hex 32 > storage.hex
wg genkey | tee server.key | wg pubkey > server.pub
wg genkey | tee phone.key | wg pubkey > phone.pub
```

Prefer generating the phone key on the phone and transferring only its public key. For first boot enter the owner password interactively with the setup code, or mount the password read-only and set NOTIBLE_ADMIN_PASSWORD_FILE to its container path. Remove the bootstrap mount after setup. Enable TOTP, keep recovery codes offline. The optional storage key must be chosen before first use and backed up separately. See [Docker secrets](../docker.md#settings-and-secrets).

### Notible credentials

From deploy with the LAN stack running, issue only the needed scope. For other stacks add the same Compose file arguments used to start them. The output contains the one-time token.

```sh
umask 077
docker compose exec -T notible-server notible-server token create server:mcp 30 > "$HOME/notible-private/management.json"
docker compose exec -T notible-server notible-server token list
# Replace TOKEN_ID with the non-secret ID to retire it.
docker compose exec -T notible-server notible-server token revoke TOKEN_ID
```

Use [management MCP](../mcp.md) only for administration. Device tokens come from the panel's **Add a device** page and a code redeemed by the client. Never invent them or give a client an owner token. The encryption key travels from device to device. Generate Tailscale auth keys, DNS API tokens, tunnel credentials and Access service tokens in their providers' consoles, scoped to a single purpose. Store them in restricted files, rotate on suspected exposure and revoke old grants.

## TLS for a client CA and one client

Run CA operations offline. The first command prompts for a CA key passphrase. Generate each client's key and CSR locally, transfer only the CSR for signing, then return the signed leaf.

```sh
openssl req -x509 -newkey rsa:3072 -sha256 -days 1825 -subj /CN=Notible-Clients \
  -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign \
  -keyout clients.key -out clients.pem
openssl req -new -newkey rsa:2048 -nodes -subj /CN=laptop-01 -keyout laptop.key -out laptop.csr
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'extendedKeyUsage=clientAuth' 'keyUsage=critical,digitalSignature' > client.ext
openssl x509 -req -in laptop.csr -CA clients.pem -CAkey clients.key -CAcreateserial \
  -days 90 -sha256 -extfile client.ext -out laptop.pem
openssl verify -purpose sslclient -CAfile clients.pem laptop.pem
```

Protect laptop.key like a password. Send only clients.pem and any signed CRL to the gateway. Keep the CA private key, serial file and revocation database offline. See [mTLS](mtls.md) for rotation.

## Hardening checklist

- [ ] Store keys outside the repository and restrict read access to required identities.
- [ ] Record token scopes and expiry dates. Separate client and server signing authorities.
- [ ] Keep recovery codes and the storage key separate from encrypted backups.

## Verify storage and access

Check `stat -c '%a %n' "$HOME/notible-private"/*` for unintended group or world reads. Confirm the verified client certificate passes the OpenSSL command above. Compare `ss -lntup` before and after generation. No new listener should appear. From a denied client `nc -vz -w 3 192.168.1.10 7444` must fail.

## Rollback

Revoke unused tokens by ID, remove abandoned bootstrap mounts and invalidate leaked credentials. Reissue a compromised client identity and revoke the old one. Never discard an active storage key or replace it without a tested recovery plan.
