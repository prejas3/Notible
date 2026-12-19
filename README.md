# Notible

**A free, open-source Notion alternative for Windows that works offline.** Notes, projects, Kanban boards, a Gantt timeline and a calendar in one local-first desktop app: no account, no subscription, and your data stays in a local SQLite database on your computer.

[![Latest release](https://img.shields.io/github/v/release/prejas3/Notible?label=release&color=2563eb)](https://github.com/prejas3/Notible/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/prejas3/Notible/total?color=2563eb)](https://github.com/prejas3/Notible/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-111827.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078d4.svg)](https://szymonjankiewicz.com/p/notible?lang=en)

**[⬇ Download for Windows](https://github.com/prejas3/Notible/releases/latest)** (installer, about 34 MB, updates itself) · [Website](https://szymonjankiewicz.com/p/notible?lang=en) · [Report a bug](../../issues)

![A project dashboard in Notible](docs/assets/readme/project-dashboard.png)

## Why Notible

- **Offline and private by default.** Everything works without a network connection or an account. Sign-in is only needed for optional extras such as syncing between computers through your own Google Drive.
- **Starts as a notes app, grows when you need it.** A calm Markdown editor with `[[wiki links]]` and backlinks; turn on projects, tasks, boards, tables, a timeline, a calendar, automations or budgets only when you want them.
- **Free and open source.** MIT licence, no paid tiers.
- **Works with AI assistants on your terms.** A bundled MCP server lets tools such as Claude Code, Codex, Claude Desktop, Cursor or VS Code read your notes and propose edits you approve; you can set up each client in one click under Settings → AI assistants, and anything marked **Protect from AI** stays read-only.
- **Extensible.** Built-in features are plugins on the same public API third-party authors use; themes and language packs install from the app.

### How it compares

| | Notible | Notion | Obsidian |
| --- | --- | --- | --- |
| Works fully offline, no account | Yes | No (account required; offline for selected pages) | Yes |
| Price | Free | Free tier, paid plans | Free, paid Sync and Publish |
| App source code | Open (MIT) | Closed | Closed |
| Projects, Kanban, Gantt, calendar built in | Yes | Yes | Via community plugins |
| Storage | Local SQLite database | Notion's cloud | Plain `.md` files in a folder |
| Platforms | Windows | Web, desktop, mobile | Desktop and mobile |

Honest limits: Notible runs on Windows only for now (no macOS, Linux, mobile or web), and it is built by one person. Notes are stored in a database rather than as loose Markdown files; you can open `.md` files from Explorer and export notes and projects.

## What 1.0 means

Notible 1.0 is the first stable release:

- **Your notes are safe across updates.** Opening, renaming or editing a note never rewrites the parts you did not touch, whether the note came from an older version, from a Markdown file opened in Explorer, or from an AI assistant's edit. Backups, version history and the trash keep the rest recoverable.
- **The plugin API is stable across 1.x.** Plugins written for API 1.x keep loading in every 1.x release; new capabilities only add to it.
- **The editor is covered by tests.** An automated suite drives the real app through more than sixty editor scenarios (headings, lists, links, images, paste, undo), and every editor fix adds a case to it.

See [docs/RELEASE_NOTES.md](docs/RELEASE_NOTES.md) for what changed in each version.

## Screenshots

| Writing and structure | Boards and tables |
| --- | --- |
| ![A note open in the editor with the workspace tree](docs/assets/readme/editor-and-structure.png) | ![Structured project work in a board view](docs/assets/readme/board-view.png) |

![Settings → Plugins with the built-in catalogue and a plugin's permission details](docs/assets/readme/plugin-catalogue.png)

## Download

Get the latest Windows installer from [GitHub Releases](https://github.com/prejas3/Notible/releases/latest) or the [official Notible page](https://szymonjankiewicz.com/p/notible?lang=en).

Notible ships as Windows x64 NSIS (`.exe`) and MSI installers (about 34 MB and 50 MB). Installed builds include an automatic updater which verifies a signed update manifest. Each release lists SHA-256 checksums in `SHA256SUMS`.

## Core features

Notible is useful before any optional domain plugin is loaded. Core provides:

- a Markdown editor with six heading levels, lists, task checkboxes, quotes, tables, code blocks with formatting tools and automatic language detection, resizable images with alternative text, links, footnotes, a `/` insert menu, Markdown shortcuts as you type, paste that keeps Markdown and code structure, and print / save as PDF;
- opening `.md` files straight from Windows Explorer (**Open with → Notible** imports the file as a note and leaves the file unchanged);
- `[[wiki links]]` between notes, with backlinks and word count below each note;
- a nested tree of workspaces, folders, projects, and notes with drag-to-reorder, recently opened notes, and back navigation (Alt+Left);
- workspace search (Ctrl+K), quick create (Ctrl+N), interface zoom (Ctrl+= / Ctrl+-), and in-app help (F1);
- SQLite persistence with migrations, per-note version history, trash, backups and restore (Settings → Backups and recovery), and media storage;
- sync plumbing (outbox, tombstones) and a view for reviewing and resolving sync conflicts;
- English and Polish UI, installable language packs, and light/dark themes;
- the extension host: manifests, permissions, loading, lifecycle, and registered commands, views, settings, editor extensions, and UI slots;
- plugin data: each plugin can keep its own versioned records in the workspace database, included in backups and carried by Notible Sync and Sync Simple;
- single note / project export and import, also in the minimal Core-only build.

See the [Core/plugin boundary](docs/CORE_PLUGIN_BOUNDARY.md).

### Editor shortcuts

| Type or press | You get |
| --- | --- |
| `#` to `######`, then Space | Heading 1 to 6 |
| `-` or `*`, then Space / `1.`, then Space | Bullet / numbered list |
| `[ ]` or `- [ ]`, then Space | Task checkbox |
| `>`, then Space | Quote |
| `---`, then Enter | Divider |
| ` ```js `, then Enter | Code block in that language |
| `**bold**`, `*italic*`, `__underline__`, `~~strike~~`, `==highlight==`, `` `code` `` | The mark, applied as you type the closing characters |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Ctrl+E` | Bold / italic / underline / inline code |
| `[[` | Link to another note |
| A web address, then Space or Enter | A link |
| `/` at the start of a line or after a space | Insert menu: headings, lists, table, code, **Link**, image and more |
| `Ctrl+Alt+F` | Footnote |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo, per note |

A slash inside a word (`abc/`, `and/or`) stays literal, and underscores in names such as `file_name` never turn into italics. Press `F1` in the app for the full guide.

### Built-in plugins

The standard app bundles plugins through the same public contract available to third-party authors:

- **Properties** — typed fields and schema-driven property editing.
- **Work Models** — projects, tasks, issues, milestones, cycles, and releases.
- **Views** — saved board, table, list, gallery, and calendar views.
- **Planning** — dependency-aware timelines and Gantt planning.
- **Automations** — local triggers, conditions, actions, schedules, and history.
- **Finance** — budgets, costs, vendors, time entries, and forecasting.
- **Calendar** — dated work beside optional Google or Outlook calendars.
- **Whiteboard** — freeform cards, shapes, linked notes, tables, and connectors.
- **Queries** — live, self-updating lists embedded in notes.
- **Editor Extensions** — highlighted code, diffs, Mermaid, and prose tools.
- **Typewriter** — manuscripts, scenes, targets, and story references.
- **Search** — an additional filtered search surface and backlink tools.
- **Import / Export** — portable JSON transfer for a note or project.
- **Themes** — installable themes; Daylight and Midnight are included.

The in-app market can install more plugins. Themes and language packs use their own package formats.

## Self-hosting

Notible keeps your notes on your computers. To sync them without Google Drive, run **Notible Server** yourself: on a home server, a Proxmox VM or LXC, a NAS or a rented Linux machine. Devices upload encrypted snapshots, and the workspace key never leaves them.

- Image: `ghcr.io/prejas3/notible-server` for amd64 and arm64, signed with cosign and shipped with an SBOM.
- Source, releases and guides: [prejas3/notible-server](https://github.com/prejas3/notible-server). The server has its own version numbers. Notible 1.3 works with Notible Server 1.0 and later v1 servers.
- Guides: [installation](https://github.com/prejas3/notible-server/blob/main/docs/install.md), [Docker](https://github.com/prejas3/notible-server/blob/main/docs/docker.md), [Proxmox](https://github.com/prejas3/notible-server/blob/main/docs/proxmox.md), [private or public access with TLS](https://github.com/prejas3/notible-server/blob/main/docs/self-host/README.md), [backups](https://github.com/prejas3/notible-server/blob/main/docs/backups.md), and [moving an existing Notible to your own server](https://github.com/prejas3/notible-server/blob/main/docs/self-host/moving.md).
- In Notible, open **Settings → Sync → Use own server** with the Sync plugin 0.5.0 or later. **Choose sync folder** syncs through a NAS share or a Syncthing folder without any server.

The server's source also lives in this repository under [`services/notible-server/`](services/notible-server/).

## Architecture

Notible uses Tauri 2 and Rust for native services and SQLite persistence, with a React 19 and TypeScript frontend. Core and plugins communicate through the versioned public [`@notible/plugin-api`](packages/) contract.

```mermaid
flowchart LR
    UI[React + TypeScript Core] --> API["@notible/plugin-api"]
    Plugins[Built-in and installed plugins] --> API
    API --> Host[Permissioned extension host]
    UI --> Tauri[Tauri 2 / Rust]
    Host --> Tauri
    Tauri --> DB[(Local SQLite workspace)]
    MCP[Bundled MCP server] --> DB
    Tauri -. optional sign-in / sync / teams .-> Cloud[Cloudflare Workers]
```

Plugin manifests declare data, media, network, notification, editor, and workspace UI permissions. The host validates packages and mediates native access; untrusted code requires explicit approval.

The bundled [`mcp-server/`](mcp-server/) lets compatible AI clients work with Notible through a constrained tool surface. The server enforces what Settings → AI assistants shows: items marked **Protect from AI** can be read but never changed, trashed and archived items are invisible to it, and finance data stays hidden unless you turn it on. Optional Cloudflare Workers in [`server/`](server/) and [`services/notible-teams/`](services/notible-teams/) provide sign-in, synchronization, and team services; they are not required for local use.

On Windows, the local SQLite workspace and managed files live in the app data directory for `com.notible.app` (`%APPDATA%\com.notible.app`). Sync is optional, and the desktop app works without an account.

## Build from source

Prerequisites: Node.js 22.6+ (24 LTS recommended; the checks use `--experimental-strip-types`), npm, stable Rust/Cargo, Git, and the [Tauri 2 prerequisites for Windows](https://v2.tauri.app/start/prerequisites/) (Microsoft C++ Build Tools and WebView2).

```powershell
npm install
npm --prefix mcp-server ci --omit=dev
npm run setup:node-runtime
Copy-Item .cargo/config.toml.example .cargo/config.toml
npm run tauri:dev
```

`mcp-server` has its own production dependencies, which the installer bundles; install them with Node 24 so `better-sqlite3` matches the bundled runtime (ABI 137). `setup:node-runtime` downloads that runtime (Node v24.21.0, hash-checked). The Cargo configuration supplies build-time environment placeholders. Google OAuth credentials are optional: without them, the local workspace, editor, plugins, backups, MCP server, and other offline features work normally; Google sign-in and Google-backed sync do not.

Build Windows installers with `npm run tauri:build`. The bundle also produces signed updater artifacts, so set `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) to a key of your own first, e.g. one made with `npx tauri signer generate -w <path>`. Your builds will not match the official update feed's public key, so they won't auto-update from it. Focused commands include `npm run build:core`, `npm run tauri:core:dev`, and `npm run tauri:core:build`. Run `npm test` for the full suite.

## Repository layout

```text
src/                      React/TypeScript Core UI and product integration
src-tauri/                Tauri 2 Rust app, SQLite, and native services
packages/                 Public plugin API and supporting packages
plugins/builtin/          Built-in plugins loaded through the public API
plugins/                  Additional first-party plugin packages
mcp-server/               Bundled Model Context Protocol server
server/                   Optional sign-in, market, and sync services
services/notible-teams/   Optional team collaboration service
services/notible-server/  Self-hosted sync server (published separately)
examples/                 Example plugins and integrations
docs/                     Architecture, authoring, and product docs
scripts/                  Checks, packaging, demo, and sandbox automation
```

## Extend Notible

- Start with the [plugin authoring guide](docs/PLUGIN_AUTHORING.md) and [plugin API reference](docs/plugin-api/).
- Browse [`examples/`](examples/) for complete extension projects.
- Create visual packages with [Theme packs](docs/THEME_PACKS.md).
- Translate the application with [Language packs](docs/LANGUAGE_PACKS.md).

## Bugs and feedback

Report a bug or suggest an idea in [GitHub Issues](../../issues). In the app, **Report a bug** and **Send feedback** in Help and in Settings → About and updates open a new issue in your browser; a bug report is filled in with your Notible version and operating system, and nothing is sent until you submit it.

## License

Notible is released under the [MIT License](LICENSE). Bundled third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
