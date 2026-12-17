# Installation and lifecycle

## Prepare the service

1. Copy the complete package, including `package-lock.json`, to a dedicated directory. Install Node.js 24.16+ and run `npm ci --ignore-scripts`. A deployment that omits test tools can use `npm ci --omit=dev --ignore-scripts`.
2. Run as a dedicated, unprivileged user. Create a private, persistent data directory on local storage. Grant that user read/write access to the data directory and read access to its separate secret files. Keep the application and authentication module read-only to the service.
3. Choose a [listener and certificate](configuration.md). The default binds 127.0.0.1 and generates a self-signed certificate. For the default certificate use the name localhost. Set `domain` to the actual DNS name or IP before pairing a device.
4. Connect an authentication adapter. Until that component has completed onboarding, no sync, health, or information endpoint is available. The bootstrap process must run separately.
5. Set `NOTIBLE_DATA` and `NOTIBLE_AUTH_MODULE` in the process environment. Start with `npm start`. Read the listening event for the actual port and certificate fingerprint. Check `GET /health` over the configured connection. A healthy response is `{"ready":true}`.

## Short local exercise

The recommended self-contained exercise is `npm run demo`. For manual HTTP requests, the following POSIX shell example builds a private, temporary adapter with a random device token. It represents a single pre-provisioned test account. Use only a disposable local directory. Never deploy this adapter or enable remote access to the test process.

```sh
umask 077
export NOTIBLE_DATA="$(mktemp -d)"
export NOTIBLE_HOST=127.0.0.1 NOTIBLE_TLS=off NOTIBLE_PORT=7443
export NOTIBLE_AUTH_MODULE="$NOTIBLE_DATA/local.mjs"
export LOCAL_TOKEN="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
cat > "$NOTIBLE_AUTH_MODULE" <<'JS'
export default {
  onboarded: () => Boolean(process.env.LOCAL_TOKEN),
  authenticate(token) {
    if (token === process.env.LOCAL_TOKEN) return { vault: "demo", id: "A" }
  }
}
JS
node src/main.ts &
server_pid=$!
# Wait for the listening event.
curl http://127.0.0.1:7443/health
curl -H "Authorization: Bearer $LOCAL_TOKEN" http://127.0.0.1:7443/v1/devices/me
kill -TERM "$server_pid"
wait "$server_pid"
unset LOCAL_TOKEN
```

Remove the disposable directory after inspection. Use TLS for device connections. In PowerShell, environment variables use `$env:NOTIBLE_DATA` syntax. The automated demo runs on Windows without a shell script.

## Authentication adapter contract

`NOTIBLE_AUTH_MODULE` names a local ES module whose default export implements `Auth` in `src/server.ts`. Treat it as trusted code with the full privileges of the server. Resolve it from a fixed service working directory or use an absolute path.

- `onboarded(): boolean` must return true only after setup completes. A false result prevents binding and blocks new requests if setup state changes.
- `authenticate(token)` synchronously validates expiry, revocation and scope. Return `{id,vault}` for a single authorized device and vault or undefined to deny. IDs use 1–128 ASCII letters, numbers, underscores or hyphens. The adapter owns credential storage. The server checks authorization again after uploads and long polls.
- Optional async `pair(code)` and `rotate(device)` return JSON for the client. The adapter handles one-time use, token generation, invalidation and audit policy. Missing functions yield 501. Throw `Problem` with a safe public message for expected failures. Other errors return generic 500 responses.

## Operation

Run one process per data directory. On startup the service holds an exclusive SQLite writer lock, applies numbered migrations, checks the volume key marker and removes abandoned staging files. Migration errors or a newer schema stop startup. Use a consistent offline copy before upgrading. Keep secrets separate.

SIGINT and SIGTERM stop new work and wake long polls. The service allows ten seconds for open HTTP connections, then closes remaining sockets, waits for handlers and any certificate renewal, and closes SQLite. A supervisor should allow extra time for an in-progress ACME order. Request logs are newline-delimited JSON on stdout and startup errors go to stderr. Configure rotation in the supervisor.
