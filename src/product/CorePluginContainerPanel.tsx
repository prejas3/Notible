import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, ChartGantt, Columns3, Flag, LayoutDashboard, LayoutGrid, List as ListIcon, PenTool, Puzzle, Table2, Wallet, FileText } from "lucide-react";
import { PluginViewRegistrationSurface, type PluginViewHostBridge, type PluginViewItem } from "../core/app/PluginViewSurface";
import { coreHost } from "../core/app/CoreOnlyApp";
import { OPEN_CONTAINER_MODULES_EVENT, OPEN_CONTAINER_TAB_EVENT } from "../core/app/container-events";
import { useCoreI18n } from "../core/app/core-i18n";
import { coreDataApi } from "../core/data/core-data-api";
import type { ObjectTabRegistration } from "../core/extensions/types";
import { availableModules, filterTabsByModules, legacyListedTabs, moduleId, normaliseModules, objectTabLabel } from "./container-modules";
import { ContainerModulePicker } from "./ContainerModulePicker";
import { ContainerViewPicker, type ViewPickerEntry } from "./ContainerViewPicker";
import { VIEW_LAYOUTS, viewsFromObject, type PluginViewDefinition, type ViewLayout } from "../../plugins/builtin/views";
import { nextUpDaysOf, withNextUpDays } from "../../plugins/builtin/next-up-horizon";

const CONTAINER_KINDS = ["project", "folder", "space"];

/** Read a container's persisted `props._modules`; an absent or malformed value
 * means "show every tab" (back-compat) and comes back as `undefined`. */
function parseEnabledModules(props: string | null | undefined): string[] | undefined {
  try {
    const mods = (JSON.parse(props || "{}") as { _modules?: unknown })._modules;
    return Array.isArray(mods) && mods.every((m) => typeof m === "string") ? (mods as string[]) : undefined;
  } catch {
    return undefined;
  }
}

/** The workspace's "Next up" horizon (NO-215); missing or broken reads as the default. */
function parseNextUpDays(props: string | null | undefined): number {
  try {
    return nextUpDaysOf(JSON.parse(props || "{}") as Record<string, unknown>);
  } catch {
    return nextUpDaysOf(undefined);
  }
}

/** A builtin tab names one of its plugin's registered views; a third-party tab
 * has only the public `mount`. Both arrive through the same registration. */
type RegisteredTab = ObjectTabRegistration & { viewId?: string; hasContent?: (objectId: string) => boolean | Promise<boolean>; viewProps?: Record<string, unknown>; description?: string; defaultFor?: string[]; group?: "work" | "project"; savedViews?: boolean; rendersViewPicker?: boolean };
type TabItem = { pluginId: string; tab: RegisteredTab };

/**
 * Which plugin renders a folder/project/whiteboard/space is now a question the
 * plugins answer, not Core.
 *
 * Until 0.55.0 this file held a `surfaceFor()` map from object type to plugin
 * id ("project" -> notible.planning, ...), so adding a screen to a project
 * meant editing Core rather than the plugin contributing the screen. That map
 * is gone; `scripts/core-collection-check.mjs` fails if a plugin id literal
 * reappears in this file.
 */
function objectTabsFor(objectType: string, enabled?: string[]): TabItem[] {
  const all = coreHost.getSnapshot()
    .flatMap((snapshot) => ((snapshot.objectTabs ?? []) as RegisteredTab[]).map((tab) => ({ pluginId: snapshot.pluginId, tab })))
    .filter(({ tab }) => tab.objectTypes.includes(objectType as never))
    // CCS/1 RULE: Built-in view registrations precede extension mounts; order and id break ties.
    .sort((left, right) => Number(Boolean(right.tab.viewId)) - Number(Boolean(left.tab.viewId))
      || (left.tab.order ?? 50) - (right.tab.order ?? 50) || left.tab.id.localeCompare(right.tab.id));
  return filterTabsByModules(all, enabled);
}

function registeredView(pluginId: string, viewId: string): PluginViewItem | undefined {
  const registration = coreHost.getSnapshot(pluginId)[0]?.views.find((view) => view.id === viewId);
  return registration ? { key: `${pluginId}:${registration.id}`, pluginId, registration } : undefined;
}

/** A third-party tab renders through the public `mount(element, context)`.
 * Its own try/catch is not optional: PluginViewErrorBoundary catches a React
 * render, not a throw out of an imperative mount. */
function ObjectTabMount({ item, objectId, objectType }: { item: TabItem; objectId: string; objectType: string }) {
  const holder = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    setFailed("");
    element.replaceChildren();
    let disposable: { dispose?: () => void } | void;
    try {
      disposable = item.tab.mount(element, { objectId, objectType }) as { dispose?: () => void } | void;
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      return;
    }
    return () => {
      try { disposable?.dispose?.(); } catch { /* a plugin that throws on the way out must not take the screen with it */ }
      element.replaceChildren();
    };
  }, [item, objectId, objectType]);
  if (failed) return <div className="core-container-slot-empty"><p>{item.pluginId} could not render this tab: {failed}</p></div>;
  return <div className="core-container-slot" ref={holder} />;
}

const LAYOUT_ICONS: Record<ViewLayout, typeof LayoutGrid> = { gallery: LayoutGrid, list: ListIcon, table: Table2, kanban: Columns3, calendar: CalendarDays };
const LAYOUT_LABELS: Record<ViewLayout, string> = { gallery: "Gallery", list: "List", table: "Table", kanban: "Kanban", calendar: "Calendar" };
/** Icons by tab id: ids are the tabs' own names, never plugin ids (core-collection-check). */
const TAB_ICONS: Record<string, typeof LayoutGrid> = { timeline: ChartGantt, milestones: Flag, calendar: CalendarDays, finance: Wallet, board: PenTool, overview: LayoutDashboard, notes: FileText };
const icon = (Glyph: typeof LayoutGrid) => <Glyph size={15} strokeWidth={1.75} />;
const viewKey = (tabId: string, viewId: string) => `${tabId}::${viewId}`;
const newViewId = () => `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export function CorePluginContainerPanel({
  objectType,
  containerId,
  onOpenObject,
}: {
  objectType: string;
  containerId: string;
  onOpenObject: PluginViewHostBridge["openObject"];
}) {
  const { t } = useCoreI18n();
  const [enabledModules, setEnabledModules] = useState<string[] | undefined>(undefined);
  /** `_modules` absent once read: the container never chose its modules (NO-228). */
  const [legacy, setLegacy] = useState(false);
  const [nextUpDays, setNextUpDays] = useState(() => nextUpDaysOf(undefined));
  const [savedViews, setSavedViews] = useState<PluginViewDefinition[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerOpener = useRef<HTMLElement | null>(null);
  function showModulePicker() {
    pickerOpener.current = document.activeElement?.closest('[role="menu"]')?.parentElement
      ?.querySelector<HTMLElement>(':scope > button[aria-expanded]') ?? null;
    setPickerOpen(true);
  }
  const [renaming, setRenaming] = useState(false);
  const [deleted, setDeleted] = useState<{ view: PluginViewDefinition; index: number } | null>(null);
  const showModulesButton = CONTAINER_KINDS.includes(objectType);
  const saveGeneration = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  // The container's own props decide which modules exist (`_modules`) and which
  // saved views it has (`_views`, written by the views plugin and by this picker).
  // Reload them when the container changes and whenever the workspace signals a change.
  useEffect(() => {
    let cancelled = false;
    // Drop the previous container's set immediately: until the async read
    // resolves the picker falls back to "all tabs" rather than filtering B by A.
    setEnabledModules(undefined);
    setLegacy(false);
    setSavedViews([]);
    setRenaming(false);
    setDeleted(null);
    const readModules = () => {
      // A read that started before one of our own saves may carry the older list: drop it.
      const started = saveGeneration.current;
      return coreDataApi.objects.get(containerId).then((object) => {
        if (cancelled || !object || started !== saveGeneration.current) return;
        const enabled = parseEnabledModules(object.props);
        setEnabledModules(enabled);
        setLegacy(enabled === undefined);
        setNextUpDays(parseNextUpDays(object.props));
        setSavedViews(viewsFromObject(object));
      });
    };
    void readModules();
    const refresh = () => { void readModules(); };
    window.addEventListener("notible:workspace-changed", refresh);
    return () => { cancelled = true; window.removeEventListener("notible:workspace-changed", refresh); };
  }, [containerId]);

  useEffect(() => {
    if (!deleted) return;
    const timer = window.setTimeout(() => setDeleted(null), 8000);
    return () => window.clearTimeout(timer);
  }, [deleted]);

  const [tabs, setTabs] = useState<TabItem[]>(() => objectTabsFor(objectType, enabledModules));
  useEffect(() => {
    const refresh = () => setTabs(objectTabsFor(objectType, enabledModules));
    refresh();
    return coreHost.onChange(refresh).dispose;
  }, [objectType, enabledModules]);

  // Per object and persistent: reopening a project lands where you left it. The
  // saved view keeps the views plugin's own key, so a choice made before 1.1 still holds.
  const storageKey = `notible.objectTab.${containerId}`;
  const viewStorageKey = `notible.activeView.${containerId}`;
  const [activeId, setActiveId] = useState<string>(() => localStorage.getItem(storageKey) ?? "");
  const [activeViewId, setActiveViewId] = useState<string>(() => localStorage.getItem(viewStorageKey) ?? "");
  useEffect(() => {
    setActiveId(localStorage.getItem(storageKey) ?? "");
    setActiveViewId(localStorage.getItem(viewStorageKey) ?? "");
  }, [storageKey, viewStorageKey]);

  // NO-228: for a container with no saved module list, ask each module whether it holds anything.
  // Read-only. Until a module answers it is left out; an answer that throws counts as "has content",
  // and a module without `hasContent` is always listed (see legacyListedTabs).
  const [content, setContent] = useState<{ containerId: string; map: Map<string, boolean> }>({ containerId: "", map: new Map() });
  useEffect(() => {
    if (!legacy) return;
    let cancelled = false;
    const check = () => {
      const owners = tabs.filter(({ tab }) => !tab.module && typeof tab.hasContent === "function");
      void Promise.all(owners.map(async ({ pluginId, tab }) => {
        let has = true;
        // CCS/1 RULE:HAS-CONTENT-TIMEOUT An answer that never comes counts as content after 3 s, so one
        // stuck plugin cannot keep every module that asks out of the picker (Promise.all waits for all).
        let timer = 0;
        try {
          has = await Promise.race([
            Promise.resolve(tab.hasContent!(containerId)),
            new Promise<boolean>((resolve) => { timer = window.setTimeout(() => resolve(true), 3000); }),
          ]);
        } catch { has = true; } finally { window.clearTimeout(timer); }
        return [moduleId(pluginId, tab.id), has === true] as const;
      })).then((pairs) => {
        if (cancelled) return;
        // Same answers as before: keep the same object, so the picker does not re-render on every change.
        setContent((current) => current.containerId === containerId && current.map.size === pairs.length && pairs.every(([id, has]) => current.map.get(id) === has)
          ? current
          : { containerId, map: new Map(pairs) });
      });
    };
    check();
    window.addEventListener("notible:workspace-changed", check);
    return () => { cancelled = true; window.removeEventListener("notible:workspace-changed", check); };
  }, [legacy, tabs, containerId]);
  const shownTabs = useMemo(
    () => legacy ? legacyListedTabs(tabs, objectType, content.containerId === containerId ? content.map : new Map(), activeId || undefined) : tabs,
    [legacy, tabs, objectType, content, containerId, activeId],
  );
  const listed = useMemo(() => shownTabs.filter(({ tab }) => tab.placement !== "actions"), [shownTabs]);
  // A stored tab whose plugin has since been switched off must fall back, not leave an empty screen.
  const active = useMemo(() => tabs.find(({ tab }) => tab.id === activeId) ?? listed[0] ?? tabs[0], [tabs, listed, activeId]);
  // CCS/1 RULE:ONE-CALENDAR NO-292 (after NO-224) A container whose picker lists a Calendar module (a
  // project: the views calendar; a workspace: Planning's) has exactly one Calendar entry. Saved views
  // laid out as Calendar are not listed there and "Show as" offers no Calendar; their data stays in
  // _views (a folder, with no Calendar module, still lists them). Only when every saved view is a
  // Calendar are they listed anyway, so the saved-views screen stays reachable.
  const hasCalendarTab = listed.some(({ tab }) => !tab.savedViews && tab.id === "calendar");
  const pickerViews = useMemo(() => {
    if (!hasCalendarTab) return savedViews;
    const rest = savedViews.filter((view) => view.layout !== "calendar");
    return rest.length > 0 ? rest : savedViews;
  }, [hasCalendarTab, savedViews]);
  const activeView = active?.tab.savedViews ? pickerViews.find((view) => view.id === activeViewId) ?? pickerViews[0] : undefined;

  function selectTab(id: string, viewId?: string) {
    setActiveId(id);
    localStorage.setItem(storageKey, id);
    if (viewId) {
      setActiveViewId(viewId);
      localStorage.setItem(viewStorageKey, viewId);
    }
  }

  // "Modules and view settings" and the ⋯ screens open from the header's ⋯ menu,
  // which lives in Core's shell; each event names the container it is for.
  useEffect(() => {
    const openModules = (event: Event) => {
      if ((event as CustomEvent<{ containerId?: string }>).detail?.containerId === containerId) showModulePicker();
    };
    const openTab = (event: Event) => {
      const detail = (event as CustomEvent<{ containerId?: string; tabId?: string }>).detail;
      if (detail?.containerId === containerId && detail.tabId) selectTab(detail.tabId);
    };
    window.addEventListener(OPEN_CONTAINER_MODULES_EVENT, openModules);
    window.addEventListener(OPEN_CONTAINER_TAB_EVENT, openTab);
    return () => { window.removeEventListener(OPEN_CONTAINER_MODULES_EVENT, openModules); window.removeEventListener(OPEN_CONTAINER_TAB_EVENT, openTab); };
    // selectTab only touches state setters and this container's keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerId]);

  const tabLabel = ({ pluginId, tab }: TabItem) => {
    const label = objectTabLabel(pluginId, tab, objectType);
    return coreHost.getPluginContext(pluginId)?.i18n.t(label) ?? t(label);
  };
  const viewName = (view: PluginViewDefinition) => (view.id === "tasks" && view.name === "Tasks") || (view.id === "default" && view.name === "Main") ? t(view.name) : view.name;

  // CCS/1 RULE:VIEW-PICKER-ENTRIES Work = saved views (one entry each, layout icon) then the other
  // "work" tabs; Project = everything else listed. Tabs placed in ⋯ ("actions") never appear here.
  const entries = useMemo<ViewPickerEntry[]>(() => {
    const work: ViewPickerEntry[] = [];
    const project: ViewPickerEntry[] = [];
    for (const item of listed) {
      if (item.tab.savedViews) {
        for (const view of pickerViews) work.push({ key: viewKey(item.tab.id, view.id), label: viewName(view), group: "work", icon: icon(LAYOUT_ICONS[view.layout] ?? LayoutGrid) });
        continue;
      }
      const entry: ViewPickerEntry = { key: item.tab.id, label: tabLabel(item), group: item.tab.group === "work" ? "work" : "project", icon: icon(TAB_ICONS[item.tab.id] ?? Puzzle) };
      (entry.group === "work" ? work : project).push(entry);
    }
    return [...work, ...project];
    // tabLabel/viewName read t and the host, which change with the tabs and language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, pickerViews, t]);
  const activeKey = active ? (active.tab.savedViews && activeView ? viewKey(active.tab.id, activeView.id) : active.tab.id) : "";

  /** Edit `_views` as stored now (never a stale copy), one save at a time; every other prop stays as it is. */
  function saveViews(change: (views: PluginViewDefinition[]) => PluginViewDefinition[]) {
    saveGeneration.current += 1;
    const run = saveQueue.current.then(async () => {
      const current = await coreDataApi.objects.get(containerId);
      if (!current) return;
      const props = JSON.parse(current.props || "{}") as Record<string, unknown>;
      const next = change(viewsFromObject(current));
      await coreDataApi.objects.update(containerId, { props: JSON.stringify({ ...props, _views: next }) }, current.updated_at);
      saveGeneration.current += 1;
      setSavedViews(next);
      window.dispatchEvent(new Event("notible:workspace-changed"));
    });
    saveQueue.current = run.catch(() => {});
    return run;
  }
  const viewsTab = listed.find(({ tab }) => tab.savedViews);
  const report = (error: unknown) => console.error("Could not save views", error);
  const onNewView = viewsTab ? () => {
    const created: PluginViewDefinition = { id: newViewId(), name: t("New view"), layout: activeView?.layout ?? "table", ...(activeView?.typeFilter ? { typeFilter: activeView.typeFilter } : {}) };
    selectTab(viewsTab.tab.id, created.id);
    void saveViews((views) => [...views, created]).then(() => setRenaming(true)).catch(report);
  } : undefined;
  const savedViewActions = activeView && active?.tab.savedViews ? {
    layouts: VIEW_LAYOUTS.filter((layout) => layout !== "calendar" || !hasCalendarTab || activeView.layout === "calendar").map((layout) => ({ id: layout, label: t(LAYOUT_LABELS[layout]), icon: icon(LAYOUT_ICONS[layout]) })),
    layout: activeView.layout,
    canDelete: pickerViews.length > 1,
    onRename: (name: string) => void saveViews((views) => views.map((view) => view.id === activeView.id ? { ...view, name } : view)).catch(report),
    onDuplicate: () => {
      const copy = { ...activeView, id: newViewId(), name: t("{name} copy", { name: viewName(activeView) }) };
      selectTab(active.tab.id, copy.id);
      void saveViews((views) => [...views, copy]).catch(report);
    },
    onDelete: () => {
      const index = savedViews.findIndex((view) => view.id === activeView.id);
      const remaining = pickerViews.filter((view) => view.id !== activeView.id);
      if (remaining.length === 0) return;
      selectTab(active.tab.id, remaining[0].id);
      setDeleted({ view: activeView, index });
      void saveViews((views) => views.filter((view) => view.id !== activeView.id)).catch(report);
    },
    onLayout: (layout: string) => void saveViews((views) => views.map((view) => view.id === activeView.id ? { ...view, layout: layout as ViewLayout } : view)).catch(report),
  } : undefined;
  const actionTab = active && active.tab.placement === "actions" ? active : undefined;

  const pickerNode: ReactNode = entries.length > 0 || actionTab ? <ContainerViewPicker
    entries={entries}
    activeKey={activeKey}
    current={actionTab ? { label: tabLabel(actionTab), icon: icon(Puzzle) } : undefined}
    onSelect={(key) => { const [tabId, viewId] = key.split("::"); selectTab(tabId, viewId); }}
    savedView={savedViewActions}
    onNewView={onNewView}
    onModules={showModulesButton ? showModulePicker : undefined}
    renaming={renaming}
    onRenamingChange={setRenaming}
  /> : null;

  const undo = deleted ? <div className="core-view-undo" role="status">{t("Deleted view {name}", { name: deleted.view.name })}<button type="button" onClick={() => {
    const { view: back, index } = deleted;
    setDeleted(null);
    if (viewsTab) selectTab(viewsTab.tab.id, back.id);
    void saveViews((views) => { const restored = views.filter((view) => view.id !== back.id); restored.splice(Math.min(index, restored.length), 0, back); return restored; }).catch(report);
  }}>{t("Undo")}</button></div> : null;

  const picker = (pickerOpen && showModulesButton) ? (
    <ContainerModulePicker
      objectKind={objectType as "project" | "folder" | "space"}
      // Absent `_modules` means "every tab is on" (see parseEnabledModules) —
      // preselect all of them here too, not just the newborn-container defaults,
      // or the checkboxes would show fewer tabs enabled than are actually shown.
      // NO-228: a container with no saved list preselects what its picker shows (defaults, modules
      // with content, the open one), so the boxes match the screen; nothing is saved until Save.
      initialSelection={enabledModules ? normaliseModules(enabledModules) : availableModules(coreHost.getSnapshot(), objectType).map((row) => row.id)
        .filter((id) => !legacy || shownTabs.some(({ pluginId, tab }) => moduleId(pluginId, tab.module || tab.id) === id))}
      // Only workspaces have the Overview's "Next up"; the dialog shows the
      // horizon control when this is set.
      nextUpDays={objectType === "space" ? nextUpDays : undefined}
      onCancel={() => { setPickerOpen(false); pickerOpener.current?.focus(); }}
      onConfirm={async (moduleIds, _name, settings) => {
        try {
          const current = await coreDataApi.objects.get(containerId);
          if (!current) return;
          let props = JSON.parse(current.props || "{}") as Record<string, unknown>;
          // An empty selection degrades to the back-compat "all tabs" — omit
          // the key rather than persisting `_modules: []`.
          if (moduleIds.length === 0) delete props._modules;
          else props._modules = moduleIds;
          // CCS/1 RULE:NEXT-UP-SAVE Saved on the workspace's props, next to `_modules`, by the same Save (NO-215).
          if (settings?.nextUpDays !== undefined) {
            props = withNextUpDays(props, settings.nextUpDays);
            setNextUpDays(settings.nextUpDays);
          }
          await coreDataApi.objects.update(containerId, { props: JSON.stringify(props) }, current.updated_at);
          setEnabledModules(moduleIds.length ? moduleIds : undefined);
          setPickerOpen(false);
          window.dispatchEvent(new Event("notible:workspace-changed"));
        } catch (error) {
          // Leave the picker open so the choice is not lost silently.
          console.error("Could not save modules", error);
        }
      }}
    />
  ) : null;

  if (!active) {
    return <>
      {picker}
      <div className="core-container-slot-empty"><p>{t("No active plugin contributes a view for this object type. It still saves as a plain note in the meantime.")}</p>
        {showModulesButton && <p>{t("Turn a module back on under ⋯ → Modules and view settings.")}</p>}</div>
    </>;
  }

  const host: PluginViewHostBridge = {
    openObject: onOpenObject,
    notifyChanged: () => window.dispatchEvent(new Event("notible:workspace-changed")),
  };

  const view = active.tab.viewId ? registeredView(active.pluginId, active.tab.viewId) : undefined;
  // CCS/1 RULE:PICKER-IN-TOOLBAR A screen that draws the picker itself (the views surface) gets it as a
  // prop, so its toolbar stays one row; every other screen gets it in a slim row above it.
  const inToolbar = Boolean(view && active.tab.rendersViewPicker);

  return <>
    {!inToolbar && pickerNode && <div className="core-view-picker-row">{pickerNode}</div>}
    {undo}
    {picker}
    {view
      ? <div className="core-container-slot" key={active.tab.id}><PluginViewRegistrationSurface item={view} host={host} viewProps={{ initialContainerId: containerId, ...(active.tab.viewProps ?? {}), ...(inToolbar ? { viewPicker: pickerNode, activeViewId: activeView?.id } : {}) }} /></div>
      : <ObjectTabMount key={active.tab.id} item={active} objectId={containerId} objectType={objectType} />}
  </>;
}
