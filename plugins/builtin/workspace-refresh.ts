import { useEffect, useLayoutEffect, useRef } from "react";
import type { PluginEvents } from "../../packages/plugin-api/src/index.ts";

export function isObjectConflict(value: unknown): boolean {
  return String(value instanceof Error ? value.message : value).toLowerCase() === "conflict";
}

// CCS/1 FLOW: Object events and workspace notifications share one scoped query per burst.
// WHY: Sync can announce a workspace change without individual object events.
export function useWorkspaceRefresh(
  events: PluginEvents,
  scope: string | undefined,
  refresh: (signal: AbortSignal) => Promise<void>,
) {
  const latest = useRef(refresh);
  useLayoutEffect(() => { latest.current = refresh; }, [refresh]);
  useEffect(() => {
    if (!scope) return;
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let pending = false;
    function schedule() {
      pending = true;
      if (running || timer !== undefined || lifetime.signal.aborted) return;
      timer = setTimeout(async () => {
        timer = undefined;
        pending = false;
        running = true;
        try {
          await latest.current(lifetime.signal);
        } finally {
          running = false;
          if (pending) schedule();
        }
      }, 50);
    }
    const subscriptions = ["workspace.changed", "object.created", "object.updated", "object.trashed", "object.deleted"]
      .map((event) => events.on(event, schedule));
    return () => {
      lifetime.abort();
      clearTimeout(timer);
      subscriptions.forEach((subscription) => subscription.dispose());
    };
  }, [events, scope]);
}
