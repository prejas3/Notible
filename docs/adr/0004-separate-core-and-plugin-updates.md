# ADR-0004: Separate update channels for Core and plugins

Status: **Accepted** (the principle still holds)

Date: 2026-08-07

> **Note, 2026-09-09:** Core and plugin channels stay separate, but plugin
> *distribution* moved to a community model like Obsidian's: hosting on
> GitHub Releases, review through a pull request to the market catalogue,
> and **no plugin signing** (the Ed25519 signature, `keyId` and signed update
> manifest below are gone). See [PLUGIN_UPDATES.md](../PLUGIN_UPDATES.md).

## Context

Notible already has the Tauri updater for the application installer.
Plugins are loaded JS/TS code and must be able to change version without
replacing all of Core. A shared manifest or a shared signing key would mix
release cycles and widen the damage if one channel were compromised.

## Decision

We keep two independent channels:

1. **Core**: the existing Tauri updater, `latest.json`, the Windows installer
   and the Tauri signature. An update may replace the application, but it
   never installs new plugins by itself.
2. **Plugins**: a plugin catalogue in the same Cloudflare R2, under a separate
   path such as `plugins/<plugin-id>/<channel>/manifest.json`, with packages
   in version folders. A plugin manifest holds the API version, the
   compatible Core range, the package URL, size, SHA-256 and an Ed25519
   signature.

Signing keys are separate. The Tauri key cannot sign plugin packages, and the
plugin key cannot sign Core installers.

## Plugin install and update rules

1. Core downloads the manifest over HTTPS.
2. It checks the schema, id, channel, Core/API compatibility and a trusted
   `keyId`.
3. It verifies the manifest signature and the SHA-256 of the downloaded
   package.
4. It unpacks the plugin into a staging folder without overwriting the active
   version.
5. It activates the new version only once it is fully prepared; an `onload`
   error rolls back to the previous version.

Plugin versions are stored apart from the Core version. A Core update does
not remove the plugin folder or plugin data, and a plugin update does not
touch the Core database except through the public Data API.

## Consequences

- R2 can hold Core and plugins together, but uploads and manifests are
  separate.
- Each plugin needs its own key trust policy.
- A catalogue of active versions, staging and rollback is needed before the
  external loader is enabled.
- A package hash alone is not enough: it protects integrity relative to the
  manifest, so the manifest must be signed with a key pinned in Core.
