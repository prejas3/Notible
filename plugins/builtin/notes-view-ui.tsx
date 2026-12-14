import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, FileText, Folder, Search, Square } from "lucide-react";
import "./surface.css";
import "./views-ui.css";
import "./notes-view-ui.css";
import type { PluginContext } from "../../packages/plugin-api/src/index.ts";
import { containerRecords, notesRows, sortNotesRows, type NotesSortKey as SortKey, type NotesRow as Row } from "./views.ts";
import { PluginI18nProvider, useT, type Translate } from "./i18n.tsx";
import { useWorkspaceRefresh } from "./workspace-refresh.ts";
import { formatDate } from "../../src/core/ui/index.ts";
import { appLocale } from "./app-locale.ts";

// CCS/1 M:notes-view | NO-211
// FLOW: container -> containerRecords (folders entered, nested projects not) -> notes + folders
//   -> index.query(kind=task, checked=false, objectIds=notes) -> rows [Note | Folder | ☐ N open | Changed]
// RULE: a folder row counts the open checkboxes of every note under it; New note goes through Core
//   ("notible:new-note") so the blank-note rules of + → New note apply.

interface HostBridge { openObject(id: string): Promise<void>; notifyChanged(): void; }
interface Props { context: unknown; host?: HostBridge; initialContainerId?: string; viewPicker?: ReactNode }


const DAY_MS = 86_400_000;

/** "today", "3 days ago", then a date: whole sentences, so every language can order them. */
export function changedLabel(time: number, now: number, t: Translate): string {
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY_MS);
  if (days <= 0) return t("today");
  if (days === 1) return t("yesterday");
  if (days < 14) return t("{count} days ago", { count: days });
  return formatDate(new Date(time).toISOString().slice(0, 10), appLocale()) || new Date(time).toLocaleDateString();
}

function NotesViewInner({ context: rawContext, host, initialContainerId, viewPicker }: Props) {
  const context = rawContext as PluginContext;
  const t = useT();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "changed", dir: "desc" });
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const now = Date.now();

  async function load(signal?: AbortSignal) {
    if (!initialContainerId) return;
    try {
      const records = await containerRecords(context, initialContainerId);
      const noteIds = records.filter((record) => record.type === "note").map((record) => record.id);
      const open = new Map<string, number>();
      if (noteIds.length > 0) {
        const entries = await context.data.index.query({ kind: "task", checked: false, objectIds: noteIds, limit: 20000 });
        for (const entry of entries) open.set(entry.object_id, (open.get(entry.object_id) ?? 0) + 1);
      }
      if (!signal?.aborted) { setRows(notesRows(initialContainerId, records, open)); setError(""); }
    } catch (value) {
      if (!signal?.aborted) setError(value instanceof Error ? value.message : String(value));
    }
  }
  useEffect(() => { setRows(null); const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); },
    // load reads only the container id and context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialContainerId]);
  useWorkspaceRefresh(context.events, initialContainerId, async (signal) => { await load(signal); });

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortNotesRows((rows ?? []).filter((row) => !q || (row.title || "").toLowerCase().includes(q) || row.folder.toLowerCase().includes(q)), sort.key, sort.dir);
  }, [rows, search, sort]);
  const noteCount = (rows ?? []).filter((row) => row.kind === "note").length;
  const newNote = () => { if (initialContainerId) window.dispatchEvent(new CustomEvent("notible:new-note", { detail: { parentId: initialContainerId } })); };
  const header = (key: SortKey, label: string) => {
    const on = sort.key === key;
    return <th scope="col" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`nv-sort${on ? " is-on" : ""}`} onClick={() => setSort((current) => current.key === key ? { key, dir: current.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "changed" || key === "open" ? "desc" : "asc" })}>
        {label}{on && (sort.dir === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
      </button>
    </th>;
  };

  return <article className="plugin-domain-view nv" data-plugin-view="notible.views.notes">
    <div className="plugin-view-toolbar">
      {viewPicker}
      <span className="plugin-view-count" role="status" aria-label={rows ? t("{count} notes", { count: noteCount }) : t("Loading…")}>{rows ? noteCount : "…"}</span>
      <span className="plugin-view-toolbar-gap" />
      {searchOpen || search
        ? <input type="search" className="plugin-view-search" autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("Search…")} aria-label={t("Search")}
            onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); event.stopPropagation(); if (search) setSearch(""); else { setSearchOpen(false); requestAnimationFrame(() => searchButton.current?.focus()); } }}
            onBlur={(event) => { if (!event.currentTarget.value) setSearchOpen(false); }} />
        : <button ref={searchButton} type="button" className="plugin-view-icon-btn" aria-label={t("Search")} title={t("Search")} onClick={() => setSearchOpen(true)}><Search size={15} aria-hidden="true" /></button>}
      <button type="button" className="btn-primary" onClick={newNote}>{t("New note")}</button>
    </div>
    {error && <div role="alert" className="plugin-view-error">{error}</div>}
    {rows && rows.length === 0 && <div className="plugin-view-list-empty nv-empty" role="status">
      <strong>{t("No notes here yet")}</strong>
      <p>{t("Notes and folders you keep here appear in this list, with their open checkboxes and when they last changed.")}</p>
      <button type="button" className="plugin-view-chip" onClick={newNote}>{t("New note")}</button>
    </div>}
    {rows && rows.length > 0 && shown.length === 0 && <div className="plugin-view-list-empty nv-empty" role="status">
      <strong>{t("Nothing matches")}</strong>
      <button type="button" className="plugin-view-chip" onClick={() => { setSearch(""); setSearchOpen(false); }}>{t("Clear search")}</button>
    </div>}
    {shown.length > 0 && <table className="nv-table">
      <thead><tr>{header("title", t("Note"))}{header("folder", t("Folder"))}{header("open", t("Checkboxes"))}{header("changed", t("Changed"))}</tr></thead>
      <tbody>{shown.map((row) => <tr key={row.id} className={row.kind === "folder" ? "is-folder" : undefined}>
        <td className="nv-title"><button type="button" onClick={() => void host?.openObject(row.id)}>
          {row.kind === "folder" ? <Folder size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
          <span>{row.title || t(row.kind === "folder" ? "Untitled" : "Untitled note")}</span>
        </button></td>
        <td className="nv-folder">{row.folderId ? <button type="button" onClick={() => void host?.openObject(row.folderId!)}>{row.folder}</button> : <span aria-label={t("Not in a folder")}>—</span>}</td>
        <td className="nv-open">{row.open > 0 ? <span><Square size={12} aria-hidden="true" />{t("{count} open", { count: row.open })}</span> : <span className="nv-none">—</span>}</td>
        <td className="nv-changed"><time dateTime={new Date(row.changed).toISOString()} title={new Date(row.changed).toLocaleString()}>{changedLabel(row.changed, now, t)}</time></td>
      </tr>)}</tbody>
    </table>}
  </article>;
}

export default function NotesView(props: Props) {
  return <PluginI18nProvider context={props.context as PluginContext}><NotesViewInner {...props} /></PluginI18nProvider>;
}
