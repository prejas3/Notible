# Configuration reference

## Precedence and locks

The process reads defaults, then the flat TOML file `config.toml` in the data directory, then environment variables, then files under `/run/secrets`. The last source wins. Settings are read on startup. Unknown TOML keys, mismatched types, unsupported modes and invalid limits fail startup. Environment strings for booleans are exactly `true` and `false`. Numeric values are non-negative decimal integers.

Use the environment name in lowercase for a secret filename. For example, `/run/secrets/notible_port` containing `8443` overrides `NOTIBLE_PORT` and the TOML setting `port`. Secret file values are trimmed. A setting ending in File holds a **path**. To supply key material from a Docker secret mount the key as `/run/secrets/storage_key` and set `NOTIBLE_AT_REST_KEY_FILE=/run/secrets/storage_key`. The configuration object exposes `locked`, a map from overridden setting to `environment` or `secret`. The future settings panel must disable edits for these entries. It should never show secret contents.

`NOTIBLE_DATA` defaults to `/data`. Relative paths resolve against the service working directory. Bootstrap-only variables are `NOTIBLE_ADMIN_USERNAME` (owner by default), `NOTIBLE_ADMIN_PASSWORD` and `NOTIBLE_ADMIN_PASSWORD_FILE` (takes precedence). See [accounts](accounts.md).

## Settings

| TOML key | Environment | Default | Meaning |
|---|---|---|---|
| name | NOTIBLE_NAME | Notible | Public name in info |
| host | NOTIBLE_HOST | 127.0.0.1 | Literal IPv4 or IPv6 bind address |
| port | NOTIBLE_PORT | 7443 | Sync port, 0 selects a free port |
| adminHost | NOTIBLE_ADMIN_HOST | 127.0.0.1 | Management bind address: LAN, Tailscale (100.64.0.0/10) or loopback only. A wildcard only in container mode |
| adminPort | NOTIBLE_ADMIN_PORT | 7444 | Management port, 0 selects a free port |
| behindProxy | NOTIBLE_BEHIND_PROXY | false | Enable proxy checks on both ports. Accepts true or 1 |
| trustedProxies | NOTIBLE_TRUSTED_PROXIES | empty | Comma-separated literal IP addresses or CIDRs of proxy hops |
| tls | NOTIBLE_TLS | self-signed | self-signed, own, acme or off |
| domain | NOTIBLE_DOMAIN | localhost | Certificate name or IP, DNS name required for ACME |
| certFile | NOTIBLE_CERT_FILE | empty | PEM certificate followed by intermediates for own mode |
| keyFile | NOTIBLE_KEY_FILE | empty | Matching PEM private key for own mode |
| acmeEmail | NOTIBLE_ACME_EMAIL | empty | ACME account contact |
| acmeAgree | NOTIBLE_ACME_AGREE | false | Set true only after accepting the CA terms |
| acmePort | NOTIBLE_ACME_PORT | 80 | Local HTTP-01 challenge port, 1–65535 |
| acmeChallenge | NOTIBLE_ACME_CHALLENGE | http-01 | http-01 or dns-01 |
| dnsProvider | NOTIBLE_DNS_PROVIDER | cloudflare | Supported DNS-01 provider |
| dnsZone | NOTIBLE_DNS_ZONE | empty | Cloudflare zone ID, 32 hex characters |
| dnsTokenFile | NOTIBLE_DNS_TOKEN_FILE | empty | File containing a zone-scoped DNS edit token |
| atRest | NOTIBLE_AT_REST | false | Add server-side AES-256-GCM to stored files |
| atRestKeyFile | NOTIBLE_AT_REST_KEY_FILE | empty | File containing a random 32-byte key as 64 hex digits |
| logLevel | NOTIBLE_LOG_LEVEL | info | info emits startup, request and shutdown events. error emits failures only |
| blobDir | NOTIBLE_BLOB_DIR | data directory + /blobs | Encrypted file volume |
| backupDir | NOTIBLE_BACKUP_DIR | /backups | Parent for version directories |
| backupTime | NOTIBLE_BACKUP_TIME | 03:30 | Local HH:MM daily, or off |
| keepDaily | NOTIBLE_KEEP_DAILY | 7 | Number of daily buckets |
| keepWeekly | NOTIBLE_KEEP_WEEKLY | 4 | Number of weeks starting Monday |
| keepMonthly | NOTIBLE_KEEP_MONTHLY | 6 | Number of calendar months |
| storageTargets | NOTIBLE_STORAGE_TARGETS | empty | Semicolon-separated approved target directories for the owner panel |
| maxBytes | NOTIBLE_MAX_BYTES | 268435456 | One upload in bytes, 1 through 256 MiB |
| maxBlobs | NOTIBLE_MAX_BLOBS | 1000000 | Maximum live names in each vault |
| quotaBytes | NOTIBLE_QUOTA_BYTES | 0 | Maximum live bytes per vault, 0 disables the quota |
| freeBytes | NOTIBLE_FREE_BYTES | 67108864 | Free disk floor in bytes for readiness and uploads |
| requestsPerMinute | NOTIBLE_REQUESTS_PER_MINUTE | 120 | Requests per device per 60-second window |
| polls | NOTIBLE_POLLS | 4 | Concurrent waiting polls per device |
| days | NOTIBLE_DAYS | 30 | Revision, soft delete and feed retention in days, 1–36500 |
| revisions | NOTIBLE_REVISIONS | 50 | Prior revisions retained per name, 1–50 |
| container | NOTIBLE_CONTAINER | false | Set by the Docker image. Lets both listeners bind `0.0.0.0` or `::`, also before onboarding, because the published ports decide exposure. The admin panel still answers LAN clients only. Never set it outside a container. See [Docker](docker.md#exposure-and-the-bind-address) |
| mdns | NOTIBLE_MDNS | true | Answer `_notible._tcp` mDNS questions so Notible lists the server on the same network. Only when the sync listener is on a LAN address or a wildcard, never behind a proxy. In Docker it needs `network_mode: host`. It reveals the server name, port and LAN addresses, never a fingerprint or a code. |

See [backup and storage operations](backups.md) before changing any volume.

## Listener examples

For a LAN, set a specific bind address and a stable name.

```toml
name = "Studio"
host = "192.168.1.10"
domain = "studio.home.arpa"
tls = "self-signed"
```

Self-signed material is generated under `tls/` and reused across restarts. It is valid for 20 years, because devices pin its fingerprint and an expiry would only break pairing. It changes when `domain` changes or the `tls/` directory is lost. Compare the SHA-256 fingerprint with the one from the server console over a trusted channel. Re-pair after a certificate change. For an existing certificate set `tls = "own"`, `certFile` and `keyFile`. Replacements are loaded without a restart: the server checks both files every minute and on SIGHUP, loads a changed pair, and keeps serving the old one while the new certificate and key do not match. The log shows `certificate_reloaded` or `certificate_reload_failed`.

Behind a reverse proxy on the same host, use `tls = "off"`, `host = "127.0.0.1"` or `"::1"`. The proxy must terminate HTTPS. Forward Authorization, Range, conditional headers and Content-Length unchanged. Set its upload limit at least as high as maxBytes and its read timeout above 30 seconds. Forwarded IP headers are ignored by default.

To preserve separate client rate limits set `NOTIBLE_BEHIND_PROXY=1` and `NOTIBLE_TRUSTED_PROXIES=127.0.0.1,::1` or use the exact addresses of your own proxies. Configure each proxy to replace untrusted headers at the edge, append each subsequent hop, preserve Host, and send `X-Forwarded-Proto: https` plus `X-Forwarded-For`. The server requires a trusted immediate peer and walks the address chain from the right until it reaches an untrusted client. Only health bypasses this check. Management also requires a LAN client address. Never include ordinary clients in the trust list. Do not expose the upstream ports directly. Non-loopback HTTP or a wildcard bind during setup requires this explicit proxy configuration. Use a private network between proxy and service.

## ACME

```toml
host = "0.0.0.0"
domain = "sync.example.org"
tls = "acme"
acmeEmail = "operator@example.org"
acmeAgree = true
acmeChallenge = "http-01"
acmePort = 8080
```

Replace the example domain and email first. The client uses Let's Encrypt production. For [HTTP-01](https://letsencrypt.org/docs/challenge-types/), route public TCP 80 to the local challenge port during issuance and renewals. This temporary listener serves only current challenge paths. Keep the sync port separate.

For DNS-01, set `acmeChallenge = "dns-01"`, `dnsProvider = "cloudflare"`, `dnsZone` and `dnsTokenFile`. No incoming port 80 is needed. The service [creates a TXT record](https://developers.cloudflare.com/api/dns/records/methods/create/) under `_acme-challenge` and [removes the specific record](https://developers.cloudflare.com/api/dns/records/methods/delete/) by the returned ID. Restrict the token to that zone. A crash may leave a stale challenge TXT record.

The account key and certificate bundle persist in `tls/`. The server checks ACME material hourly and requests renewal within 30 days of expiry. Successful renewal replaces the active TLS context. A failed background renewal logs an error and retries at the next check. Startup fails if required issuance fails.
