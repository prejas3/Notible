/** Re-arm after sleep and local timezone changes as well as at midnight. */
export function watchLocalDay(refresh: () => void) {
  let timer: number;
  function schedule() {
    window.clearTimeout(timer);
    const now = new Date();
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    timer = window.setTimeout(update, +next - +now);
  }
  function update() {
    schedule();
    refresh();
  }
  schedule();
  document.addEventListener("visibilitychange", update);
  window.addEventListener("focus", update);
  window.addEventListener("pageshow", update);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", update);
    window.removeEventListener("focus", update);
    window.removeEventListener("pageshow", update);
  };
}
