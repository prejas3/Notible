# Publishing a plugin to the Notible community market

The catalog and the full submission procedure now live in a dedicated public
repo:

**https://github.com/prejas3/notible-market** — see its `CONTRIBUTING.md`.

In short:

1. **Package** — your build produces `plugin.json` and `<id>.zip` (zip root
   holds `plugin.json` + the `entry` file, no top-level folder; 50 MiB / 1000
   entries / 10 MiB per file; no symlinks or `..`). `id` is namespaced
   lowercase and identical everywhere.
2. **Publish a GitHub Release** on your plugin's *public* repo with both files
   as assets named exactly `plugin.json` and `<id>.zip`. The client always
   reads `releases/latest/download/…`, so "latest" must point at the release
   users should get. A newer release ships an update — no re-review.
3. **Open a PR** to `prejas3/notible-market` adding one entry to `catalog.json`.
   On merge, CI validates, regenerates `index.json` and uploads it to R2.

Notible does not host or sign community plugins. Every install shows the user a
warning that the plugin is not reviewed by Notible for that version.

Set `minCoreVersion` to at least the first Notible version that ships your
`apiVersion` (for example plugin API 1.30 needs Notible 1.0.0). The table is in
`scripts/plugin-core-floor.mjs`.

## Official plugins in this repo

Official plugins (`plugins/notible-*`) are released with one command from the
repo root:

```sh
node scripts/release-plugin-repo.mjs [--dry-run] <plugins dir> "<release notes>"
```

It runs the plugin's self-check, refuses a version that already has a release
and a `minCoreVersion` older than the plugin's API needs, commits the files to
`prejas3/<dir>` and creates the GitHub Release. Commits to the plugin repos and
to `prejas3/notible-market` use the GitHub noreply identity
`SzymonJ <62844653+prejas3@users.noreply.github.com>`, never a personal
address; the script sets it in its own clone and refuses to push otherwise.
`--dry-run` does everything in a temporary clone, prints the commit author and
pushes and publishes nothing. `npm run test:plugin-package` checks every
`plugins/*/plugin.json` against the same `minCoreVersion` table.
