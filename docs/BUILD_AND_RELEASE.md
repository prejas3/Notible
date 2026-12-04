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

**Wybór: SignPath Foundation.** To bezpłatna ścieżka dla publicznego projektu
MIT, która pasuje do istniejących instalatorów NSIS i MSI. Fundacja jest
wydawcą na certyfikacie. Projekt musi być aktywny, wydany w formatach
zgłoszonych do podpisu i spełnić warunki dotyczące licencji komponentów,
prywatności, MFA, audytowalnego CI i ręcznej akceptacji każdego wydania.
Fundacja ocenia zgłoszenie indywidualnie. Publiczny formularz nie podaje SLA
ani zamkniętej listy dokumentów tożsamości. Ewentualną weryfikację uzgodnij
bezpośrednio z Fundacją. [Warunki](https://signpath.org/terms)
· [Formularz](https://signpath.org/apply.html).

**Microsoft Store / MSIX.** Konto indywidualne jest bezpłatne przez nowy
portal rejestracji. Szymon potrzebuje konta Microsoft, weryfikacji tożsamości,
pakietu MSIX i zgłoszenia w Partner Center. Certyfikacja pakietu po złożeniu
zgłoszenia zwykle trwa do trzech dni roboczych. Microsoft podpisuje pakiet
MSIX dystrybuowany przez Store. EXE i MSI wymagają podpisu wydawcy przed
zgłoszeniem, więc ta opcja nie podpisze obecnych plików do pobrania.
[Rejestracja i weryfikacja](https://learn.microsoft.com/en-us/windows/apps/publish/prepare-developer-account)
· [Zasady podpisywania](https://learn.microsoft.com/en-us/windows/apps/publish/faq/get-started-with-the-microsoft-store)
· [Czas certyfikacji](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-certification-process).

**Certum.** Open Source Code Signing in the Cloud od 49 EUR.
[Cennik Certum](https://shop.certum.eu/buy-a-code-signing-certyficate).

Poprawny Authenticode pozwala Windows zweryfikować wydawcę. SmartScreen
ocenia też reputację wydawcy i pliku, więc ostrzeżenie może nadal pojawić
się przy nowym pliku pobranym poza Store.
[Microsoft SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation).

#### Gotowy tekst zgłoszenia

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

#### Włączenie podpisywania po stronie Szymona

1. Włącz MFA w GitHub i SignPath. Sprawdź warunki licencji, instalatora i
   prywatności, w tym opcjonalne integracje sieciowe. Wyślij powyższy tekst
   przez [formularz Fundacji](https://signpath.org/apply.html) i odpowiedz na
   prośby weryfikacyjne. Na stronie projektu i stronach pobierania lub
   release dodaj nagłówek lub link „Code signing policy” z wymaganym
   przypisaniem „Free code signing provided by SignPath.io, certificate by
   SignPath Foundation”, rolami i linkiem do polityki prywatności.
   Uzgodnij z Fundacją, czy jedna osoba może pełnić wszystkie trzy role.
   [Wymogi publikacji i ról](https://signpath.org/terms).
2. Po akceptacji połącz `prejas3/Notible` jako zaufane źródło GitHub,
   ustaw reguły pochodzenia dla workflow i tagów wydania oraz politykę
   release z ręczną akceptacją. Ogranicz token API do składania wniosków
   w tym projekcie. Utwórz konfigurację artefaktu `windows-installers`
   z ZIP-em GitHub jako korzeniem. Zacznij od poniższego XML i potwierdź
   metadane oraz zakres na artefakcie testowym z CI. Konfiguracja podpisuje
   pliki instalatorów. Podpisywanie elementów wewnątrz instalatora wymaga
   osobnego uzgodnienia z Fundacją. [Integracja GitHub](https://docs.signpath.io/trusted-build-systems/github)
   · [Konfiguracja projektu](https://docs.signpath.io/projects)
   · [Ograniczenia metadanych](https://docs.signpath.io/artifact-configuration/reference#file-metadata-restrictions).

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

3. Przed wypchnięciem workflow [utwórz środowisko GitHub `windows-release`](https://github.com/prejas3/Notible/settings/environments)
   i ogranicz wdrożenia do tagów `v*`. Ogranicz tworzenie i zmianę tagów
   wydania do zaufanych maintainerów. W zmiennych środowiska ustaw
   `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG` i
   `SIGNPATH_SIGNING_POLICY_SLUG`. W sekretach środowiska ustaw
   `SIGNPATH_API_TOKEN`, `TAURI_SIGNING_PRIVATE_KEY` (zawartość istniejącego
   `notible.key`) i `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Użyj klucza
   odpowiadającego obecnemu `plugins.updater.pubkey`. Po konfiguracji ustaw
   zmienną `SIGNPATH_ENABLED` na `true`.
4. Zatwierdź zmiany w publicznym repo i wypchnij nowy tag `vX.Y.Z` z
   commitu wydania zawierającego workflow. Sprawdź pochodzenie artefaktu
   w SignPath i zatwierdź wniosek w ciągu godziny, gdy krok CI na niego czeka.
   Przy wygaśnięciu sprawdź stan poprzedniego wniosku przed ponowieniem joba.
   Po zakończeniu pobierz artefakt `windows-X.Y.Z-signed`, potwierdź
   wydawcę i przetestuj instalację oraz aktualizację w środowisku testowym
   przed ręczną publikacją do R2 i GitHub Release według kroków 5–6 powyżej.

GitHub Actions buduje z taga przy użyciu przypiętych wersji Node i Rust,
`npm ci`, Cargo `--locked` i istniejącego pobierania runtime'u z kontrolą
SHA-256. Obraz runnera i znaczniki czasu mogą zmieniać bajty między
uruchomieniami. Nakładka `tauri.release-ci.conf.json` wyłącza podpisywanie
w bundlerze i generowanie podpisów updatera podczas budowania. SignPath
podpisuje gotowe instalatory, a CI sprawdza Authenticode i znacznik czasu
przed utworzeniem `.sig`, manifestu i sum kontrolnych. Przy wyłączonym
`SIGNPATH_ENABLED` workflow kończy się artefaktem `windows-X.Y.Z-unsigned`
do podglądu CI. Publikacja pozostaje ręczna.

## 4. Klucze i sekrety

- Klucz podpisujący aktualizacje (minisign/Tauri updater):
  `%USERPROFILE%\.notible\notible.key` (prywatny) i `notible.key.pub`
  (publiczny, jego skrót jest już wpisany jako `pubkey` w `tauri.conf.json`).
  Hasło do klucza zna tylko właściciel klucza — żaden skrypt go nie zapisuje, żaden
  dokument go nie zawiera.
- Klucz prywatny przechowuj lokalnie i, po aktywacji podpisywania w CI,
  w chronionym sekrecie środowiska `windows-release`. Nie wklejaj go do
  czatu, logów, artefaktów ani commitów.

## 5. Legacy — skasowane 2026-09-03

Kod starej aplikacji domenowej został fizycznie usunięty (patrz sekcja 1).
Wcześniej żył obok jako „punkt odniesienia dopóki Core+pluginy nie osiągną
parytetu"; okazał się głównie źródłem pomyłek (design mylił go z shipowanym
drzewem). Parytet per-domena jest teraz oceniany względem historii git /
snapshotu `github.com/prejas3/Notible@main` — patrz
`docs/CORE_PLUGIN_MIGRATION_MATRIX.md` i
`2026-09-03-core-plugin-boundary-closure-design-CORRECTED.md` (dokument wewnętrzny, nieopublikowany).
