import { useLayoutEffect, useRef, type RefObject } from "react";

// CCS/1 RULE:ACTION-MENU One peer open. Outside pointer or focus yields to its destination.
// Escape restores the opener. Arrows wrap enabled actions, Enter activates the focused button.
// Keep form controls and nested pickers in charge of their keys.
export function useActionMenu(
  open: unknown,
  root: RefObject<HTMLElement | null>,
  dismiss: () => void,
  trigger?: RefObject<HTMLElement | null>,
) {
  const close = useRef(dismiss);
  useLayoutEffect(() => { close.current = dismiss; });
  useLayoutEffect(() => {
    const menu = root.current;
    if (!open || !menu) return;
    const opener = trigger?.current ?? document.activeElement;
    const buttons = () => [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")]
      .filter(button => button.getAttribute("aria-disabled") !== "true" && button.getClientRects().length);
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (target instanceof Element && target.closest("#nb-popover-layer")) return;
      if (!menu.contains(target) && !trigger?.current?.contains(target)) close.current();
    };
    const key = (event: KeyboardEvent) => {
      if (!menu.contains(event.target as Node) || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        return;
      }
      if (!(event.target instanceof HTMLButtonElement) || event.target.matches('[role="combobox"]')) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const items = buttons();
      if (!items.length) return;
      event.preventDefault();
      event.stopPropagation();
      const index = items.indexOf(event.target);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", key);
    if (!menu.contains(document.activeElement)) buttons()[0]?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", key);
    };
  }, [open, root, trigger]);
}
