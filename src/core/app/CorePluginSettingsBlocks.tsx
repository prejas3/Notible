import type { SettingsRegistration } from "../extensions/types";
import { useCoreI18n } from "./core-i18n.ts";
import { PluginDomMount } from "./CorePluginSurfaces.tsx";
import { PluginSettingsForm } from "./CorePluginSettingsForm.tsx";
import { PluginSettingsSurface } from "./PluginSettingsSurface.tsx";

/**
 * A plugin's settings panels, each under its title (NO-263): a declared schema
 * drawn with Core's rows, a raw DOM mount, or a React `render` panel. Shared by
 * the plugin's details in Settings → Plugins and by Settings → Sync, so a panel
 * looks and behaves the same wherever it opens.
 */
export function PluginSettingsBlocks({ pluginId, settings, builtin }: { pluginId: string; settings: SettingsRegistration[]; builtin: boolean }) {
  const { t } = useCoreI18n();
  const title = (text: string) => (builtin ? t(text) : text);
  return (
    <>
      {settings.map((entry) => {
        const render = (entry as { render?: unknown }).render;
        if (!entry.schema && !entry.mount && !render) return null;
        return (
          <div className="core-matrix-detail-part core-plugin-settings-block" key={entry.id}>
            <strong>{title(entry.title)}</strong>
            {entry.schema
              ? <PluginSettingsForm pluginId={pluginId} schema={entry.schema} />
              : entry.mount
                ? <PluginDomMount mount={entry.mount} pluginId={pluginId} />
                : <PluginSettingsSurface item={{ key: `${pluginId}:${entry.id}`, pluginId, registration: entry }} />}
          </div>
        );
      })}
    </>
  );
}
