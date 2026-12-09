# Example plugins and test fixtures

- `pomodoro/` and `workbench/`: complete example plugins. The app copies them
  into the developer pack (Settings → Plugins → Market → **Create plugin
  folder**), and `npm run test:pomodoro-example` /
  `npm run test:workbench-example` check them.
- `corner-helper/`: a small local plugin used by the
  `scripts/cdp/scenarios/nib-corner-helper.cjs` scenario.
- `hello-plugin.ts`: a fixture for the in-process `ExtensionHost`, run by:

  ```sh
  npm run test:extensions
  ```

  It covers manifest validation, registering commands, views, settings and UI
  slots, id namespacing (`pluginId:localId`), the event bus with automatic
  unsubscribe, and in-memory storage.
- `hello-plugin/`: a fixture for the local folder loader, with `plugin.json`
  and a local ESM entry point. The loader test reads it without a network:

  ```sh
  npm run test:local-plugin-loader
  ```

The public plugin contract is documented in
[`docs/plugin-api/`](../../docs/plugin-api/).
