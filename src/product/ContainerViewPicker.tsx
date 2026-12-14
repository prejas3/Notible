import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Pencil, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useCoreI18n } from "../core/app/core-i18n";
import "./ContainerViewPicker.css";

/**
 * CCS/1 RULE:CONTAINER-VIEW-PICKER One picker per container replaces the tab strip, the saved-view
 * picker and the layout buttons (NO-223, NO-210 Variant B). It lists the container's saved views and
 * its other modules in two groups; the footer edits the current saved view. Custom menu, no native
 * controls. Core owns it; the views surface renders it inside its own toolbar so that stays one row.
 */
export interface ViewPickerEntry {
  key: string;
  label: string;
  group: "work" | "project";
  icon: ReactNode;
}

export interface SavedViewActions {
  layouts: Array<{ id: string; label: string; icon: ReactNode }>;
  layout: string;
  canDelete: boolean;
  onRename: (name: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onLayout: (layout: string) => void;
}

export function ContainerViewPicker({ entries, activeKey, current, onSelect, savedView, onNewView, onModules, renaming, onRenamingChange }: {
  entries: ViewPickerEntry[];
  activeKey: string;
  /** What the trigger shows when the active screen is not in the list (a ⋯ screen such as Automations). */
  current?: { label: string; icon: ReactNode };
  onSelect: (key: string) => void;
  savedView?: SavedViewActions;
  /** Present when the container has saved views. */
  onNewView?: () => void;
  onModules?: () => void;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
}) {
  const { t } = useCoreI18n();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const active = entries.find((entry) => entry.key === activeKey);
  const shown = active ?? current;
  const [draft, setDraft] = useState("");

  const renameBox = useRef<HTMLInputElement>(null);
  // CCS/1 RULE:RENAME-SELECTED The box mounts already holding the name (set while rendering, when
  // renaming starts) and is focused and selected in the same commit, so no keystroke can land
  // between focus and select and append to "New view" (NO-228; a frame-late select lost that race).
  const [renameStarted, setRenameStarted] = useState(false);
  if (renaming !== renameStarted) {
    setRenameStarted(renaming);
    if (renaming) setDraft(active?.label ?? "");
  }
  useLayoutEffect(() => {
    if (!renaming) return;
    renameBox.current?.focus();
    renameBox.current?.select();
  }, [renaming]);

  useEffect(() => {
    if (!open) return;
    const focusables = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    requestAnimationFrame(() => (menu.current?.querySelector<HTMLButtonElement>("[aria-checked=true]") ?? focusables()[0])?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); return; }
      if (event.key === "Tab") { setOpen(false); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const items = focusables();
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    };
    const onDown = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onDown, true); };
  }, [open]);

  const choose = (run: () => void) => { setOpen(false); run(); };
  const group = (name: "work" | "project", heading: string) => {
    const items = entries.filter((entry) => entry.group === name);
    if (items.length === 0) return null;
    return <div className="cvp-group" role="group" aria-label={heading}>
      <span className="cvp-heading" aria-hidden="true">{heading}</span>
      {items.map((entry) => <button key={entry.key} type="button" role="menuitemradio" aria-checked={entry.key === activeKey} className={`cvp-item${entry.key === activeKey ? " is-active" : ""}`} onClick={() => choose(() => onSelect(entry.key))}>
        <span className="cvp-icon" aria-hidden="true">{entry.icon}</span><span className="cvp-label">{entry.label}</span>{entry.key === activeKey && <Check size={14} aria-hidden="true" />}
      </button>)}
    </div>;
  };

  if (renaming && savedView) {
    return <span className="cvp" ref={wrap}>
      <input ref={renameBox} className="cvp-rename" aria-label={t("View name")} value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { const name = draft.trim(); onRenamingChange(false); if (name && name !== active?.label) savedView.onRename(name); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(active?.label ?? ""); onRenamingChange(false); }
        }} />
    </span>;
  }

  return <span className="cvp" ref={wrap}>
    <button ref={trigger} type="button" className="cvp-trigger" aria-haspopup="menu" aria-expanded={open} title={t("Choose a view")} onClick={() => setOpen((value) => !value)}>
      {shown && <span className="cvp-icon" aria-hidden="true">{shown.icon}</span>}
      <span className="cvp-label">{shown?.label ?? t("Views")}</span>
      <ChevronDown size={14} aria-hidden="true" className="cvp-caret" />
    </button>
    {open && <div className="cvp-menu" role="menu" aria-label={t("Views")} ref={menu}>
      {group("work", t("Work"))}
      {group("project", t("Project"))}
      {savedView && <div className="cvp-footer">
          <div className="cvp-layouts" role="group" aria-label={t("Show as")}>
            <span className="cvp-heading" aria-hidden="true">{t("Show as")}</span>
            <span className="cvp-layout-row">{savedView.layouts.map((layout) => <button key={layout.id} type="button" className={`cvp-layout${layout.id === savedView.layout ? " is-active" : ""}`} aria-pressed={layout.id === savedView.layout} aria-label={layout.label} title={layout.label} onClick={() => savedView.onLayout(layout.id)}>{layout.icon}</button>)}</span>
          </div>
      </div>}
      {/* SETTINGS-LOOK-B (NO-297): views, then layout, then actions with icons; Delete view last, after a separator. */}
      {(onNewView || savedView || onModules) && <div className="cvp-actions" role="group" aria-label={t("View actions")}>
        {onNewView && <button type="button" role="menuitem" className="cvp-action" onClick={() => choose(onNewView)}><Plus size={15} aria-hidden="true" />{t("New view")}</button>}
        {savedView && <>
          <button type="button" role="menuitem" className="cvp-action" onClick={() => choose(() => onRenamingChange(true))}><Pencil size={15} aria-hidden="true" />{t("Rename view")}</button>
          <button type="button" role="menuitem" className="cvp-action" onClick={() => choose(savedView.onDuplicate)}><Copy size={15} aria-hidden="true" />{t("Duplicate view")}</button>
        </>}
        {onModules && <button type="button" role="menuitem" className="cvp-action" onClick={() => choose(onModules)}><SlidersHorizontal size={15} aria-hidden="true" />{t("Modules and view settings…")}</button>}
      </div>}
      {savedView?.canDelete && <div className="cvp-danger">
        <button type="button" role="menuitem" className="cvp-action is-danger" onClick={() => choose(savedView.onDelete)}><Trash2 size={15} aria-hidden="true" />{t("Delete view")}</button>
      </div>}
    </div>}
  </span>;
}
