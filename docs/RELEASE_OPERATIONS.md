# Notible release and update operations

Last confirmed: 2026-12-28

## Current release

- The public updater reports `1.3.0` (checked 2026-12-28). The next release is `1.3.1`.
- Cloudflare R2 bucket: `notible-updates`.
- Objects are uploaded at the bucket root; do not create a version subfolder.
- Public update manifest: `https://updates.szymonjankiewicz.com/latest.json`.
- `latest.json` points the Windows updater to the signed NSIS installer:
  `https://updates.szymonjankiewicz.com/Notible_1.3.0_x64-setup.exe`.
- Intended rule: old installers stay in the bucket and are never removed by a release. No script in this repo deletes or lifecycle-expires bucket objects; uploads are manual (dashboard or `wrangler r2 object put`).
- Checked 12.10.2026 with read-only HEAD requests, this is not what the bucket holds: `Notible_<v>_x64-setup.exe` returns 404 for every version from 0.22.0 to 0.81.2 (0.80.2 among them), 200 for 0.81.3 through 0.96.0. Cause outside the repo; see "Old installers" below.

The updater package for `1.3.0` uses the standard six-file layout.

- `Notible_1.3.0_x64-setup.exe`
- `Notible_1.3.0_x64-setup.exe.sig`
- `Notible_1.3.0_x64_en-US.msi`
- `Notible_1.3.0_x64_en-US.msi.sig`
- `latest.json`
- `SHA256SUMS`

## Tauri updater decisions

- Updating from `0.22.0` to `0.23.0` is an in-place update; users do not need to uninstall first.
- This is not a byte-level delta update. The signed updater downloads the signed installer artifact and replaces the installed application.
- The same Tauri signing key pair must be used for future releases. Never generate a replacement key unless the public key is intentionally rotated and the update path is planned.
- The public key is stored in `src-tauri/tauri.conf.json`.
- The private key remains local at `%USERPROFILE%\.notible\notible.key`. Never commit it, upload it, or paste it into chat.
- The matching public-key file is also kept locally at `%USERPROFILE%\.notible\notible.key.pub` for operator verification. It is not uploaded as a release artifact.
- The private key is password-protected. A release build must have the key available through `TAURI_SIGNING_PRIVATE_KEY` and its password available locally to the signing process.

## Release procedure

1. Update app version metadata and run `npm run release:check`. Complete the [server compatibility gate](#server-compatibility-gate) before signing. Keep the server package unchanged for app-only releases.
2. Run `npm test`, `npm run build:test-host` (the front end that ships) and `npm run build:core`.
3. Close all running Notible instances before `npm run tauri build`; a running `notible.exe` or installed `NotibleApp.exe` can lock the release binary and cause Windows error 5.
4. Build with the existing Tauri private key and enter its password when requested.
5. Confirm both installers and both `.sig` files exist.
6. Run `npm run release:updater-package` for the NSIS installer with the MSI passed as `--extra-artifact`; this creates `latest.json`, both signatures and both SHA-256 entries in one step.
7. Confirm the MSI and its signature are present in the same publish folder.
8. Run `npm run release:validate-package`; it must confirm exactly six files, both installer hashes, the manifest version and the signed NSIS URL.
9. Upload all six objects directly into the root of the `notible-updates` R2 bucket. Replace `latest.json` and `SHA256SUMS` when prompted.
10. Verify `latest.json` reports the new version and the signed NSIS URL before testing “Check for updates”.
11. Push the version's commit to the public repo (`origin`, github.com/prejas3/Notible), then create the GitHub Release from `release/<version>/updater/`. Attach only the exe, the msi and `SHA256SUMS`; no `.sig`, no `latest.json`. R2 stays the updater's source.
    `gh release create vX.Y.Z --repo prejas3/Notible --target main --title "Notible X.Y.Z" --latest --notes-file <notes.md> Notible_X.Y.Z_x64-setup.exe Notible_X.Y.Z_x64_en-US.msi SHA256SUMS`
    For the notes, use the English `notes` from `latest.json` (without internal tracker references), under a short header covering Windows x64, NSIS or MSI, the official page and self-updating installs. Check the downloaded exe's SHA-256 against `SHA256SUMS`.

## Server compatibility gate

Every app candidate must pass with the oldest supported server and the newest stable build or candidate. Keep every protocol shipped by a stable server in the preceding 12 months plus the current stable protocol. Add a run for each intermediate protocol if the endpoints no longer cover them all. Keep the v1 0.1.0 pre-public fixture as an additional baseline while v1 is supported.

Run from the app release checkout. On a disposable Linux Docker host with Node 24.16+ and Docker Engine 28+, preload verified immutable images. For the first release use the retained VM 104 image ID below as the lower bound. On a replacement host restore the archived image first. Later substitute reviewed image digests. Build a candidate only for pending server changes.

```sh
node plugins/notible-sync/self-check.mjs
cargo test --manifest-path src-tauri/Cargo.toml --lib sync_http::tests
oldest=sha256:8974b9a011f88ea1f7156c4b49e952573d102723d9a0bd6790c728599fa274ff
docker build -t notible-compat:candidate services/notible-server
node scripts/sync-server-compat.mjs "$oldest" notible-compat:candidate
```

The script uses two disposable containers, random loopback ports, temporary owner files and the actual plugin transport with a Node HTTPS adapter in place of desktop IPC. It verifies the leaf from each container, pairs via the CLI, round-trips an encrypted snapshot, reads the change feed, checks invitations against discovery, leaves and confirms rejection. It requires distinct versions. Run desktop and Rust checks on the app build host if the Docker host lacks Rust. Record the app revision, image IDs, versions and results. Block signing on failed or missing runs. Never use a production data mount.

## Sync release check

Every sync failure we have had, replayed (NO-466). Run it before a release that changes Core, the Sync plugins or the server, on Windows, on the commit to be released:

```sh
npm run sandbox:build
export NOTIBLE_RELEASED_EXE=<debug build of the last released app>
npm run test:sync-release
```

It takes about 11 minutes on a computer with 16 logical processors (5 scenarios at once; `SUITE_JOBS` changes that). It is not part of `npm test`. It opens disposable sandboxes and a loopback server only, needs no Docker, and stops only what it started. The server's container has its own gate, above.

- The released app: `git archive v1.3.0`, unpacked into a new folder outside the repository, then `npm ci` and `npm run sandbox:build` there. Keep that `NotibleApp.exe` for later runs. The released plugins are unpacked from Git by the command.
- After a release, change `RELEASED_PLUGINS` and `RELEASED_APP` in `scripts/cdp/sync-suite/run.cjs`, and build the new released app.
- `ok` passed. `KNOWN` fails because of a defect with its own card, and the line says which. `FAIL` names the scenario and the rule it broke; the log folder is printed at the start. A scenario marked known that passes is a failure too: remove its mark.
- `again … alone`: Windows' credential store can lose entries when many programs use it at once. A scenario that failed only because its pairing was missing there runs once more by itself. Any other failure in it stands.
- A release needs 0 failed, and a decision about each `KNOWN`.
- `npm run test:sync-release -- --list` shows each scenario with its cards. `-- <word>` runs only names with that word. `-- --against <commit> [--app <exe>]` runs the scenarios on older plugins and an older app, to see that they fail there.

A pass needs every chosen scenario to have run and checked something. `npm run test:sync-suite-rules` (part of `npm test`, needs no app) shows that each rule below can fail.

After each scenario the same rules are checked: no note or edit is lost without a copy of that very item, devices in one place hold the same data (items, links, deletions and plugin data), further syncs change and send nothing, the encryption key is in no log, export or server file, and Sync works or says why and what to do. A scenario that may lose something names the exact texts. New scenarios go in `scripts/cdp/sync-suite/cases/`.

## Canonical local release layout

Only the current release package is intended for upload:

`release/<version>/updater/`

It contains exactly two signed installers, two `.sig` files, `latest.json` and
`SHA256SUMS`. Older local installers belong in an archive and must not be mixed
with the upload directory. The Cloudflare R2 bucket remains flat: these six
objects are uploaded at its root, without a version subfolder.

## Release notes in latest.json

`latest.json`'s `notes` is the `## <version>` section of `docs/RELEASE_NOTES.md`,
cut to 8000 characters by `scripts/release-notes.mjs` (on whole lines, with "…" if it is ever longer). `CHANGELOG.md` is
not read: it stopped at 0.77.5 and shipped that text to every update until
12.10.2026. `npm run release:updater-package` and `release:manifest` fail when the
section is missing, and `release:validate-package` fails when the notes differ
from it. `npm run test:quality` runs `scripts/release-notes-check.mjs`.

## Bundled MCP server and Node runtime

`mcp-server/` ships inside the installer (`bundle.resources` in `src-tauri/tauri.conf.json`): `index.js`, `lib.js`, `package.json`, `node_modules` (production install) and `runtime/node.exe`. The runtime is Node v24.21.0; its source, SHA-256, signer and update steps are in `mcp-server/runtime/README.md`, which is not bundled. Before a release, check that `runtime/node.exe` still matches the hash recorded there. To update it, follow the procedure in that README, then run `mcp-server/test.js` under the new runtime.

## Old installers (checked 12.10.2026, HEAD only)

Probed `https://updates.szymonjankiewicz.com/Notible_<v>_x64-setup.exe`:

- 404: 0.22.0, 0.23.0, 0.24.0, 0.26.2, 0.31.4, 0.40.0, 0.50.0, 0.61.2, 0.71.6, 0.77.5, 0.79.2, 0.80.0, 0.80.1, 0.80.2, 0.80.3, 0.81.0, 0.81.1, 0.81.2.
- 200: 0.81.3, 0.81.4, 0.81.5, 0.81.6, 0.81.8, 0.81.11, 0.82.0 through 0.82.12, 0.83.0, 0.83.1, 0.83.7, 0.84.1, 0.87.6, 0.90.6, 0.93.0, 0.94.2, 0.95.0, 0.95.1, 0.96.0.
- `_x64_en-US.msi`, same probes: 404 for every probed version up to 0.81.0, 200 for 0.82.12 through 0.96.0. 0.81.1 to 0.81.11 MSIs were not probed.

Nothing in this repo removes objects, so the cause is outside it. Check in the
Cloudflare dashboard (R2 → `notible-updates`):

1. **Object lifecycle rules** (bucket Settings): a rule that expires or deletes
   objects. Remove it or make it match only temporary prefixes.
2. **Object listing**: search for `Notible_0.80.2` and `Notible_0.22.0`. If they
   are absent, a manual cleanup removed them. If present under another name or
   prefix, the sync from the old release layout is what differs.
3. Recover what can be recovered: re-upload the signed `.exe`/`.msi` and `.sig`
   from the local release archive (`release/<version>/updater/` or the
   `Notible_<v>_*` files kept on the build machine). Do not regenerate a `.sig`.

Stable link (proposal, not built): the release step could also upload the same
signed NSIS file as `Notible_latest_x64-setup.exe`, overwritten each release.
Cost: about 9 MB of storage that does not grow (overwrite), one extra Class A
write per release. R2 egress is free. Cloudflare's R2 pricing applies; check it
before adopting. The website can use `latest.json` instead, so this is optional.

## Plugin release channel

Core release objects above are never mixed with plugin release objects. A
plugin is published under `plugins/<plugin-id>/<channel>/` with its own
`manifest.json` and versioned ZIP package. Use the plugin package generator
and validation described in `docs/PLUGIN_UPDATES.md`; do not replace Core's
`latest.json` when publishing a plugin. Plugin signing keys are separate from
the Tauri updater key.

## Development limitation on this Windows machine

- `npm run dev` starts only the Vite frontend.
- The desktop development command is `npm run tauri dev`.
- On this machine, Windows Application Control blocks Rust `build-script-build` processes during debug builds, especially `tauri-plugin-opener`, with OS error `4551`.
- This is an environment policy issue, not an npm or signing-key issue. The production release and full test suite can still succeed after using the release build path and closing locked app processes.

## 0.23.0 changes included

- Desktop “Check for updates” is enabled and reports provider errors.
- Version 0.23.0 added provider status checks and optional cloud connections. These integrations have since been removed.
- The editor floating toolbar is wider and preserves the selected text while changing the font.
