# Writing a Notible plugin

Start with the plugin API docs; they are the same files the app exports when
you click **Create plugin folder** in Settings → Plugins → Market:

- [START.md](./plugin-api/START.md): a working plugin in five minutes.
- [REFERENCE.md](./plugin-api/REFERENCE.md): every type, method, slot,
  event and permission.
- [README.md](./plugin-api/README.md): the developer pack's index.
- Examples: [`plugins/examples/`](../plugins/examples/) and
  [`examples/`](../examples/).

This page adds the rules a plugin has to keep to fit into the app.

## Versions

The host compares the manifest's `apiVersion` with its own
(`EXTENSION_API_VERSION` in `packages/plugin-api/src`) and loads a plugin only
with the same major version and a minor version no higher than its own.
Declare the lowest version your plugin actually needs, or you cut it off from
older hosts for no reason.

```json
{
  "id": "acme.focus",
  "name": "Focus tools",
  "version": "0.1.0",
  "apiVersion": "1.22",
  "entry": "main.js",
  "permissions": ["data.read", "workspace.ui"]
}
```

Code talks to Notible only through the `context` it receives in `onload`: no
private SQL, no imports from Core, no reliance on Core's DOM classes. Core
namespaces every command, view, setting and slot with the plugin's id, and
these registrations share one id namespace within a plugin: a view and a
command with the same id is a duplicate registration.

## UI rules

A registered view (`context.views.register({ id, title, mount })`) is a real
screen of the shell: it gets a navigation entry and the full width of the
window. `ui.openView(viewId)` switches to it.

Core owns the frame of the app: navigation, the workspace area, modals,
toasts, focus management, error handling and the base colour, type and
spacing tokens. A plugin provides its own surface inside its view, settings
or slot; it does not rebuild the window or assume a screen width.

- Scope styles under the plugin's id or the root of the surface it was given.
  Never style `body`, `button`, `input` or Core classes globally.
- Use the host's tokens (`var(--notible-*)`) for colours, spacing, radii and
  interaction states. Do not force a light background or ship a CSS reset;
  the plugin must work in light and dark themes and in compact density.
- Size to the container (`width: 100%`, no fixed 1200 px) and stay usable in a
  narrow window. Use CSS grid or flex, and container queries where needed.
- Give every control a visible keyboard focus and a label, and provide an
  empty state and a readable error. Animations respect
  `prefers-reduced-motion`.
- Register only your own commands, views, settings and slots, and touch no DOM
  outside your own surface.
- Put user-facing strings in `locales/en.json` and `locales/pl.json` beside
  the manifest.

Registering commands, views, settings and slots needs `workspace.ui`. Data
operations need `data.read`, `data.write` or `relations.write`.
`context.permissions.has/require` checks a permission before an optional
path. The local runtime is trusted code, not a sandbox.

## Lifecycle

`onload(context)` registers resources and may be async. `onunload()` releases
what the plugin created itself. Core removes registrations and subscriptions
even when a plugin is disabled after an error. Load, unload and command
errors are reported to the plugin registry as the last error; a failing
command does not stop Core. Do not leave timers or listeners outside your
cleanup.

## Checking a change

From the repository root:

```sh
npm run test:plugin-api
npm run test:plugin-package
npm run test:extensions
npm run test:plugin-docs
```

To try a plugin in the running app without touching your own data, use a
sandbox instance ([AGENT_SANDBOX.md](./AGENT_SANDBOX.md)) and install the
plugin folder there.

Installing a folder or ZIP in the desktop app is a conscious act of trust in
its JavaScript. The local installer checks the manifest, paths, the entry
point, ZIP limits and atomic staging, but it does not sandbox anything.
Publishing to the community market is described in
[PLUGIN_SUBMISSION.md](./PLUGIN_SUBMISSION.md) and
[PLUGIN_UPDATES.md](./PLUGIN_UPDATES.md).

## For AI models writing plugins

Before writing code, check `apiVersion`, read the manifest and the existing
contract tests, name the permissions the plugin needs, plan its cleanup, and
do not change Core without pointing at a public extension point. After the
change, run the plugin's tests, the type check and the build, and write the
result and any unverified assumptions into the change description.
