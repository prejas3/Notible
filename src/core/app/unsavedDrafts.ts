/**
 * CCS/1 RULE:UNSAVED-DRAFT (NO-478)
 * RULE:text whose save failed is put aside (DRAFT-STORE), one entry per opening of a note | a save that lands removes the entry of its own opening, never another one
 * RULE:a draft never replaces newer text: what changed on both sides since is kept twice (the draft becomes a note of its own)
 * WHY:the database refuses the text at that moment, so it can't be the place to keep it
 */
export interface UnsavedDraft {
  title: string;
  /** Absent: only the title was edited. */
  content?: string;
  /** Title and content fingerprint of the version the text was typed on. Absent in drafts of Notible 1.3.0 and older. */
  base?: { title: string; content: string };
  /** Which window put it aside, and in what order there. Absent before 1.3.1. */
  order?: { run: string; n: number };
}
type Text = { title?: string | null; content?: string | null };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Before a draft's note id. Notible 1.3.0 and older kept the draft under just that, in localStorage. */
export const PREFIX = "notible.unsavedDraft.";
/** Text fingerprint (FNV-1a, 32 bit, with the length): only tells whether a version is still the same. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

export const draftKey = (id: string, opening: string | number) => `${PREFIX}${id}.${opening}`;

const run = crypto.randomUUID();
let count = 0;

/** The later of two drafts of one opening; null when nobody can tell (another window's, or an older Notible's). */
export function laterDraft(a: string, b: string): string | null {
  if (a === b) return a;
  const order = (value: string) => { try { return (JSON.parse(value) as UnsavedDraft)?.order; } catch { return undefined; } };
  const x = order(a), y = order(b);
  return x && y && x.run === y.run && x.n !== y.n ? (x.n > y.n ? a : b) : null;
}

export function putAside(store: Store, key: string, text: { title: string; content?: string }, base: Text): void {
  const draft: UnsavedDraft = { title: text.title, content: text.content, base: { title: base.title ?? "", content: fingerprint(base.content ?? "") }, order: { run, n: count += 1 } };
  store.setItem(key, JSON.stringify(draft));
}

/** Every draft of a note, oldest opening first. An unreadable entry is removed: it holds no text. */
export function draftsOf(store: Store, id: string): { key: string; draft: UnsavedDraft }[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key && (key === PREFIX + id || key.startsWith(`${PREFIX}${id}.`))) keys.push(key);
  }
  return keys.sort().flatMap((key) => {
    try {
      const draft = JSON.parse(store.getItem(key) ?? "") as UnsavedDraft;
      if (typeof draft?.title === "string" && (draft.content === undefined || typeof draft.content === "string")) return [{ key, draft }];
    } catch { /* below */ }
    store.removeItem(key);
    return [];
  });
}

/**
 * What to do with a draft now that the note is `now`: "saved" (nothing in it is
 * missing), "both" (the note changed too), or the text to put in the editor.
 */
export function settleDraft(draft: UnsavedDraft, now: Text): "saved" | "both" | { title: string; content: string } {
  const title = now.title ?? "", content = now.content ?? "";
  const newTitle = draft.title !== title && draft.title !== draft.base?.title;
  const newContent = draft.content !== undefined && draft.content !== content && fingerprint(draft.content) !== draft.base?.content;
  if (!newTitle && !newContent) return "saved";
  if (newTitle && title !== draft.base?.title) return "both";
  if (newContent && fingerprint(content) !== draft.base?.content) return "both";
  return { title: newTitle ? draft.title : title, content: newContent ? draft.content! : content };
}
