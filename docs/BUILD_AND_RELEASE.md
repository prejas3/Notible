# Struktura repo, buildy i release — dla Ciebie i dla AI

Status: aktualne po kasacji legacy 2026-09-03. To jest pierwszy dokument do
przeczytania, jeśli pytanie brzmi „co tu jest, i jak to zbudować”.

> **2026-09-03: legacy usunięte.** Repo trzyma teraz jedną aplikację (Core +
> pluginy). Stary produkt domenowy (`src/App.tsx`, `src/components/*`, domenowe
> `src/lib/*`, `tauri.legacy.conf.json`) skasowany — nie był kanałem
> aktualizacji od 2026-08-10. Referencja: historia git albo
> `github.com/prejas3/Notible@main`. Praca nad równoważnością per-domena
> (`docs/CORE_PLUGIN_MIGRATION_MATRIX.md`) toczy się teraz względem tych
> referencji, nie działającego legacy buildu.

## 1. Aplikacja w tym repo — Core + pluginy

To jest **jedyna wersja**. Minimalny Core (SQLite,
sync, recovery, host UI) plus 14 builtin pluginów ładowanych przez publiczne
`@notible/plugin-api` (patrz `docs/CORE_PLUGIN_BOUNDARY.md`,
`docs/PLUGIN_API_DRAFT.md`). Ma też mechanizm instalowania pluginów spoza
builtin (folder lub ZIP, `Settings → Plugins`).

- Frontend: `src/core/`, `src/product/`, `plugins/builtin/`, `packages/plugin-api/`.
- Punkt wejścia: `src/product/test-host/` (`test-host-main.tsx` →
  `UnifiedTestHostApp` → `CoreOnlyApp` z podłączonymi slotami: Plugin Matrix,
  plugin settings, container/properties surfaces).
- Vite: `vite.test-host.config.ts` (build) — brak osobnego dev-serwera z
  danymi w przeglądarce, bo wymaga Tauri IPC (`invoke`).
- Tauri: **`src-tauri/tauri.conf.json`** — to jest teraz config **domyślny**
  (bez `--config`). Produkt: `Notible`, identyfikator `com.notible.app`,
  updater i podpisywanie włączone.
- Domyślnie aktywne pluginy po świeżej instalacji: `notible.properties`,
  `notible.search`, `notible.whiteboard`, `notible.views`,
  `notible.work-models`, `notible.editor-extensions` (ustalone
  2026-08-10, `src/product/matrix-controller.ts` → `DEFAULT_BUILTIN_SELECTION`).
  Reszta (`planning`, `automations`, `finance`, `calendar`,
  `import-export`, `themes`) startuje jako `inactive` — user włącza sam w
  Plugin Matrix.
- Ustalone dziś: `notible.ai` (`plugins/builtin/ai.ts`) istnieje w kodzie, ale
  **nie jest** zaimportowany w `plugins/builtin/index.ts` — nie liczy się do
  14 aktywnych builtinów. Nie zmieniałem tego — to decyzja do podjęcia
  osobno.
- Zasady UI dla ekranów Settings: `docs/SETTINGS_UI_GUIDELINES.md`.
- Otwarte braki funkcjonalne (parity z legacy, audyt 14 pluginów, edytor P0):
  `PLAN_AUDYTU_PLUGINOW_I_TEST_HOST_2026-08-09.md` (dokument wewnętrzny, nieopublikowany),
  `PLAN_POPRAWEK_TEST_HOST_2026-08-08.md` (dokument wewnętrzny, nieopublikowany).

### Legacy — USUNIĘTE 2026-09-03

Poprzednia aplikacja domenowa (Finance/Planning/Gantt wbudowane wprost, bez
plugin API) została skasowana: `src/App.tsx`, `src/main.tsx`, `index.html`,
`src/components/*`, 29 domenowych `src/lib/*`, `vite.config.ts`,
`src-tauri/tauri.legacy.conf.json`, skrypty npm `dev`/`build`/`tauri:legacy:*`,
~12 testów porównawczych legacy↔plugin. Współdzielone i zachowane:
`src/lib/{api,i18n,theme,calendarFormatting}.ts`.

Jeśli kiedykolwiek potrzebna implementacja referencyjna (kaskada Gantta, eksport
Finance itd.): `git log` / `git show <commit>:src/lib/gantt.ts` albo snapshot
`github.com/prejas3/Notible@main`.

- Dokumentacja użytkownika w `README.md`, `docs/PODRECZNIK_UZYTKOWNIKA.md`,
  `docs/SCENARIUSZ_DEMO.md`, `docs/PAKIET_DEMO.md` opisuje **stary** produkt —
  nie jest jeszcze zaktualizowana do Core+pluginów.

**Backend wspólny (był i zostaje):** Rust (`src-tauri/src/*.rs` — SQLite, sync,
recovery, AI, calendar OAuth), `src-tauri/Cargo.toml`, ikony, `mcp-server/`,
`server/` (Cloudflare Worker do sync), `packages/plugin-api/`.

Trzeci config, `src-tauri/tauri.core.conf.json` (`Notible Core Test`,
`com.notible.app.core-test`), to osobny, mniejszy build diagnostyczny: Core
bez żadnych pluginów, do testowania granicy Core/plugin. Nie jest to build do
wydania.

## 2. Jak zbudować — deweloperka

| Cel | Komenda |
|---|---|
| Podgląd w przeglądarce (bez danych — brak Tauri IPC) | `npm run dev:plugins` |
| Pełny desktop (Tauri, z danymi) | `npm run tauri:dev` (config domyślny) lub `npm run tauri:test-host:dev` |
| Core-only (bez pluginów, diagnostyka) | `npm run tauri:core:dev` |

Po świeżym klonie uruchom raz `npm run setup:node-runtime`. Pobiera Node
v24.21.0 (`win-x64/node.exe` z nodejs.org, sprawdza SHA-256) do
`mcp-server/runtime/node.exe` — plik jest w `.gitignore`, a bez niego
`cargo check` / `tauri dev` nie przejdą (`bundle.resources`). Wersja i hash:
`mcp-server/runtime/README.md` i `scripts/fetch-node-runtime.mjs` (zmieniać
razem). `scripts/release-build.ps1` uruchamia ten krok sam.

## 3. Jak zbudować release (6 plików: setup.exe/.sig, msi/.sig, latest.json, SHA256SUMS)

Release przez `src-tauri/tauri.conf.json` (config domyślny).

1. Podbij wersję w `package.json` (i `src-tauri/tauri.conf.json` →
   `version`, muszą się zgadzać — sprawdza to `npm run release:check`).
2. Dodaj `RELEASE_CHECKLIST_<wersja>.md` w `docs/releases/` (katalog lokalny, poza gitem; kopia poprzedniego
   jako wzór), wpis w
   `docs/AKTUALIZACJE.md` (PL, wewnętrzny dziennik zmian) **i** wpis
   `## <wersja>` w `docs/RELEASE_NOTES.md` — `release:check` wymaga
   wszystkich trzech. **`docs/RELEASE_NOTES.md` MUSI być zawsze po
   angielsku** — jest wbudowany do apki i widoczny użytkownikowi
   (Settings → About → Release notes), `release:check` odrzuca sekcję
   zawierającą polskie znaki diakrytyczne (ą ć ę ł ń ó ś ź ż).
3. Upewnij się, że klucz podpisujący jest na miejscu:
   `%USERPROFILE%\.notible\notible.key` i `notible.key.pub` (hasło znasz
   Ty, skrypt zapyta o nie interaktywnie — nigdy nie zapisuj go w pliku ani
   nie podawaj mi go w rozmowie).
4. Uruchom:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/release-build.ps1
   ```
   Skrypt: sprawdza wersję → buduje przez `npm run tauri:build` (czyli
   domyślny config = aktualna wersja) → podpisuje → pakuje `latest.json` +
   `SHA256SUMS` → waliduje kompletność paczki. Wynik ląduje w
   `release/<wersja>/updater/` — dokładnie 6 plików.
5. Wgraj zawartość `release/<wersja>/updater/` pod
   `https://updates.szymonjankiewicz.com/` (poza zakresem tego repo — ręcznie
   albo Twoim istniejącym procesem wgrywania).
6. Po wgraniu na R2: wypchnij commit wersji do publicznego repo (`origin`) i
   utwórz GitHub Release z tego samego katalogu — tylko exe, msi i
   `SHA256SUMS` (bez `.sig` i `latest.json`):
   `gh release create vX.Y.Z --repo prejas3/Notible --target main --title "Notible X.Y.Z" --latest --notes-file <notes.md> Notible_X.Y.Z_x64-setup.exe Notible_X.Y.Z_x64_en-US.msi SHA256SUMS`.
   Szczegóły: `docs/RELEASE_OPERATIONS.md`, krok 11.

Since 0.98 both installers register Notible under **Open with** for `.md` and
`.markdown` (never as the default app): the NSIS hook
`src-tauri/nsis/markdown-open.nsh` and the WiX fragment
`src-tauri/wix/markdown-open.wxs`, wired in `src-tauri/tauri.conf.json`
(`bundle.windows.nsis.installerHooks`, `bundle.windows.wix.fragmentPaths`).
Change the two together. After installing a release build, check once that
Explorer's **Open with → Notible** on a `.md` file opens it as a note in the
running window, and that uninstalling removes the entry.

`scripts/release-build.ps1` zastępuje poprzednie, ręcznie kopiowane skrypty
`release-0.24.0.ps1` … `release-0.26.2.ps1` (usunięte — były jednorazowe,
przypięte do konkretnej wersji i konkretnej ścieżki `CARGO_TARGET_DIR`).
Jeden uniwersalny skrypt czyta wersję z `package.json` za każdym razem.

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

## 4. Klucze i sekrety

- Klucz podpisujący aktualizacje (minisign/Tauri updater):
  `%USERPROFILE%\.notible\notible.key` (prywatny) i `notible.key.pub`
  (publiczny, jego skrót jest już wpisany jako `pubkey` w `tauri.conf.json`).
  Hasło do klucza zna tylko właściciel klucza — żaden skrypt go nie zapisuje, żaden
  dokument go nie zawiera.
- To repo, żaden skrypt AI ani ja nie mamy dostępu do tego katalogu poza
  odczytem przy buildzie — nie kopiuj klucza nigdzie indziej, nie wklejaj go
  do czatu ani do commitów.

## 5. Legacy — skasowane 2026-09-03

Kod starej aplikacji domenowej został fizycznie usunięty (patrz sekcja 1).
Wcześniej żył obok jako „punkt odniesienia dopóki Core+pluginy nie osiągną
parytetu"; okazał się głównie źródłem pomyłek (design mylił go z shipowanym
drzewem). Parytet per-domena jest teraz oceniany względem historii git /
snapshotu `github.com/prejas3/Notible@main` — patrz
`docs/CORE_PLUGIN_MIGRATION_MATRIX.md` i
`2026-09-03-core-plugin-boundary-closure-design-CORRECTED.md` (dokument wewnętrzny, nieopublikowany).
