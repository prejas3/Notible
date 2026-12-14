import { useEffect, useRef, useState } from "react";
import { applyTrash, trashSnapshot } from "../data/core-data-api.ts";
import { currentLocaleTag, useCoreI18n } from "./core-i18n.ts";
import { purgeResult, purgeTitle, trashScope, units, type TrashRow } from "./trash.ts";

type Preview = { root: string | null; restore: boolean; changed?: boolean };

export function TrashPanel({ busy, setBusy, reload, showNotice, openLog, typeLabel }: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  reload: () => Promise<unknown>;
  showNotice: (message: string) => void;
  openLog: () => void;
  typeLabel: (type: string) => string;
}) {
  const { t } = useCoreI18n();
  const pl = currentLocaleTag().startsWith("pl");
  const [rows, setRows] = useState<TrashRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const request = useRef(0);

  async function refresh(next: Preview | null = null) {
    const seq = ++request.current;
    try {
      const fresh = await trashSnapshot();
      if (seq !== request.current) return;
      setFailed(false);
      setRows(fresh);
      const target = fresh.find(r => r.id === next?.root);
      if (next && (next.root ? !target || (!next.restore && target.until !== null) : !fresh.some(r => r.until === null))) {
        setPreview(null);
        showNotice(pl ? "Zawartość kosza się zmieniła. Sprawdź listę." : "Trash changed. Check the list again.");
      } else setPreview(next);
    } catch {
      if (seq === request.current) { setFailed(true); setPreview(null); }
    }
  }

  useEffect(() => { void refresh(); return () => { request.current++; }; }, []);
  useEffect(() => { if (preview) cancel.current?.focus(); }, [preview]);
  useEffect(() => {
    if (!rows || failed || busy || preview) return;
    const deadlines = rows.flatMap(r => r.until === null ? [] : [r.until]);
    if (!deadlines.length) return;
    const timer = window.setTimeout(() => void refresh(),
      Math.max(1000, Math.min(...deadlines) - Date.now() + 50));
    return () => window.clearTimeout(timer);
  }, [rows, failed, busy, preview]);

  const trashObjects = rows ?? [];
  const root = trashObjects.find(r => r.id === preview?.root) ?? null;
  const restore = !!preview?.restore;
  const { tree, eligible, held } = trashScope(trashObjects, root);
  const items = restore ? trashScope(trashObjects, root, true).tree : eligible;
  const all = trashScope(trashObjects, null);
  const name = (r: TrashRow) => r.title || t("Untitled note");
  const time = (at: number) => new Date(at).toLocaleString(pl ? "pl-PL" : "en-GB", {
    day: "numeric", month: pl ? "long" : "short", hour: "2-digit", minute: "2-digit",
    year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
  const protection = (r: TrashRow) => (pl ? "Porządkowanie przez AI" : "AI cleanup") +
    (r.until === null ? "" : (pl ? " · Ochrona do " : " · Protected until ") + time(r.until));
  const count = (n: number) => units(n, pl);
  const locked = busy || failed || !!preview;

  async function execute(selected: TrashRow[], action: Preview) {
    setBusy(true);
    request.current++;
    try {
      if (!await applyTrash(trashObjects, selected.map(r => r.id), action.restore)) {
        await refresh({ ...action, changed: true });
        return;
      }
      setPreview(null);
      await refresh();
      showNotice(action.restore ? t("Restored.") : purgeResult(selected.length, held.length, pl));
      await reload().catch(() => showNotice(pl ? "Odśwież listę notatek." : "Refresh the notes list."));
    } catch {
      setFailed(true);
      setPreview(null);
    } finally { setBusy(false); }
  }

  return <section className="core-trash">
    <div className="core-settings-group-heading"><h3>{t("Trash")}</h3>
      <p>{pl ? "Przywróć wybrane elementy bez zastępowania bazy danych." : "Restore individual items without replacing your database."}</p>
    </div>
    {failed && <p role="alert">{pl ? "Nie można potwierdzić stanu kosza. Usuwanie zablokowane." : "Could not verify Trash protection. Deletion is blocked."}
      <button className="core-secondary-action" onClick={() => void refresh()}>{pl ? "Spróbuj ponownie" : "Retry"}</button></p>}
    {rows && <div className="core-collection">
      <div className="core-collection-summary">
        <div><strong>{rows.length ? count(rows.length) : t("Empty.")}</strong>
          {!!all.held.length && <p>{pl ? "Do usunięcia: " : "Eligible: "}{count(all.eligible.length)} · {pl ? "Pod ochroną: " : "Protected: "}{count(all.held.length)}</p>}
          {!!rows.length && !all.eligible.length && <p>{pl ? "Wszystkie elementy są objęte 24-godzinną ochroną po zatwierdzeniu. Możesz je teraz przywrócić." : "All items are protected for 24 hours from approval. You can restore them now."}</p>}
        </div>
        {!!all.eligible.length && <button className="core-button core-button-danger" disabled={locked} onClick={() => setPreview({ root: null, restore: false })}>{t("Empty trash")}</button>}
      </div>
      {preview && !!items.length && <div className={restore ? "core-restore-confirm is-restore" : "core-restore-confirm"} role="alertdialog" aria-labelledby="trash-title" onKeyDown={e => { if (e.key === "Escape" && !busy) setPreview(null); }}>
        {preview.changed && <p role="alert">{pl ? "Kosz się zmienił. Sprawdź ponownie." : "Trash changed. Review the new selection."}</p>}
        <strong id="trash-title">{restore ? (pl ? "Co przywrócić?" : "What should come back?") : root ? purgeTitle(items, pl) : pl ? "Trwale usunąć " + count(items.length) + "?" : "Delete " + count(items.length) + " forever?"}</strong>
        <details open={!!root}><summary>{count(items.length)}</summary>
          <ul>{items.map(r => <li key={r.id}>{name(r)} · {typeLabel(r.type)}</li>)}</ul>
        </details>
        {root?.missing && restore && <p>{pl ? "Pierwotna lokalizacja jest niedostępna lub zmieniona." : "Original location unavailable or changed."}</p>}
        {restore && tree.length > 1 && <p>{pl ? "Przywrócenie tylko tego elementu pozostawi zawartość w koszu." : "Restoring only this item leaves its contents in Trash."}</p>}
        {restore && tree.length > items.length && <p>{pl ? "Poza tą operacją pozostaną w koszu: " : "Outside this batch, staying in Trash: "}{tree.filter(r => !items.includes(r)).map(name).join(", ")}</p>}
        {!restore && !!held.length && <p>{pl ? "Pozostaną pod ochroną: " : "Protected in Trash: "}{count(held.length)}<br/>{held.map(r => name(r) + " · " + protection(r)).join(" / ")}</p>}
        {!restore && <p>{t("This cannot be undone.")}</p>}
        <div className="core-restore-confirm-actions">
          <button ref={cancel} className="core-button core-button-secondary" disabled={busy} onClick={() => setPreview(null)}>{t("Cancel")}</button>
          {restore && root && <button className="core-button" disabled={busy} onClick={() => void execute([root], preview)}>{pl ? "Przywróć tylko „" + name(root) + "”" : "Restore only “" + name(root) + "”"}</button>}
          {(!restore || items.length > 1) && <button className={restore ? "core-button" : "core-button core-button-danger"} disabled={busy} onClick={() => void execute(items, preview)}>
            {restore ? t("Restore") + " · " + count(items.length) : pl ? "Usuń trwale " + count(items.length) : "Delete " + count(items.length) + " forever"}
          </button>}
        </div>
      </div>}
      {!!rows.length && <details className="core-collection-disclosure" open={rows.length <= 5 || undefined}>
        <summary>{t("Show all {count}", { count: rows.length })}</summary>
        {trashObjects.map(r => <div className="core-collection-row" key={r.id}>
          <div><strong>{name(r)}</strong>
            <span className="core-collection-meta">{typeLabel(r.type)} · {r.path.length ? r.path.map(v => v || t("Untitled note")).join(" / ") : t("All notes")} · {time(r.trashed_at)}</span>
            {r.missing && <span className="core-collection-meta">{pl ? "Pierwotna lokalizacja jest niedostępna lub zmieniona." : "Original location unavailable or changed."}</span>}
            {(r.ai || r.until !== null) && <span className="core-collection-meta">{protection(r)} · <button className="core-secondary-action" onClick={openLog}>{pl ? "Zobacz dziennik" : "View cleanup log"}</button></span>}
          </div>
          <span className="core-collection-actions">
            <button className="core-secondary-action" disabled={locked} onClick={() => {
              const action = { root: r.id, restore: true };
              if (r.missing || ["folder", "project", "space"].includes(r.type) || rows.some(child => child.parent_id === r.id)) setPreview(action);
              else void execute([r], action);
            }}>{r.until === null ? t("Restore") : pl ? "Przywróć teraz" : "Restore now"}</button>
            <button className="core-secondary-action core-secondary-action-danger" disabled={locked || r.until !== null} onClick={() => setPreview({ root: r.id, restore: false })}>{t("Delete forever")}</button>
          </span>
        </div>)}
      </details>}
    </div>}
  </section>;
}
