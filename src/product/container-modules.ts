/**
 * Container modules: object tabs the user turns on and off per container.
 * A container's `props._modules` is a list of `"<pluginId>:<tabId>"` strings;
 * absent means "show every tab" (back-compat). These helpers are pure and
 * take the ExtensionHost snapshot as an argument so they can be unit-tested
 * without a live host.
 */

export function moduleId(pluginId: string, tabId: string): string {
  return `${pluginId}:${tabId}`;
}

/** Tabs that moved to another plugin. A project that chose the old id keeps its tab (0.93.3: Finance left Planning). */
/** Marks a string for the locale catalogue; the picker translates it when it shows it. */
const tr = (key: string) => key;

const MOVED_MODULES: Record<string, string> = { "notible.planning:finance": "notible.finance:finance" };
// CCS/1 RULE:CALENDAR-KEPT (NO-229) Planning's project Calendar became the views plugin's (NO-224). A saved
// `notible.planning:calendar` also turns on the new one, even without Tasks. The old id stays (workspaces
// still use Planning's Calendar), and a Modules save keeps both: the dialog keeps ids it has no row for.
const ALSO_MODULES: Record<string, readonly string[]> = { "notible.planning:calendar": ["notible.views:calendar"] };
export function normaliseModules(ids: readonly string[]): string[] {
  return [...new Set(ids.flatMap((id) => [MOVED_MODULES[id] ?? id, ...(ALSO_MODULES[id] ?? [])]))];
}

/**
 * Built-in plugins whose tabs a new user can't see while the plugin is off (D3): Modules lists
 * them with "Turn on", so the features are found where they would appear.
 */
export const OFFERED_MODULES: ReadonlyArray<{ pluginId: string; label: string; description: string; objectTypes: readonly string[] }> = [
  { pluginId: "notible.planning", label: tr("Timeline, Planning and Calendar"), description: tr("A Gantt timeline of dated work, milestones and releases, and a month calendar."), objectTypes: ["project", "space"] },
  { pluginId: "notible.finance", label: tr("Finance"), description: tr("A budget, costs, income and time entries for the project."), objectTypes: ["project"] },
  { pluginId: "notible.automations", label: tr("Automations"), description: tr("Rules that do the routine for you, such as setting a finish date when a task is done."), objectTypes: ["project", "folder"] },
];

/** The offers for plugins that are not running now. */
export function offeredModules(snapshot: readonly SnapshotLike[], objectKind: string) {
  const running = new Set(snapshot.map((entry) => entry.pluginId));
  return OFFERED_MODULES.filter((offer) => offer.objectTypes.includes(objectKind) && !running.has(offer.pluginId));
}

type TabLike = {
  id: string;
  label: string;
  description?: string;
  objectTypes: readonly string[];
  defaultFor?: readonly string[];
  order?: number;
  /** Another tab of the same plugin whose module this tab belongs to (NO-211). */
  module?: string;
};
type SnapshotLike = { pluginId: string; objectTabs?: readonly TabLike[] };

export function objectTabLabel(pluginId: string, tab: { id: string; label: string }, objectKind: string): string {
  return objectKind === "folder" && moduleId(pluginId, tab.id) === "notible.views:tasks" ? tr("Folder items") : tab.label;
}

export interface ModuleRow {
  id: string;
  pluginId: string;
  tabId: string;
  label: string;
  description: string;
  defaultForKind: boolean;
  order: number;
}

export function availableModules(snapshot: readonly SnapshotLike[], objectKind: string): ModuleRow[] {
  const rows: ModuleRow[] = [];
  for (const entry of snapshot) {
    for (const tab of entry.objectTabs ?? []) {
      // A tab that belongs to a sibling's module is not a module of its own.
      if (!tab.objectTypes.includes(objectKind) || tab.module) continue;
      rows.push({
        id: moduleId(entry.pluginId, tab.id),
        pluginId: entry.pluginId,
        tabId: tab.id,
        label: objectTabLabel(entry.pluginId, tab, objectKind),
        description: tab.description ?? "",
        defaultForKind: (tab.defaultFor ?? []).includes(objectKind),
        order: tab.order ?? 5,
      });
    }
  }
  // In the order the tabs appear, not the order plugins were loaded in.
  return rows.sort((a, b) => a.order - b.order);
}

export function defaultModules(snapshot: readonly SnapshotLike[], objectKind: string): string[] {
  return availableModules(snapshot, objectKind).filter((r) => r.defaultForKind).map((r) => r.id);
}

// CCS/1 RULE:TAB-JOINS-MODULE A tab with `module` is on exactly when its plugin's tab of that id is:
// one checkbox, no data migration, and only within one plugin (it can't attach to someone else's).
export function filterTabsByModules<T extends { pluginId: string; tab: { id: string; module?: string } }>(
  items: readonly T[],
  enabled: readonly string[] | undefined,
): T[] {
  if (!enabled || enabled.length === 0) return [...items];
  const on = new Set(normaliseModules(enabled));
  // A tab is also on when its own id is listed (RULE:CALENDAR-KEPT: the Calendar a saved Planning Calendar brings).
  return items.filter((item) => on.has(moduleId(item.pluginId, item.tab.module || item.tab.id)) || on.has(moduleId(item.pluginId, item.tab.id)));
}

// CCS/1 RULE:LEGACY-QUIET-MODULES (NO-228) A container with no saved module list (`_modules` absent:
// made before 1.1, by MCP or by a script) lists in its view picker only: its default modules, modules
// that say they hold something (`hasContent`), tabs that cannot say (no `hasContent`: a third-party
// tab stays listed), and the tab the user is on. Read-only: nothing is written to the container.
type ContentTab = { id: string; module?: string; defaultFor?: readonly string[]; hasContent?: unknown };
export function legacyListedTabs<T extends { pluginId: string; tab: ContentTab }>(
  items: readonly T[],
  objectKind: string,
  content: ReadonlyMap<string, boolean>,
  keepTabId?: string,
): T[] {
  return items.filter((item) => {
    if (item.tab.id === keepTabId) return true;
    // A tab that joins a sibling's module follows that sibling (one module, one answer).
    const owner = item.tab.module
      ? items.find((other) => other.pluginId === item.pluginId && other.tab.id === item.tab.module) ?? item
      : item;
    if ((owner.tab.defaultFor ?? []).includes(objectKind)) return true;
    if (typeof owner.tab.hasContent !== "function") return true;
    return content.get(moduleId(owner.pluginId, owner.tab.id)) === true;
  });
}
