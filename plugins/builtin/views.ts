import { inWeek, parseDay, matchesDeadline, type DeadlineFilter, type workDeadline } from "./work-deadline.ts";
import type { Disposable, PluginContext, PluginObject, ViewMount } from "../../packages/plugin-api/src/index.ts";
import { createBuiltinSurface } from "./scaffold.ts";
import { workTableHasContent } from "./module-content.ts";

export type ViewLayout = "gallery" | "list" | "table" | "kanban" | "calendar";
export type PluginViewScope = { kind: "workspace" } | { kind: "container"; id: string } | { kind: "type"; type: string };
export interface PluginViewCondition { kind: "condition"; id?: string; field: string; operator: string; value?: string; }
export interface PluginViewQuery { kind: "group"; id?: string; combinator: "and" | "or"; children: Array<PluginViewCondition | PluginViewQuery>; }
export function viewCreateDefaults(query: PluginViewQuery | undefined): Record<string, string> {
  const values = new Map<string, Set<string>>();
  function collect(group: PluginViewQuery | undefined) {
    if (group?.combinator !== "and") return;
    for (const child of group.children) {
      if (child.kind === "group") collect(child);
      else if (child.operator === "equals" && child.value && ["type", "status", "priority", "due"].includes(child.field)) {
        const choices = values.get(child.field) ?? new Set<string>();
        choices.add(child.value);
        values.set(child.field, choices);
      }
    }
  }
  collect(query);
  return Object.fromEntries([...values].filter(([, choices]) => choices.size === 1).map(([field, choices]) => [field, [...choices][0]]));
}

export interface PluginViewDefinition {
  id: string;
  name: string;
  layout: ViewLayout;
  typeFilter?: string;
  query?: PluginViewQuery;
  dataSourceId?: string;
  source?: { version: 1; scope: PluginViewScope; query?: PluginViewQuery };
  /** Table layout state, persisted per view. Optional — absent means defaults. */
  columnSort?: { id: string; desc: boolean };
  columnWidths?: Record<string, number>;
  columnFilters?: Record<string, string>;
  /** Sort for every layout (the Table's own column sort wins while one is set). Absent = manual/stored order. */
  sort?: { field: SortField; dir: "asc" | "desc" };
  /** The "Filter and sort" quick chips (NO-222). Absent = no quick filter. */
  quick?: PluginViewQuickFilter;
}

export type SortField = "title" | "created_at" | "updated_at" | "due" | "priority";

// CCS/1 RULE:VIEW-QUICK-FILTER Quick chips live on the view beside `query`: Due chips OR together,
// Priority chips OR together, the two groups AND; the Advanced query still applies on top.
export type QuickDue = DeadlineFilter;
export const QUICK_DUE: QuickDue[] = ["overdue", "today", "soon", "this_week", "no_date"];
export interface PluginViewQuickFilter { due?: QuickDue[]; priority?: string[]; }

/** What a quick chip needs to know about one record. */
export interface QuickFacts { priority: string; deadline: ReturnType<typeof workDeadline>; }

export function isThisWeek(date: string, now = new Date()): boolean {
  return inWeek(parseDay(date), now);
}

export function matchesQuickFilter(facts: QuickFacts, quick: PluginViewQuickFilter | undefined): boolean {
  if (!quick) return true;
  const due = (quick.due ?? []).filter((value) => QUICK_DUE.includes(value));
  if (due.length > 0 && !due.some((value) => matchesDeadline(facts.deadline, value))) return false;
  const priority = (quick.priority ?? []).map((value) => value.toLowerCase());
  if (priority.length > 0 && !priority.includes(facts.priority.toLowerCase())) return false;
  return true;
}

/** How many quick chips are on; an empty filter is stored as absent. */
export function quickFilterCount(quick: PluginViewQuickFilter | undefined): number {
  return (quick?.due?.length ?? 0) + (quick?.priority?.length ?? 0);
}

export function toggleQuick(quick: PluginViewQuickFilter | undefined, key: "due" | "priority", value: string): PluginViewQuickFilter | undefined {
  const current = (quick?.[key] ?? []) as string[];
  const nextValues = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
  const next: PluginViewQuickFilter = { ...quick, [key]: nextValues.length > 0 ? nextValues : undefined };
  if (!next.due) delete next.due;
  if (!next.priority) delete next.priority;
  return quickFilterCount(next) > 0 ? next : undefined;
}

export const VIEW_LAYOUTS: ViewLayout[] = ["gallery", "list", "table", "kanban", "calendar"];

/** Container / structural types that are never list rows. A view with no
 * explicit `typeFilter` (a fresh "all types" view, or a legacy pack view that
 * predates typeFilter) still hides these — otherwise the Tasks board lists the
 * project's Whiteboard, sub-folders, etc. alongside its tasks. */
export const NON_RECORD_TYPES = new Set(["space", "project", "folder", "dashboard", "whiteboard"]);

export function passesTypeFilter(objectType: string, typeFilter?: string): boolean {
  return typeFilter ? objectType === typeFilter : !NON_RECORD_TYPES.has(objectType);
}

/** Layout name migration. Two retired names normalise to `gallery` on read and
 * re-save that way on the next edit — no forced rewrite:
 *   - `canvas` — a card grid, confusing next to the Whiteboard's canvas.
 *   - `form`   — a read-only prop dump; `+ New record` and the Properties
 *     panel cover it (removed in 0.78.9).
 * Any other unknown value also falls back to `gallery`. */
function normaliseLayout(value: unknown): ViewLayout {
  return VIEW_LAYOUTS.includes(value as ViewLayout) ? value as ViewLayout : "gallery";
}

/** Month grid (Monday-first) for the calendar layout. `month` is 0-indexed.
 * Only as many whole weeks as the month actually touches — 4 to 6, never a
 * fixed 6. Leading/trailing cells belong to the adjacent months and are
 * flagged `inMonth: false`. Pure — unit-tested in views-parity-check. */
export function monthGrid(year: number, month: number): Array<{ iso: string; inMonth: boolean }> {
  const lead = (new Date(year, month, 1).getDay() || 7) - 1;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((lead + daysInMonth) / 7) * 7;
  const cells: Array<{ iso: string; inMonth: boolean }> = [];
  for (let i = 0; i < cellCount; i++) {
    const d = new Date(year, month, 1 - lead + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    cells.push({ iso, inMonth: d.getMonth() === month && d.getFullYear() === year });
  }
  return cells;
}

function readProps(value: string): Record<string, unknown> {
  try { const parsed = JSON.parse(value) as unknown; return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}; } catch { return {}; }
}

export function viewsFromObject(object: PluginObject): PluginViewDefinition[] {
  const raw = readProps(object.props)._views;
  if (Array.isArray(raw)) return raw
    .filter((value): value is PluginViewDefinition => !!value && typeof value === "object" && typeof (value as PluginViewDefinition).id === "string" && typeof (value as PluginViewDefinition).layout === "string")
    .map((value) => ({ ...value, layout: normaliseLayout(value.layout) }));
  // A project with no explicit _views renders one Kanban of its tasks — the
  // "Tasks" module's default surface. Editing or adding views behaves like any
  // container and persists to _views on first change (tolerant read, no write).
  if (object.type === "project") {
    return [{ id: "tasks", name: "Tasks", layout: "kanban", typeFilter: "task" }];
  }
  let layout: ViewLayout = "gallery";
  try {
    const stored = localStorage.getItem(`notible.containerView.${object.id}`);
    layout = normaliseLayout(stored);
  } catch { /* localStorage is optional in Core/test environments */ }
  return [{ id: "default", name: "Main", layout }];
}

export async function ensureDefaultView(context: PluginContext, input?: unknown) {
  const value = input && typeof input === "object" ? input as { containerId?: unknown; layout?: unknown; name?: unknown } : {};
  if (typeof value.containerId !== "string" || !value.containerId) throw new Error("containerId is required");
  const current = await context.data.objects.get(value.containerId);
  if (!current) throw new Error(`Container not found: ${value.containerId}`);
  const props = readProps(current.props);
  const views = Array.isArray(props._views) ? viewsFromObject(current) : [];
  if (views.length > 0) return { pluginId: context.manifest.id, containerId: current.id, created: false, views };
  const layout = normaliseLayout(value.layout);
  const next = [{ id: "default", name: typeof value.name === "string" && value.name.trim() ? value.name.trim() : "Main", layout }];
  await context.data.objects.update(current.id, { props: JSON.stringify({ ...props, _views: next }) }, current.updated_at);
  return { pluginId: context.manifest.id, containerId: current.id, created: true, views: next };
}

/**
 * The dashboard is loaded on first mount, not imported at module scope.
 *
 * Two reasons, and both matter: its implementation pulls in a stylesheet,
 * which the headless check scripts cannot import; and a workspace surface
 * nobody opens should not cost anything. This is also the pattern a
 * third-party plugin would use to keep its entry module small — `mount` may
 * return its disposable asynchronously as long as it returns one.
 */
const mountWorkspaceDashboard: ViewMount = (context) => {
  let disposed = false;
  let inner: Disposable | void;
  void import("./workspace-dashboard-ui.ts").then((module) => {
    if (disposed) return;
    inner = module.mountWorkspaceDashboard(context);
  });
  return {
    dispose: () => {
      disposed = true;
      inner?.dispose();
    },
  };
};

/**
 * CCS/1 RULE:CONTAINER-RECORDS A container's records are its children plus what sits in its
 * folders, at any depth (NO-211: a project's notes in folders showed nowhere). Only folders
 * are entered: a nested project or workspace keeps its own work. Capped like the flat query.
 */
export async function containerRecords(context: PluginContext, containerId: string, limit = 5000): Promise<PluginObject[]> {
  const out: PluginObject[] = [];
  const seen = new Set<string>([containerId]);
  let level = [containerId];
  for (let depth = 0; level.length > 0 && depth < 12 && out.length < limit; depth += 1) {
    const children = (await Promise.all(level.map((id) => context.data.objects.query({ parentId: id, limit })))).flat();
    const next: string[] = [];
    for (const child of children) {
      if (seen.has(child.id) || out.length >= limit) continue;
      seen.add(child.id);
      out.push(child);
      if (child.type === "folder") next.push(child.id);
    }
    level = next;
  }
  return out;
}

export type NotesSortKey = "changed" | "title" | "folder" | "open";
export interface NotesRow { id: string; kind: "note" | "folder"; title: string; folder: string; folderId: string | null; open: number; changed: number }

/** Rows for a container's notes and folders, with each one's folder path. Pure; checked in views-parity-check. */
export function notesRows(containerId: string, records: PluginObject[], openByNote: Map<string, number>): NotesRow[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  const path = (parentId: string | null | undefined): string => {
    const names: string[] = [];
    let at = parentId ?? null;
    for (let guard = 0; at && at !== containerId && guard < 12; guard += 1) {
      const folder = byId.get(at);
      if (!folder || folder.type !== "folder") break;
      names.unshift(folder.title || "Untitled");
      at = folder.parent_id ?? null;
    }
    return names.join(" / ");
  };
  const notes = records.filter((record) => record.type === "note");
  const folders = records.filter((record) => record.type === "folder");
  const underFolder = (folderId: string, note: PluginObject) => {
    let at = note.parent_id ?? null;
    for (let guard = 0; at && guard < 12; guard += 1) { if (at === folderId) return true; at = byId.get(at)?.parent_id ?? null; }
    return false;
  };
  return [
    ...folders.map((folder) => ({ id: folder.id, kind: "folder" as const, title: folder.title, folder: path(folder.parent_id), folderId: folder.parent_id === containerId ? null : folder.parent_id ?? null,
      open: notes.filter((note) => underFolder(folder.id, note)).reduce((sum, note) => sum + (openByNote.get(note.id) ?? 0), 0),
      changed: Math.max(folder.updated_at, ...notes.filter((note) => underFolder(folder.id, note)).map((note) => note.updated_at)) })),
    ...notes.map((note) => ({ id: note.id, kind: "note" as const, title: note.title, folder: path(note.parent_id), folderId: note.parent_id === containerId ? null : note.parent_id ?? null,
      open: openByNote.get(note.id) ?? 0, changed: note.updated_at })),
  ];
}

export function sortNotesRows(rows: NotesRow[], key: NotesSortKey, dir: "asc" | "desc"): NotesRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return [...rows].sort((a, b) => {
    const primary = key === "changed" ? a.changed - b.changed : key === "open" ? a.open - b.open
      : key === "folder" ? text(a.folder, b.folder) : text(a.title || "", b.title || "");
    return primary * sign || b.changed - a.changed || text(a.title || "", b.title || "");
  });
}

export const viewsPlugin = createBuiltinSurface({
  manifest: { id: "notible.views", name: "Views and Dashboards", version: "0.1.0", apiVersion: "0.1", entry: "index.ts", description: "Persisted list, table, kanban, calendar, gallery and form view definitions.", permissions: ["data.read", "data.write", "workspace.ui"] },
  capability: "views",
  commandName: "Ensure default view",
  viewTitle: "Views",
  // No Settings panel: views are created and edited on the container they
  // belong to (the folder Table tab / workspace Dashboard tab below), not in
  // a global settings section. The 2 object tabs satisfy the surface check.
  onCommand: ensureDefaultView,
  viewRender: (context) => ({ kind: "react-loader", loader: () => import("./views-ui"), context }),
  // A workspace has no status/priority/due of its own, so table/kanban/
  // calendar/form over it were meaningless. It gets its own dashboard —
  // projects with progress, deadlines, open tasks from note bodies and
  // recent objects — and that dashboard is written against the PUBLIC plugin
  // contract (`mount`), not Core's privileged React path. See
  // workspace-dashboard-ui.ts for why.
  extraViews: [
    { id: "workspace-dashboard", title: "Workspace dashboard", mount: mountWorkspaceDashboard },
    // NO-211: a project's or folder's notes and folders, with open checkboxes. Lazy, like the main surface.
    { id: "notes-view", title: "Notes", render: (context) => ({ kind: "react-loader", loader: () => import("./notes-view-ui"), context }) },
    // NO-224: the one Calendar of a project: dated work with the Planning calendar's events and sync.
    { id: "calendar-view", title: "Calendar", render: (context) => ({ kind: "react-loader", loader: () => import("./calendar-view-ui"), context }) },
  ],

  objectTabs: [
    { id: "tasks", label: "Tasks", description: "A board of this project's tasks; add list, calendar or filtered views alongside it.", objectTypes: ["project", "folder"], defaultFor: ["project", "folder"], order: 0, viewId: "surface", group: "work", savedViews: true, rendersViewPicker: true },
    { id: "table", label: "Table", description: "A flat table of everything across this workspace's containers.", objectTypes: ["space"], order: 1, viewId: "surface", group: "work", savedViews: true, rendersViewPicker: true, hasContent: workTableHasContent },
    // Goes with the Tasks module (`module`): every project with Tasks on gets Notes, no data migration.
    { id: "calendar", label: "Calendar", description: "This project's dated tasks and issues on a month calendar, with its calendar events and external calendars when Planning is on.", objectTypes: ["project"], order: 1, viewId: "calendar-view", group: "work", module: "tasks", rendersViewPicker: true },
    { id: "notes", label: "Notes", description: "This project's notes and folders, with their open checkboxes and when they last changed.", objectTypes: ["project", "folder"], order: 2, viewId: "notes-view", group: "project", module: "tasks", rendersViewPicker: true },
    { id: "overview", label: "Overview", description: "The way into this workspace's projects, and work that is overdue or due soon.", objectTypes: ["space"], defaultFor: ["space"], order: 0, viewId: "workspace-dashboard", group: "work" },
  ],
});

// ---------------------------------------------------------------------------
// CSV helpers (Views table import/export). Pure; unit-tested in
// scripts/views-parity-check.mjs.

const CSV_BUILTIN_COLUMNS = ["title", "type", "status", "priority", "due", "tags"] as const;
const CSV_HIDDEN_KEYS = new Set(["icon", "color", "favorite", "_views", "_customFields", "trashed"]);

/** RFC-4180-ish parser. Separator is a tab when line 1 has more tabs than
 * commas, else a comma. `""` inside a quoted field is a literal quote; a
 * newline inside quotes is kept. Rows are padded / truncated to header width. */
export function parseDelimited(text: string): { headers: string[]; rows: string[][] } {
  const firstBreak = text.search(/\r?\n/);
  const firstLine = text.slice(0, firstBreak === -1 ? text.length : firstBreak);
  const sep = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : ",";
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === sep) { record.push(field); field = ""; continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      record.push(field); field = "";
      records.push(record); record = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || record.length > 0) { record.push(field); records.push(record); }
  while (records.length > 0 && records[records.length - 1].every((cell) => cell === "")) records.pop();
  const headers = records.shift() ?? [];
  const rows = records.map((r) => {
    const out = r.slice(0, headers.length);
    while (out.length < headers.length) out.push("");
    return out;
  });
  return { headers, rows };
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** `["title","type","status","priority","due","tags", ...customKeys]` header,
 * one CRLF-terminated row per object. `extraFields` overrides the discovered
 * custom keys. Values with a comma / quote / newline are quoted. */
export function objectsToCsv(objects: PluginObject[], extraFields?: string[]): string {
  const parsed = objects.map((object) => readProps(object.props));
  const custom = extraFields ?? [...new Set(parsed.flatMap((p) => Object.keys(p)))]
    .filter((k) => !CSV_BUILTIN_COLUMNS.includes(k as (typeof CSV_BUILTIN_COLUMNS)[number]) && !CSV_HIDDEN_KEYS.has(k) && !k.startsWith("_"))
    .sort();
  const header = [...CSV_BUILTIN_COLUMNS, ...custom];
  const lines = [header.map(csvCell).join(",")];
  objects.forEach((object, index) => {
    const p = parsed[index];
    const tags = Array.isArray(p.tags) ? (p.tags as unknown[]).filter((t): t is string => typeof t === "string").join("; ") : "";
    const row = [
      object.title ?? "",
      object.type ?? "",
      typeof p.status === "string" ? p.status : "",
      typeof p.priority === "string" ? p.priority : "",
      typeof p.due === "string" ? p.due : "",
      tags,
      ...custom.map((k) => { const v = p[k]; return v == null ? "" : String(v); }),
    ];
    lines.push(row.map(csvCell).join(","));
  });
  return lines.join("\r\n") + "\r\n";
}
