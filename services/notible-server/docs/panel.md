# Notible Server owner panel

Open **https://localhost:7444/** on the server. Use the actual management hostname and port if you changed them. The sync listener defaults to 7443 and does not serve the panel. The previous /backups address opens the Backups page. The panel is English only. It follows the system colour scheme until you choose Paper or Night. Only the theme preference is stored in browser local storage.

The panel runs from the installed server. It loads no remote scripts, fonts or styles. It never asks for a workspace key and has no reader for notes or attachments. Usernames, vault IDs, addresses, device names and retained history are private metadata. Protect screenshots and log exports accordingly.

## Finish setup on Status

After creating the owner, sign in and open **Status**. The checklist shows the steps still open. Enable two-factor authentication in **Security** and confirm that you saved the current recovery codes offline. The server records your confirmation for that set. It cannot verify the copy you keep.

Choose a plan in **Exposure**. Start with [pinned LAN access](self-host/lan.md) and add [Tailscale Serve](self-host/tailscale.md) for private remote access. The selection records your plan without changing listeners or firewall rules. Follow the linked guide on the host and check access from a client.

Use **Pairing** to connect your [first device](self-host/moving.md). Review the destination in **Storage**, then use **Backups → Back up now**. Select **Test restore** on a saved backup to exercise recovery without replacing live data. **Verify** alone does not complete this step. See [backup operations](backups.md).

Return to **Status** to check progress. Completed steps disappear. Disk warnings, certificate expiry and the result of a manual update check can still require attention after setup.

## Restrict access before pairing

- **One host.** Keep both listeners on 127.0.0.1. Use HTTPS and check the self-signed SHA-256 fingerprint against the server console over a trusted channel before entering credentials. Prefer a trusted certificate on managed networks.
- **LAN.** Bind adminHost to the host's private interface address, for example 192.168.10.8. Allow inbound TCP 7444 only from your management workstation or management subnet. Open 7443 to the devices that sync. Do not forward the management port through a router or publish it via a public tunnel.
- **Tailscale.** Bind adminHost to the host's tailnet IP. Restrict 7444 to administrators with tailnet grants or ACLs. Allow clients to reach the sync port. The server recognizes 100.64.0.0/10 as private. This address range alone does not establish a Tailscale identity.
- **Proxy or tunnel.** Route only sync traffic to the public hostname. With behindProxy enabled, set trustedProxies to the exact proxy addresses, strip untrusted forwarding headers and supply the real client chain and HTTPS scheme on both listeners. Keep the administration hostname private. For a container, restrict the published host interface as well as the firewall. Host-only cookies span ports, so avoid sharing an admin hostname with untrusted services.

Check **Exposure** for the effective listeners, TLS mode, certificate fingerprint and expiry. **Check listener** opens a TCP connection from the server to its own sync socket and checks database readiness. It cannot verify certificate trust on another device or a remote firewall. From an intended client, request /health over the sync HTTPS endpoint. From an untrusted network, confirm 7444 is unreachable. See [configuration](configuration.md) and [security](security.md).

## First sign-in and recovery

1. On a new installation, use the single-use setup code printed locally. Create the owner with a 12–512 character password. See [accounts](accounts.md) for unattended setup.
2. Save the ten single-use recovery codes offline. They are displayed once. Sign in as owner. Member credentials do not open the owner dashboard.
3. On **Status** or **Security**, choose **Enable 2FA**. Scan the locally generated QR code with a trusted authenticator or enter the setup key below it. Keep both private. Confirm one six-digit code. Confirmation immediately invalidates the first recovery set and ends existing sessions. Save the replacement codes securely offline, then securely dispose of all old copies. Wait for a new authenticator code before signing in again.
4. **Change password** requires the current password and ends browser sessions. It preserves TOTP. **Replace recovery codes** requires a login within five minutes and invalidates the previous sheet. If locked out, select **Use a recovery code** at login, then **Recovery reset** to replace the password, clear TOTP and issue new recovery codes. Enroll again. Account recovery cannot recover a lost workspace encryption key.

Without the server at-rest key, TOTP seeds are plaintext in SQLite and its backups. Use disk encryption and protect backup copies separately. See [backup protection](backups.md#protect-authenticator-secrets).

The browser session uses a Secure, HttpOnly, SameSite=Strict cookie. Sessions expire after 12 idle hours or seven days total. Sign out on shared machines. Five consecutive bad credentials lock an account for 15 minutes. Ten failed login attempts in ten minutes from an IP trigger increasing cooldowns. Successful sign-ins behind the same NAT do not consume that budget. Other operations have their own limits.

## Operate the server

- **Status** reports the running version, uptime, recent device count, logical live bytes, volume space, backup state, certificate and storage warnings. Last seen is authenticated activity. Last snapshot is the current device file's write time, which can reflect a restore. Use Refresh after a CLI operation.
- **Users** creates members and displays their initial recovery sheet once. Deliver it privately. Set a combined live quota in bytes, with zero meaning unlimited. Disabling a member revokes access. Re-enabling does not revive credentials. A member reset invalidates sessions and TOTP and issues a new sheet.
- **Devices** groups devices by user. App versions come from authenticated Notible user agents observed since startup. Unknown means the client did not report one or has not contacted this process. The IP is the recorded pairing address. Rename, revoke one device or sign out all devices of a user. Pair again after revocation.
- **Pairing** generates a single-use code for the selected account and vault. Enter it before the countdown expires. Verify the server fingerprint independently. Transfer the E2E key separately between trusted devices.
- **Tokens** issues server:read, server:admin or vault-specific read-ciphertext tokens. Choose 30, 90 or 365 days, or no expiry. Save the token immediately. After dismissal only its identifier, scope and expiry remain available. Revoke unused tokens. See [scope details](accounts.md#script-tokens).
- **Storage** shows paths, vault usage, retention and up to 500 recent retained device snapshots. Pause the affected device before restoring a revision. The server publishes the selected ciphertext as a new revision. For storage moves select a host-approved target. Environment and secret overrides remain locked.
- **Backups** runs, verifies, tests and restores server versions. Confirm a whole-server restore only after protecting an independent copy. It replaces accounts and workspaces, takes a safety copy and invalidates credentials. Verify the result before reclaiming retired files. See [recovery procedures](backups.md).
- **Settings** shows each supported setting's source. File values saved by the panel are marked as panel values. Environment and secret overrides are locked. File paths for credentials, the encryption mode, proxy trust, container mode and the storage allowlist are host decisions. Use Storage for approved directory moves. Save related settings together. Validation uses the proposed configuration. A stale revision requires refresh. The service writes a private temporary TOML file and replaces config.toml by rename. The serializer rewrites formatting and comments. Keep a separate copy of hand-written comments. A read-only or individually bind-mounted file can prevent replacement. Restart to apply pending settings. Each save records the owner and previous and new values in the audit log.
- **Logs** separates the last 500 in-memory service events from the latest 500 persistent audit entries. Request entries contain method and status, without URLs, headers or bodies. The log level controls collection. Live refresh polls every five seconds. Filter and download the visible selection as NDJSON. Use GET /admin/api/audit?since=0 for older events. Audit retention is 365 days.
- **Updates** shows installed package and schema versions and a timeline of recorded release and configuration changes. **Check for updates** is manual. It requests anonymous pull access and stable numeric tags for ghcr.io/prejas3/notible-server. No local version, browser cookie or device token is sent. The registry sees the server's outbound address. A newer release is optional unless a newer security fix is available. The [security marker](releases.md) keeps important fixes visible through later routine releases. A failed check leaves the previous result and timestamp. Tags alone cannot predict migrations. Read the target release notes, verify a backup, then upgrade on the host. The server never updates itself. Confirm Status and sync a test device after restart.
- **Help** includes connection guides and links to the relevant panel pages.

## Owner API and development

Use the [management session and POST header](accounts.md#management-api). Browser POSTs require the same HTTPS origin. Panel-specific management actions require an interactive owner session. GET overview, listener, settings, history, events, logs and updates expose metadata. POST devices/rename accepts id and name. POST users/reset accepts a member id and password. POST password/change accepts current and password for the signed-in account. POST settings takes the revision from GET settings and a changes object. POST history/restore requires vault, device filename in name, revision and matching confirm. POST updates/check contacts the registry. See [backup endpoints](backups.md) for storage operations.

The editable React sources live in panel/. Run node panel/build.mjs from services/notible-server after installing the repository and server dependencies. Vite compiles the desktop UI controls, theme tokens, brand mark and icons into src/panel-dist/. Include both generated assets and NOTICES.txt when committing a panel update. The runtime needs no frontend build tools.

Run npm run check and npm test. For the browser scenario make playwright-core available to Node and install Edge or set BROWSER_CHANNEL to an installed Chromium channel. Run node panel/browser.mjs. It starts an isolated HTTPS server on loopback with temporary storage, exercises setup and owner workflows, checks browser accessibility names and layout, and prints the temporary screenshot directory. It captures each screen at widths 1024 and 1920 in Paper and Night. Certificate errors are ignored only in that disposable browser context. The scenario closes its process and server and removes its data. It retains the screenshots for review.
