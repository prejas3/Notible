# Notible Server releases

The first public version is **1.0.0**. Version 0.1.0 was the development image. Server and desktop release schedules are independent. An app-only release does not change this package, image or registry tags.

## Compatibility

Use semantic versioning for the server. Bump patch for fixes, minor for backward-compatible additions and major for breaking server changes. A package major can change for operational reasons while retaining HTTP v1. Keep additive protocol changes on `/v1`. Expose optional operations through [discovery](api.md) and preserve baseline sync for clients unaware of those operations.

Each desktop release must speak every protocol shipped by a stable server during the previous 12 months plus the current stable protocol. If the last stable server carrying v1 ships in June 2027, clients must retain v1 at least through June 2028. Announce retirement and offer a migration path first. Test each desktop candidate against the oldest supported image and the newest image. Record the exact digests and results before release.

## Debian base licence exception

The server application is MIT licensed. The image retains Debian 13 as an
OS-level exception. Debian packages, including GPL and LGPL components,
remain under their own terms. Read the notices in
`/usr/share/doc/<package>/copyright` inside the image. Match the package
versions in the image SBOM to [Debian sources](https://sources.debian.org/)
or the [Debian snapshot archive](https://snapshot.debian.org/). When
redistributing images, provide corresponding source as required by each
licence.

## Server checklist

- [ ] Review Debian security updates before each release. Refresh the Node
  image digest for base OS fixes and check the exact [tini version](https://packages.debian.org/trixie/tini)
  on amd64 and arm64. Rebuilding with unchanged pins skips OS upgrades.
  Check both images for copyright files and corresponding source availability.
  [Verify the cosign signature and inspect the SBOM](docker.md#verify-an-image)
  for the published digest.

- [ ] Change the version in package.json and its lockfile together. Run `npm version X.Y.Z --no-git-tag-version` in the server package. Check upgrade and rollback requirements, including the database schema.
- [ ] Set `securityFix` in package.json explicitly for each release. Use true for a security fix and false for ordinary releases. Document affected versions, mitigations and upgrade steps.
- [ ] Run `npm ci`, `npm run check`, `npm test` and the [deployment checks](self-host/checks.md). Verify the panel and `/v1/info` show the same version. Record the app interoperability run.
- [ ] In the standalone server repository the container workflow checks `vX.Y.Z` against the package version. Stable images receive exact, minor, major and latest tags. Prereleases receive only their own tag. Review the image signature and SBOM before rollout.
- [ ] For a stable security release the workflow also publishes `security-X.Y.Z` on the same image. Retain the exact version and marker in GHCR. Verify both resolve to the same digest. The panel's manual check marks an uninstalled security release as important even after a later optional release. Recheck after upgrading. The registry check never installs software.

Review backups, migrations and [rollback](docker.md#roll-back-one-version) separately from wire compatibility.
