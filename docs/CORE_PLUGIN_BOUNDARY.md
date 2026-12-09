# The Core/plugin boundary

## Goal

Core starts the app, stores and recovers the workspace, renders a basic
document and provides the public plugin API. Domain features are separate
plugins, including the ones that ship with Notible.

## What Core owns

- the Tauri window lifecycle and recovery mode;
- SQLite, migrations, backup, restore, integrity checks and the object Data API;
- sync plumbing: the outbox, tombstones and conflict handling;
- the extension host: manifests, permissions, loader, registry and rollback;
- the minimal UI host: routing, tabs, the command palette, settings and slots;
- the document editor and renderer, theme tokens, i18n, accessibility and the
  error boundary;
- the import and export needed to recover a workspace.

## Built-in plugins

Built-in plugins live in `plugins/builtin/`, and the product set is listed in
`plugins/builtin/index.ts`. Each one is a separately loadable plugin that uses
the same public API as third-party plugins (Properties, Work Models, Views,
Planning, Automations, Finance, Calendar, Search, Whiteboard, Typewriter,
Import/Export, Themes, Editor Extensions and others). They must not import
private Core components or Core domain modules.

A domain counts as moved out of Core only when:

1. its plugin does not import private Core components or modules;
2. it gives the same result as before for the same data;
3. it works on its own, together with the others, and after being disabled,
   without data loss;
4. the Core-only build still starts with no plugins at all.

## Checks

- `npm run test:core-only`: the Core-only TypeScript entry point and an empty host;
- `npm run test:core-build`: a separate `dist-core` build without the built-in
  plugins or the domain API;
- `npm run test:builtin-plugins`: every built-in plugin on its own, through
  the real package loader, and together;
- `npm run test:plugin-views`: each built-in plugin's lazy view surfaces, on
  their own and together, and registration cleanup after disabling;
- `npm run test:builtin-domains`: Planning, Automations, Finance and Search
  through the product plugin and the package;
- `npm run test:advanced-builtin`: Whiteboard, Calendar, AI, Editor,
  Import/Export and Themes through the product plugin and the package;
- `npm run test:builtin-together`: every built-in plugin's commands together,
  and cleanup after disabling;
- `npm run test:boundary-closure`: no private Core imports from plugins;
- `npm run test:quality`: the Core settings host and plugin surfaces keep to
  the UI contract.

`?core-only=1` starts a minimal UI that recovers and creates notes without
loading any domain plugin. Settings hosts consume the public
`SettingsRegistration`, and views consume `ViewRegistration` through
`PluginViewSurface`, both loading plugin surfaces lazily.
