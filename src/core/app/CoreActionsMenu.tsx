import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Ellipsis } from "lucide-react";

export interface CoreActionsMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  /** A rule above this item (before Delete). */
  separatorBefore?: boolean;
  disabled?: boolean;
  /** Runs the action. Return `"keep-open"` to leave the menu open (a step
   * such as a delete confirmation replaces the items in place). */
  run: () => void | "keep-open";
}

/**
 * The "⋯" actions menu in a container's header (NO-216).
 *
 * CCS/1 RULE:CONTAINER-ACTIONS-MENU Workspaces, projects and folders keep
 * their rare actions (Move to…, Download, Modules and view settings…,
 * Delete) behind one ⋯ named after the container ("Project actions"), with
 * the same menu look, labels and delete confirmation as the sidebar row's
 * right-click menu. Keyboard: Enter/Space opens and focuses the first item,
 * arrows/Home/End move, Escape closes and returns focus to ⋯.
 */
export function CoreActionsMenu({ label, open, onOpenChange, items, confirm, disabled }: {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CoreActionsMenuItem[];
  /** When set, shown in place of the items (a delete confirmation). */
  confirm?: ReactNode;
  disabled?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const menuButtons = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  const close = (refocus: boolean) => {
    onOpenChange(false);
    if (refocus) triggerRef.current?.focus();
  };

  // Focus the first item when the menu opens, and the first control of a
  // confirmation when one replaces the items.
  useLayoutEffect(() => {
    if (open) menuButtons()[0]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refocus only on open/confirm changes
  }, [open, Boolean(confirm)]);

  useEffect(() => {
    if (!open) return;
    const closeWhenOutside = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node | null)) close(false);
    };
    window.addEventListener("pointerdown", closeWhenOutside);
    return () => window.removeEventListener("pointerdown", closeWhenOutside);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- close only reads refs and the latest callback
  }, [open]);

  function onMenuKeyDown(event: React.KeyboardEvent) {
    const buttons = menuButtons();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (next: number) => { event.preventDefault(); buttons[(next + buttons.length) % buttons.length]?.focus(); };
    if (event.key === "ArrowDown") focus(index + 1);
    else if (event.key === "ArrowUp") focus(index < 0 ? buttons.length - 1 : index - 1);
    else if (event.key === "Home") focus(0);
    else if (event.key === "End") focus(buttons.length - 1);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === "Tab") close(false);
  }

  return <div className="core-move-wrap core-actions-menu" ref={wrapRef}>
    <button
      type="button"
      ref={triggerRef}
      className="core-icon-action core-action-tooltip core-actions-trigger"
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      disabled={disabled}
      onClick={() => onOpenChange(!open)}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" && !open) { event.preventDefault(); onOpenChange(true); }
      }}
    ><Ellipsis size={16} aria-hidden="true" /></button>
    {open && <div className="core-create-menu core-row-context-menu core-actions-menu-list" role="menu" aria-label={label} ref={menuRef} onKeyDown={onMenuKeyDown}>
      {confirm ?? items.map((item) => <div key={item.id} className="core-actions-menu-item" role="none">
        {item.separatorBefore && <hr className="core-actions-menu-separator" aria-hidden="true" />}
        <button
          type="button"
          role="menuitem"
          className={item.danger ? "core-menu-item-danger" : undefined}
          disabled={item.disabled}
          onClick={() => { if (item.run() !== "keep-open") onOpenChange(false); }}
        >{item.icon}{item.label}</button>
      </div>)}
    </div>}
  </div>;
}
