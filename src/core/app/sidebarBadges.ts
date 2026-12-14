/** Each mount owns one contribution, even when a plugin registers several widgets. */
export function createSidebarBadges() {
  const listeners = new Set<() => void>();
  const counts = new Map<symbol, number>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    total: () => Array.from(counts.values()).reduce((sum, count) => sum + count, 0),
    mount() {
      const key = Symbol();
      counts.set(key, 0);
      return {
        setBadge(value: number) {
          const count = Number.isSafeInteger(value) && value > 0 ? value : 0;
          if (!counts.has(key) || counts.get(key) === count) return;
          counts.set(key, count);
          listeners.forEach((notify) => notify());
        },
        dispose() {
          const previous = counts.get(key);
          counts.delete(key);
          if (previous) listeners.forEach((notify) => notify());
        },
      };
    },
  };
}
