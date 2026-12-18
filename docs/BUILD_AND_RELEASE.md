# Repository layout, builds and releases

The first document to read when the question is "what is in this repository,
and how do I build it".

## 1. The app: Core and plugins

The repository holds one application: a minimal Core (SQLite, sync plumbing,
recovery, the UI host) plus the built-in plugins, loaded through the public
`@notible/plugin-api` (see [CORE_PLUGIN_BOUNDARY.md](./CORE_PLUGIN_BOUNDARY.md)
and [plugin-api/](./plugin-api/)). Further plugins can be installed from a
folder or a ZIP in Settings → Plugins.

- Frontend: `src/core/`, `src/product/`, `plugins/builtin/`, `packages/plugin-api/`.
- Entry point: `src/product/test-host/` (`test-host-main.tsx` →
  `UnifiedTestHostApp` → `CoreOnlyApp` with its slots wired up).
- Vite: `vite.test-host.config.ts`. There is no dev server with real data in a
  browser, because the app needs Tauri IPC (`invoke`).
- Tauri: **`src-tauri/tauri.conf.json`** is the default config (no
  `--config`). Product name `Notible`, identifier `com.notible.app`, updater
  and signing enabled.
- The built-in plugins and the ones active on a fresh install are listed in
  `plugins/builtin/index.ts` and `src/product/matrix-controller.ts`
  (`DEFAULT_BUILTIN_SELECTION`).
- UI rules for Settings screens: [SETTINGS_UI_GUIDELINES.md](./SETTINGS_UI_GUIDELINES.md).

**Backend:** Rust (`src-tauri/src/*.rs`: SQLite, sync, recovery, AI, calendar
OAuth, the MCP bridge), `src-tauri/Cargo.toml`, icons, `mcp-server/` (the
bundled MCP server), `server/` (the optional Cloudflare Worker for sign-in,
market and sync), `packages/plugin-api/`.

A third config, `src-tauri/tauri.core.conf.json` (`Notible Core Test`,
`com.notible.app.core-test`), is a separate, smaller diagnostic build: Core
without any plugins, for testing the Core/plugin boundary. It is not a
release build.

The pre-plugin domain application was removed on 2026-09-03; its code is in
the git history only.

## 2. Development builds

| Goal | Command |
|---|---|
| Browser preview (no data: no Tauri IPC) | `npm run dev:plugins` |
| Full desktop app (Tauri, with data) | `npm run tauri:dev` or `npm run tauri:test-host:dev` |
| Core only (no plugins, diagnostics) | `npm run tauri:core:dev` |
| Debug exe for sandboxes and scenario tests | `npm run sandbox:build` |

A plain `npm run tauri:dev` uses the real `%APPDATA%\com.notible.app` data
and, since 0.98, hands its launch to an installed Notible that is already
running. Use `NOTIBLE_TEST_APP_DATA_DIR=<temp folder>` or a sandbox
([AGENT_SANDBOX.md](./AGENT_SANDBOX.md)) for anything that should not touch
your own data.

After a fresh clone, run `npm run setup:node-runtime` once. It downloads
Node v24.21.0 (`win-x64/node.exe` from nodejs.org, SHA-256 checked) to
`mcp-server/runtime/node.exe`. The file is git-ignored, and without it
`cargo check` / `tauri dev` fail (`bundle.resources`). The version and hash
live in `mcp-server/runtime/README.md` and `scripts/fetch-node-runtime.mjs`
(change them together). `scripts/release-build.ps1` runs this step itself.

## 3. Building a release (6 files: setup.exe/.sig, msi/.sig, latest.json, SHA256SUMS)

Run the [server compatibility gate](RELEASE_OPERATIONS.md#server-compatibility-gate)
for every app release. The following version changes apply only to the app.
Notible Server follows its [own release process](../services/notible-server/docs/releases.md).

Releases use `src-tauri/tauri.conf.json` (the default config). This is the
maintainer's procedure; it needs the private updater key.

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml`; `npm run release:check` checks they match.
2. Add the maintainer's release checklist and local changelog entries (kept
   outside git) **and** a `## <version>` section in `docs/RELEASE_NOTES.md`;
   `release:check` requires all of them. **`docs/RELEASE_NOTES.md` must always
   be in English**: it is built into the app and shown to users
   (Settings → About → Release notes), and `release:check` rejects a section
   with Polish diacritics.
3. Make sure the signing key is in place:
   `%USERPROFILE%\.notible\notible.key` and `notible.key.pub`. The script asks
   for the key's password interactively; never store it in a file.
4. Run:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release-build.ps1
   ```
   The script checks the version, builds with `npm run tauri:build`, signs,
   packs `latest.json` and `SHA256SUMS`, and checks the package is complete.
   The output lands in `release/<version>/updater/`: exactly 6 files.
5. Upload the contents of `release/<version>/updater/` to
   `https://updates.szymonjankiewicz.com/` (outside this repository).
6. After the upload, push the version commit to the public repository and
   create a GitHub Release from the same folder, with only the exe, the msi
   and `SHA256SUMS` (no `.sig`, no `latest.json`):
   `gh release create vX.Y.Z --repo prejas3/Notible --target main --title "Notible X.Y.Z" --latest --notes-file <notes.md> Notible_X.Y.Z_x64-setup.exe Notible_X.Y.Z_x64_en-US.msi SHA256SUMS`.
   Details: [RELEASE_OPERATIONS.md](./RELEASE_OPERATIONS.md), step 11.

Since 0.98 both installers register Notible under **Open with** for `.md` and
`.markdown` (never as the default app): the NSIS hook
`src-tauri/nsis/markdown-open.nsh` and the WiX fragment
`src-tauri/wix/markdown-open.wxs`, wired in `src-tauri/tauri.conf.json`
(`bundle.windows.nsis.installerHooks`, `bundle.windows.wix.fragmentPaths`).
Change the two together. After installing a release build, check once that
Explorer's **Open with → Notible** on a `.md` file opens it as a note in the
running window, and that uninstalling removes the entry.

### Windows Authenticode (NO-142)

The SignPath workflow is on the `signing` branch pending SignPath Foundation approval. The local release procedure above uses Tauri updater signatures.

**Selected option — SignPath Foundation.** The Foundation offers free signing for eligible public MIT-licensed projects and can sign the existing NSIS and MSI installers. The Foundation is the certificate publisher. The project must be active, release the submitted formats, and meet the requirements for component licences, privacy, MFA, auditable CI, and manual approval of each release. The Foundation reviews applications individually. The public form gives neither a service-level commitment nor a fixed list of identity documents. Arrange any verification directly with the Foundation. [Terms](https://signpath.org/terms) · [Application](https://signpath.org/apply.html).

**Microsoft Store / MSIX.** The NO-142 comparison identified free individual registration through the new portal. It requires a Microsoft account, identity verification, an MSIX package, and a submission in Partner Center. Package certification usually takes up to three business days after submission. Microsoft signs MSIX packages distributed through the Store. EXE and MSI packages require a publisher signature at submission, so this route does not sign the current downloads. [Registration and verification](https://learn.microsoft.com/en-us/windows/apps/publish/prepare-developer-account) · [Signing rules](https://learn.microsoft.com/en-us/windows/apps/publish/faq/get-started-with-the-microsoft-store) · [Certification timeline](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-certification-process).

**Certum.** The NO-142 comparison listed Open Source Code Signing in the Cloud from €49. [Certum pricing](https://shop.certum.eu/buy-a-code-signing-certyficate).

A valid Authenticode signature lets Windows verify the publisher. SmartScreen also evaluates publisher and file reputation, so a new download outside the Store can still trigger a warning. [Microsoft SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation).

#### Application text

> I am the solo maintainer of Notible, an MIT-licensed Windows desktop app
> for organizing notes and projects. The public source repository is
> https://github.com/prejas3/Notible and the existing NSIS and MSI downloads
> are at https://github.com/prejas3/Notible/releases.
>
> I am applying for a SignPath Foundation code-signing certificate for
> Notible's x64 NSIS and MSI installers. The GitHub Actions workflow
> `.github/workflows/windows-release.yml` builds both from a version tag on a
> GitHub-hosted Windows runner, using the checked-in dependency lockfiles.
> It submits the resulting workflow artifact through the SignPath GitHub
> integration. I will review the tag and approve each release signing
> request manually. The detached Tauri updater signatures will be made
> with the existing updater key after Authenticode signing.
>
> I will use MFA on GitHub and SignPath, review external contributions and
> publish the code signing policy and privacy information on the project
> and download pages. The installers include an upstream Node.js runtime
> for the local MCP server. The request covers the two Notible installer
> files. Please confirm the approved signing scope and any onboarding or
> policy requirements for a solo maintainer.

#### Signing setup for the maintainer

1. Enable MFA on GitHub and SignPath. Review component licences, installer contents, and privacy terms, including optional network integrations. Send the application text through the Foundation's form and respond to verification requests. Add a **Code signing policy** heading or link on the project and download or release pages with the attribution “Free code signing provided by SignPath.io, certificate by SignPath Foundation”, the required roles, and a privacy policy link. Confirm whether one maintainer can hold all three roles. [Application](https://signpath.org/apply.html) · [Publication and role requirements](https://signpath.org/terms).
2. After approval, connect `prejas3/Notible` as a trusted GitHub source. Set provenance rules for the workflow and release tags and require manual approval in the release signing policy. Scope the API token to submitting signing requests for this project. Create a `windows-installers` artifact configuration with the GitHub ZIP as its root. Start with the XML below and verify metadata and scope against a test CI artifact. This configuration signs the two installers. Signing files inside the installers requires a separate agreement with the Foundation. [GitHub integration](https://docs.signpath.io/trusted-build-systems/github) · [Project configuration](https://docs.signpath.io/projects) · [Metadata restrictions](https://docs.signpath.io/artifact-configuration/reference#file-metadata-restrictions).

   ```xml
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <parameters>
       <parameter name="version" required="true" />
     </parameters>
     <zip-file>
       <pe-file path="Notible_${version}_x64-setup.exe"
                product-name="Notible" product-version="${version}">
         <authenticode-sign />
       </pe-file>
       <msi-file path="Notible_${version}_x64_en-US.msi" subject="Notible">
         <authenticode-sign />
       </msi-file>
     </zip-file>
   </artifact-configuration>
   ```

3. Before pushing the workflow, create the `windows-release` GitHub environment and limit deployments to `v*` tags. Restrict release tag creation and changes to trusted maintainers. Set `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, and `SIGNPATH_SIGNING_POLICY_SLUG` as environment variables. Set `SIGNPATH_API_TOKEN`, `TAURI_SIGNING_PRIVATE_KEY` (the existing `notible.key`), and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as environment secrets. Use the private key for the current `plugins.updater.pubkey`. When setup is complete, set `SIGNPATH_ENABLED` to `true`. [GitHub environments](https://github.com/prejas3/Notible/settings/environments).
4. Approve the public repository changes and push a new `vX.Y.Z` tag from the release commit containing the workflow. Check the artifact provenance in SignPath and approve the request within the hour the CI step waits. If it times out, check the previous request before retrying the job. Download the `windows-X.Y.Z-signed` artifact, verify the publisher, and test installation and updating in a test environment before publishing to R2 and GitHub Releases using steps 5–6 above.

GitHub Actions builds from the tag with pinned Node and Rust versions, `npm ci`, Cargo `--locked`, and the existing SHA-256-checked runtime download. Runner images and timestamps can change the bytes between runs. The `tauri.release-ci.conf.json` overlay disables bundler signing and updater signature generation during the build. SignPath signs the completed installers. CI verifies Authenticode and the timestamp before generating the detached updater signatures, manifest, and checksums. With `SIGNPATH_ENABLED` disabled, the workflow ends with a `windows-X.Y.Z-unsigned` artifact for CI inspection. Publishing remains manual.

## 4. Keys and secrets

- The updater signing key (minisign/Tauri updater):
  `%USERPROFILE%\.notible\notible.key` (private) and `notible.key.pub`
  (public; its value is the `pubkey` in `tauri.conf.json`). Only the key's
  owner knows its password; no script stores it and no document contains it.
- Never copy the key anywhere else, paste it into a chat or commit it.
