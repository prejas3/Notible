# Accounts, pairing, credentials and recovery

See the [browser owner panel](panel.md) for setup, security, access guides and administration.

## Ownership and first use

Each account starts with a private vault. The owner manages accounts, policies and device authorization. A member can create additional vaults, pair devices into their vaults and revoke their own devices. A paired credential identifies one device record in one vault. Pair separately for another vault. A vault never contains a server-readable encryption key. **Keep the workspace recovery key separately from the account recovery sheet.**

Choose one bootstrap method.

- **Interactive setup.** Start on a LAN or loopback address. The console prints one `setup_code` event. Open the admin root, verify the certificate fingerprint, enter the current code, and create the owner. The code only lives in memory until use or restart. The console event is the single intentional exception to secret-free logging. Restrict container log access. The setup page displays ten one-time account recovery codes.
- **Secret file.** Mount a file readable only by the service, for example `/run/secrets/admin_password`. Set `NOTIBLE_ADMIN_PASSWORD_FILE` to its path. A single terminal newline is ignored. Alternatively use `NOTIBLE_ADMIN_PASSWORD`. The file wins. `NOTIBLE_ADMIN_USERNAME` defaults to `owner`. Only a database without an owner consumes this bootstrap password. Remove it from the service environment after initialization. Log in and call `POST /admin/api/recovery` within five minutes to obtain a fresh recovery sheet. Unattended startup never prints recovery material.
- **Local shell.** Provide the same password file variable to `notible-server admin set-password [username]`. It creates the first owner or replaces an existing password. Save the codes printed to your private terminal. Do not pass passwords in command arguments or commit secret files.

Usernames are case-insensitive, 1–64 ASCII letters, digits, dots, underscores or hyphens. Passwords must be 12–512 characters. The server uses [Node Argon2id](https://nodejs.org/docs/latest-v24.x/api/crypto.html) with individual 16-byte salts, 64 MiB of memory and one lane. Startup calibrates three to nine passes toward 250 ms. Up to four hashes run concurrently.

## Management API

Use HTTPS on the separate admin listener (7444 by default). Direct clients must have a loopback, private, unique-local, link-local or carrier-grade NAT address (100.64.0.0/10, the range Tailscale gives its devices). In proxy mode the validated forwarded address controls access. Cookies are scoped to a host, not a TCP port. Only the admin listener accepts them. Keep untrusted services on a different hostname.

Use the prefix `/admin/api/`. For every POST send `X-Notible-Admin: 1` and a JSON object up to 4096 bytes with Content-Length. Send `{}` for empty requests. Browser origins must match the HTTPS host and port. Cross-origin access is disabled. Start with `POST login` and retain the returned `__Host-notible` cookie in a private cookie jar. It is Secure, HttpOnly, SameSite=Strict, path /. Sessions expire after 12 idle hours or seven days total. Sign out with `POST logout`.

| Method and suffix | Input and effect |
|---|---|
| POST setup | `{code,username,password}`. Once only. Returns id, vault and recovery array. |
| POST login | `{username,password,totp?}` or `{username,recovery}`. A recovery code replaces both factors once and invalidates earlier sessions. |
| GET me | Current account and vault IDs. |
| POST recovery | Replace all ten recovery codes within five minutes of login. Save the new array immediately. |
| POST password | Only after recovery login. Send `{password}`. Clears TOTP, invalidates sessions and outstanding pairing codes, and returns new recovery codes. |
| POST totp/start | Obtain a base32 secret and authenticator URI. Import it locally. Never send it to a QR generation website. |
| POST totp/confirm | Send `{secret,code}` from enrollment. A valid six-digit code enables TOTP, invalidates sessions and replaces the recovery sheet. Wait for a new code before logging in. |
| POST vaults | Create a vault for the signed-in user. |
| GET users | Owner. List user IDs, vaults, quotas, disabled and MFA flags. |
| POST users | Owner. Send `{username,password}`. Deliver the returned recovery sheet privately, then have the member regenerate it. |
| POST users/update | Owner. Send `{user,disabled,quota}` with the member ID, boolean and combined live byte limit across vaults (0 for unlimited). Disabling invalidates sessions, pending codes, paired devices and read-ciphertext API tokens for the member's vaults. Enabling does not revive revoked credentials. |
| GET devices | List own device IDs, vaults, names, times and last pairing addresses. Owner sees all devices. |
| POST pair | `{vault}`. Members may choose their own vaults. Owner can provision for any active account. |
| POST devices/revoke | `{id}` with device ID. Removes all rotated credentials for this device. |
| POST devices/revoke-all | Members revoke all their devices. Owner supplies `{user}`. Also invalidates unredeemed pairing codes. |
| GET status | Database readiness and setup state. |
| GET tokens | Owner. API token IDs, scopes, expiry and revocation timestamps. No secrets. |
| POST tokens | Owner. `{scope,days}`. Copy the returned token once. |
| POST tokens/rotate or tokens/revoke | Owner. `{id}`. Rotation immediately invalidates the old API token and keeps its original expiry. |
| GET audit?since=0 | Owner. Up to 1000 JSON lines ordered by sequence. Resume after the last seq. |

TOTP uses [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html), SHA-1, six digits and a 30-second step. The previous and next time steps accommodate minor drift. Previously accepted steps cannot be replayed. Keep the system clock synchronized. With optional at-rest encryption, a separate per-account derived key protects TOTP seeds with AES-GCM. Without it, protect the database volume itself. Passwords use salted hashes. Session, pairing, recovery and bearer credentials are stored as SHA-256 digests.

## Pair a device

1. Obtain the vault ID using `GET me` or `user list`. Create a code using `POST pair` on the admin listener or `device pair VAULT` locally. The code has eight grouped base32 characters, expires in ten minutes and can be used once.
2. Give the new device the sync URL, verified TLS fingerprint and pairing code through a private channel. A trusted device can append the encryption key locally in the fragment of a pairing link. The server issues only the code. Never submit the key, a complete pairing URL or its fragment.
3. On the sync listener send `POST /v1/pair` with `{"code":"ABCD-EFGH","name":"Device 2"}`. Only these fields are accepted. Use a generic name. The result contains `device`, `vault`, credential `id`, `token`, `scope` and `expires`. Store the token in the device credential store. Name the device snapshot using `device`, not the credential ID.
   A paired device can make a code for its own vault with `POST /v1/devices/me/pair` (Notible's **Add a device**). It builds the pairing link itself, with the encryption key in the fragment, so the key never reaches the server. Five codes per minute per device. Revoking that device does not revoke devices it added. Review the device list.
4. Send the token as `Authorization: Bearer …` on sync calls. Device tokens start with `nts_d_` and carry 32 random bytes encoded as base64url. Each use refreshes a 180-day sliding expiry. `POST /v1/devices/me/rotate` returns a replacement. The prior token remains valid for five minutes for retries. Revocation overrides this window.

## Script tokens

API tokens start with `nts_a_` and have the same random length. Choose one scope and an expiry of 30, 90, 365 or 0 days. Zero deliberately means no expiry. Prefer a short lifetime. Use a bearer header and the usual admin POST header for writes.

- `server:read` permits GET status, users and devices on the admin listener.
- `server:mcp` permits limited GET status, devices and storage, POST updates/check for registry metadata, POST devices/revoke for one device and POST backups at the configured destination. See [management MCP](mcp.md). It cannot change storage, install updates, pair devices, manage tokens or read vaults.
- `server:admin` permits management including user, device and token administration and audit access. Keep it as private as an owner credential. It can issue other tokens. Interactive account actions still require a session.
- `vault:VAULT_ID:read-ciphertext` permits GET listing, downloads and changes only for the named vault on the sync listener. It cannot pair, write, lease or rotate a device token.

Login counts failed credentials only. Pairing, setup and TOTP confirmation count attempts. Each has a separate limit of ten per IP per ten minutes with increasing cooldowns. Five consecutive failures lock the account for 15 minutes. An unknown username receives the same login error. Audit records include actor IDs, times, successful and failed access events, credential lifecycle events, manual backup and restore, and nonsecret setting changes at panel save and startup. They are retained for 365 days. Device IPs are cleared after 14 days of inactivity. Protect audit exports as private metadata.

## Local CLI

Use `node src/cli.ts` from the package directory or the installed `notible-server` executable. In a container use `docker exec notible-server notible-server status` when the executable is installed. Commands use the same data directory and at-rest key as the running service. Shell access grants management authority. Protect stdout when generating credentials.

```text
notible-server status
notible-server admin set-password [username]
notible-server admin reset-password [username]
notible-server user list
notible-server device pair VAULT
notible-server device list
notible-server device revoke DEVICE_ID
notible-server device revoke-all USER_ID
notible-server token create SCOPE [30|90|365|0]
notible-server token list
notible-server token rotate TOKEN_ID
notible-server token revoke TOKEN_ID
notible-server history VAULT device-DEVICE_ID.json
notible-server restore VAULT device-DEVICE_ID.json REVISION
notible-server backup [PRIVATE_DESTINATION]
notible-server backup list
notible-server backup verify BACKUP_ID
notible-server backup test BACKUP_ID
notible-server backup restore BACKUP_ID
notible-server backup prepare
```

Token creation defaults to 30 days. History lists retained revisions. Restore appends a new change using the selected ciphertext. Pause the writer first. See [backups and storage](backups.md) for verified copies, the weekly restore drill, retention, disk moves and full recovery.

## Recovery decisions

- **Lost password or authenticator.** Sign in with an unused recovery code and set a new password. Alternatively use the local reset command with a new password file. The owner is the default target. Re-enroll TOTP, save the replacement sheet and review issued tokens. Password changes alone do not revoke device or API credentials.
- **Lost device.** Revoke its ID now. Connect a replacement with a new code and the encryption key from a trusted device or offline recovery sheet. Revocation cannot erase the lost device's local data or replace a compromised encryption key.
- **All devices lost.** The server can return encrypted data to a newly paired device. It cannot return the key. Account recovery codes cannot decrypt notes. Without the encryption key the data is unrecoverable.
- **Server lost.** Existing devices keep their local workspaces. Rebuild and re-pair them, or recover the server data and any separate at-rest key. Verify new certificate pins out of band.
