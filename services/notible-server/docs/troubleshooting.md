# Troubleshooting

| Symptom | Checks and recovery |
|---|---|
| Startup fails before any port opens | Read `detail` in the `startup_failed` line: a setting error names the setting, a system error gives its code (`EADDRINUSE`: the port is taken; `EACCES`: permissions). Confirm Node 24.16+, dependencies, the service working directory, the selected LAN addresses and proxy settings. Try `npm run demo` in a development copy to isolate the transport. |
| Configuration changes have no effect | Restart the process. Inspect higher-priority environment variables and secret filenames. Check the locked-source map without printing secret values. TOML names are case-sensitive. |
| SQLite lock or schema error | Check for another instance using the directory. Use a local disk and matching binary version. Do not delete the lock, WAL or journal while a process is active. |
| Readiness returns 503 or upload returns 507 | Check database write permission, free space and the disk floor. Compare live bytes and name count with limits. Deleted and replaced files still use disk until pruned. |
| Certificate mismatch | Stop the connection. Compare the console fingerprint out of band and verify the host and certificate chain. Check for a changed data directory, certificate renewal or an unexpected proxy before updating a pin. |
| ACME failure | Check domain resolution, server time, account email, terms acceptance and inbound port 80 forwarding for HTTP-01. For DNS-01 verify the zone ID, DNS permissions and TXT propagation. Avoid repeated issuance attempts during CA rate limits. |
| 401, 403 or 404 | Verify token validity, the vault from devices/me and exact device ID in the snapshot name. Check the account and token scope. Verify trusted proxy headers and the LAN address for admin calls. |
| 409 or 412 | Check lease expiry and whether the same retry key was reused for another operation. Fetch the current revision, reconcile locally and issue a new conditional request. |
| 410 after time offline | Discard the feed cursor, page through all current names and resume at the first page's sequence. |
| 411, 413 or 422 | Verify that your proxy preserves Content-Length, the body fits the configured maximum and the digest is of the encrypted bytes. |
| Long polls disconnect | Set the upstream timeout above 30 seconds. Retry from the last processed sequence. Obey per-device request and open-poll limits. |
| Truncated or corrupt download | Discard incomplete bytes. Check the underlying volume and secret file. Do not bypass client authentication or discard a good device copy. Restore from a known good revision where possible. |

For a support report include the package version, platform, HTTP status, event name and reproduction steps using synthetic data. Omit tokens, keys, certificate private material, URLs containing identifiers, the data directory and any actual workspace data.
