/**
 * Settings search (NO-263): one index for Core's settings and every running
 * plugin's settings, used by the search box in Settings and by the sidebar
 * search. Pure: no React, no app state, so scripts/settings-search-check.mjs
 * runs the audit's search terms against it in English and Polish.
 *
 * Core rows come from settings-index.generated.json (scripts/settings-index.mjs
 * reads them off the Settings screens), plugin rows from what plugins
 * registered with `settings.register` (a schema's fields one by one; a custom
 * panel by its title). Each row is matched in English and in the interface
 * language, with Polish letters folded, so "dzwiek" finds "Dźwięk powiadomień".
 */
import { SECTION_KEYWORDS, SETTING_KEYWORDS } from "./settings-keywords.ts";

export type GeneratedSettingsRow = { section: string; group: string; label: string; hint: string; anchor?: string };
type Translate = (key: string) => string;

export type SettingsSearchRow = {
  key: string;
  section: string;
  tab?: "all" | "market";
  /** Set for a plugin's setting: the plugin to open. */
  pluginId?: string;
  /** What the row is called on screen, in the interface language. */
  label: string;
  /** Where it lives: "Editor › Code blocks", "Plugins › Typewriter". */
  where: string;
  hint: string;
  /** The id of the control, when it has one, to scroll to. */
  anchor?: string;
  labels: string[];
  words: string;
};

export type PluginSettingsSource = {
  pluginId: string;
  /** Translated plugin name. */
  name: string;
  /** Section the plugin's settings open in: "sync" for the sync plugins, else "plugins". */
  section: string;
  /** Section name shown in "where", translated. */
  sectionLabel: string;
  settings: Array<{ id: string; title: string; schema?: { sections: Array<{ title?: string; description?: string; fields: Array<{ key: string; label: string; description?: string }> }> } }>;
  /** Plugin text is English for built-ins (Core translates it) and already translated otherwise. */
  translate: Translate;
};

/** Lower case, accents off, ł → l: what is compared. */
export function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/gu, "l");
}

const both = (t: Translate, text: string) => (text ? [text, t(text)] : []);

export function buildCoreRows(index: GeneratedSettingsRow[], t: Translate, sectionLabel: (section: string) => string): SettingsSearchRow[] {
  const sections = [...new Set(index.map((row) => row.section))];
  const sectionRows = sections.map((section): SettingsSearchRow => {
    const name = sectionLabel(section);
    return {
      key: `section:${section}`, section, label: t(name), where: t("Settings"), hint: "",
      labels: [fold(name), fold(t(name))],
      words: fold([name, t(name), SECTION_KEYWORDS[section] ?? ""].join(" ")),
    };
  });
  return [...sectionRows, ...index.map((row): SettingsSearchRow => {
    const section = sectionLabel(row.section);
    const where = [t(section), row.group ? t(row.group) : ""].filter(Boolean).join(" › ");
    return {
      key: `core:${row.section}:${row.label}`,
      section: row.section,
      ...(row.section === "plugins" ? { tab: "all" as const } : {}),
      label: t(row.label),
      where,
      hint: row.hint ? t(row.hint) : "",
      ...(row.anchor ? { anchor: row.anchor } : {}),
      labels: [fold(row.label), fold(t(row.label))],
      words: fold([...both(t, row.label), ...both(t, row.hint), ...both(t, row.group), ...both(t, section), SETTING_KEYWORDS[row.label] ?? "", SECTION_KEYWORDS[row.section] ?? ""].join(" ")),
    };
  })];
}

export function buildPluginRows(plugins: PluginSettingsSource[]): SettingsSearchRow[] {
  const rows: SettingsSearchRow[] = [];
  for (const plugin of plugins) {
    const base = plugin.section === "sync" ? plugin.sectionLabel : `${plugin.sectionLabel} › ${plugin.name}`;
    const extra = fold(`${plugin.name} ${SECTION_KEYWORDS[plugin.section] ?? ""}`);
    if (plugin.section === "sync" && !rows.some((row) => row.key === "section:sync")) {
      rows.push({ key: "section:sync", section: "sync", label: plugin.sectionLabel, where: plugin.name, hint: "", labels: [fold(plugin.sectionLabel), fold("Sync")], words: extra });
    }
    for (const entry of plugin.settings) {
      const title = plugin.translate(entry.title);
      rows.push({
        key: `plugin:${plugin.pluginId}:${entry.id}`, section: plugin.section, pluginId: plugin.pluginId,
        ...(plugin.section === "plugins" ? { tab: "all" as const } : {}),
        label: title, where: base, hint: "",
        labels: [fold(entry.title), fold(title)],
        words: fold(`${entry.title} ${title}`) + " " + extra,
      });
      for (const group of entry.schema?.sections ?? []) {
        const groupTitle = group.title ? plugin.translate(group.title) : "";
        for (const field of group.fields) {
          const label = plugin.translate(field.label);
          const hint = field.description ? plugin.translate(field.description) : "";
          rows.push({
            key: `plugin:${plugin.pluginId}:${entry.id}:${field.key}`, section: plugin.section, pluginId: plugin.pluginId,
            ...(plugin.section === "plugins" ? { tab: "all" as const } : {}),
            label, where: [base, groupTitle].filter(Boolean).join(" › "), hint,
            labels: [fold(field.label), fold(label)],
            words: fold([field.label, label, field.description ?? "", hint, group.title ?? "", groupTitle, entry.title, title].join(" ")) + " " + extra,
          });
        }
      }
    }
  }
  return rows;
}

/**
 * Rows matching every word of the query, best first: a name with a word that
 * starts with it, a name that holds it, every word in the name, then anywhere.
 */
export function searchSettings(rows: SettingsSearchRow[], query: string, limit = 40): SettingsSearchRow[] {
  const needle = fold(query.trim());
  if (!needle) return [];
  const terms = needle.split(/\s+/u);
  return rows
    .map((row, order) => {
      const haystack = `${row.labels.join(" ")} ${row.words}`;
      if (!terms.every((term) => haystack.includes(term))) return null;
      const rank = row.labels.some((label) => label.startsWith(needle) || label.includes(` ${needle}`)) ? 0
        : row.labels.some((label) => label.includes(needle)) ? 1
          : terms.every((term) => row.labels.some((label) => label.includes(term))) ? 2
            : 3;
      return { row, rank, order };
    })
    .filter((hit): hit is { row: SettingsSearchRow; rank: number; order: number } => hit !== null)
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .slice(0, limit)
    .map((hit) => hit.row);
}
