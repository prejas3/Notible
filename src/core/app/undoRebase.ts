/**
 * Undo history across an outside write (NO-243, UNDO-REBASE).
 *
 * The editor keeps undo as whole-note snapshots. When a sync, plugin or AI
 * write replaces the open note's text, every snapshot still describes the
 * note *without* that write, so restoring one would erase it. Each snapshot
 * is moved onto the new text instead: the outside change is applied to it,
 * the same way it was applied to the note. Where the snapshot's own edit and
 * the outside change touch the same text, nobody can say which one should
 * win, so that snapshot and every older one are dropped: Ctrl+Z then stops
 * there rather than erase someone else's write.
 */

/** The one region where `from` and `to` differ, in `from`'s coordinates. */
interface Change { start: number; end: number; text: string }

function changeBetween(from: string, to: string): Change | null {
  if (from === to) return null;
  const limit = Math.min(from.length, to.length);
  let prefix = 0;
  while (prefix < limit && from.charCodeAt(prefix) === to.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (suffix < limit - prefix && from.charCodeAt(from.length - 1 - suffix) === to.charCodeAt(to.length - 1 - suffix)) suffix += 1;
  return { start: prefix, end: from.length - suffix, text: to.slice(prefix, to.length - suffix) };
}

/**
 * `snapshot` with the change that turned `before` into `after` applied too,
 * or null when that change and the snapshot's own difference from `before`
 * overlap (or are two insertions at the same point, whose order is unknown).
 */
export function rebaseSnapshot(before: string, snapshot: string, after: string): string | null {
  const outside = changeBetween(before, after);
  if (!outside) return snapshot;
  const own = changeBetween(before, snapshot);
  if (!own) return after;
  // By position; at the same point an insertion goes before a replacement.
  const ownFirst = own.start < outside.start || (own.start === outside.start && own.start === own.end);
  const [first, second] = ownFirst ? [own, outside] : [outside, own];
  if (first.end > second.start) return null;
  if (first.start === first.end && second.start === second.end && first.start === second.start) return null;
  return before.slice(0, first.start) + first.text + before.slice(first.end, second.start) + second.text + before.slice(second.end);
}

/**
 * The undo stack (oldest first) moved onto `after`. Snapshots that cannot be
 * moved end the history: they and everything older are dropped.
 */
export function rebaseUndoStack(stack: readonly string[], before: string, after: string): string[] {
  if (before === after) return [...stack];
  const kept: string[] = [];
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const moved = rebaseSnapshot(before, stack[index], after);
    if (moved === null) break;
    if (moved !== after && kept[0] !== moved) kept.unshift(moved);
  }
  return kept;
}
