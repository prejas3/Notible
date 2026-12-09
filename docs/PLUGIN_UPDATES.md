# Notible plugin updates

Notible has **two independent channels**: the application installer
(`Notible.exe`) and community plugins. They share no manifest, versioning or
trust.

## Core channel (`Notible.exe`)

The Tauri updater reads `latest.json` from a fixed HTTPS address
(`https://updates.szymonjankiewicz.com/latest.json`). The Windows installer is
signed with the Tauri updater key, and an application update never installs or
updates any plugin. This channel has its own signing key and is the only place
in the project where something is signed. See
[BUILD_AND_RELEASE.md](./BUILD_AND_RELEASE.md) for the release procedure.

## Plugin channel: the community model

Modelled on Obsidian. **Notible does not host or sign community plugins.**
Authors host them on GitHub Releases, and the market is a moderated catalogue
of *pointers*, not an artifact repository.

### Catalogue

The catalogue lives in a separate **public** repository:
[`github.com/prejas3/notible-market`](https://github.com/prejas3/notible-market).
Its `catalog.json` (schema v2) is the only record of what is on the market.
Each entry holds pointers only:

```json
{
  "id": "somedevs.kanban",
  "name": "Kanban",
  "author": "SomeDevs",
  "description": "A board view for tasks.",
  "repo": "somedevs/notible-kanban",
  "minCoreVersion": "0.80.0",
  "apiVersion": "1.11"
}
```

A submission is a pull request to that repository. After a merge to `main`, a
GitHub Action validates `catalog.json`, generates `index.json` and uploads it
to `https://updates.szymonjankiewicz.com/plugins/index.json`. `index.json`
carries only catalogue metadata and `repo`: no package URLs, sizes or hashes.
The app validates the downloaded `index.json` with its own copy of the v2
validator (`src/core/extensions/update.ts`), a runtime gate on every user's
machine.

### Hosting by the author

The author publishes a **GitHub Release** with two assets named exactly
`plugin.json` and `{id}.zip`. The client always reads them from
`https://github.com/{repo}/releases/latest/download/plugin.json` and
`.../releases/latest/download/{id}.zip`, without the GitHub API and so
without rate limits. "latest" must point at the release users should get;
publishing a newer release is an update, with no new review.

`plugin.json` is the plugin's ordinary manifest (`id`, `name`, `version`,
`apiVersion`, `minCoreVersion`, `entry`). There is no signature and no
separate update manifest. `{id}.zip` has `plugin.json` at its root, at most
50 MiB, 1000 entries and 10 MiB per file, with no symlinks and no `..` paths.

### Installation

The client resolves each catalogue entry to its GitHub release, checks the
`id` and Core/API compatibility, and installs the ZIP with the Rust command
`install_plugin_zip` **behind a trust dialog**. The dialog says plainly that
Notible has not reviewed this version of the plugin and that it is code with
full access to the workspace. The community install path has no package
integrity check (no signature, no hash). The **All** tab marks such a plugin
as `unsigned`.

Review happens **before** publication, through the pull request to
`github.com/prejas3/notible-market`. The full procedure is in that
repository's `CONTRIBUTING.md`; a summary is in
[PLUGIN_SUBMISSION.md](./PLUGIN_SUBMISSION.md) and in the "Publishing"
section of the developer pack.

## What was removed

All plugin signing code is gone: `TRUSTED_RELEASE_KEYS`, Ed25519
verification, `verify_package_signature`, signed update manifests,
`VITE_NOTIBLE_PLUGIN_UPDATE_KEYS`, the R2 paths
`plugins/<id>/<channel>/manifest.json`, and the `release:plugin-update` /
`release:plugin-market` scripts in their old role. A key file at
`~/.notible/notible-plugins.key` may remain on disk; it is unused and needs no
rotation.

## Local development without a network

A plugin can be developed as a folder with `plugin.json` and a local ESM entry
point (`loadLocalPluginDirectory`), or installed from a hand-picked ZIP. Both
paths are explicit trust in JS/TS code. The extractor requires `plugin.json`
at the root, rejects traversal, absolute paths, duplicates and symlinks, caps
the entry count and sizes, writes to a staging folder and moves it atomically
to `app_data/plugins/<id>/versions/<version>`, never overwriting an existing
version.

## Trust

A plugin is trusted JS/TS code with access to the Data API. The lack of a
signature changes nothing in the desktop threat model: installing a plugin
has always been a conscious act of trust. The trust dialog and the pull
request review are a procedural layer, not a sandbox.
