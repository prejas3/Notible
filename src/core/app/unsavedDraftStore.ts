import { fingerprint, laterDraft, PREFIX } from "./unsavedDrafts.ts";

/**
 * CCS/1 RULE:DRAFT-STORE (NO-478)
 * RULE:drafts are read from memory and written to IndexedDB with strict durability; localStorage only holds those of Notible 1.3.0 and older, or a refused write
 * RULE:a draft can be in both places, older in either. The later one counts; both are kept when that can't be told. Nothing is offered before both are read
 * WHY:WebView2 limits how often it writes localStorage to disk (minutes after a busy start), so a killed app lost a draft kept only there
 */
const memory = new Map<string, string>();
const removed = new Set<string>();
let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("notible-unsaved-drafts", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("drafts"); };
    request.onsuccess = () => {
      request.result.onclose = () => { database = null; };
      resolve(request.result);
    };
    request.onerror = () => { database = null; reject(request.error); };
  });
  return database;
}

async function write(change: (drafts: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("drafts", "readwrite", { durability: "strict" });
    change(transaction.objectStore("drafts"));
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

/** Resolves to whether the text is on disk, or no longer wanted. */
async function store(key: string, value: string): Promise<boolean> {
  memory.set(key, value);
  try {
    await write((drafts) => drafts.put(value, key));
    // What an earlier refused write left there is older now.
    if (memory.get(key) === value) localStorage.removeItem(key);
    return true;
  } catch (reason) {
    console.error("[notible] unsaved text went to localStorage instead:", reason);
    if (memory.get(key) !== value) return true;
    try { localStorage.setItem(key, value); return true; } catch { return false; /* still in memory */ }
  }
}

export const draftStore = {
  get length() { return memory.size; },
  key: (index: number) => [...memory.keys()][index] ?? null,
  getItem: (key: string) => memory.get(key) ?? null,
  setItem(key: string, value: string) { void store(key, value); },
  removeItem(key: string) {
    removed.add(key);
    memory.delete(key);
    localStorage.removeItem(key);
    write((drafts) => drafts.delete(key)).catch((reason) => console.error("[notible] removing saved text failed:", reason));
  },
};

async function read(): Promise<Map<string, string>> {
  const db = await open();
  const found = new Map<string, string>();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction("drafts").objectStore("drafts").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      found.set(String(cursor.key), String(cursor.value));
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
  return found;
}

/** Keeps the text of localStorage as a draft of its own, next to the one it can't be compared with. */
async function keepBeside(key: string, value: string): Promise<void> {
  const own = `${key}.${fingerprint(value)}`;
  if (await store(own, value) && localStorage.getItem(key) === value) localStorage.removeItem(key);
}

let loading: Promise<void> | null = null;
/** Reading can take seconds right after a start, so nothing waits for it: the note open by then takes its draft when this resolves. */
export function loadDrafts(): Promise<void> {
  loading ??= (async () => {
    const found = await read().catch((reason) => { console.error("[notible] reading unsaved text failed:", reason); return null; });
    const mine = (key: string) => memory.has(key) || removed.has(key); // put aside or saved since the start
    const beside: [string, string][] = [];
    for (const key of Object.keys(localStorage)) {
      const value = localStorage.getItem(key);
      if (!key.startsWith(PREFIX) || value === null || mine(key)) continue;
      const other = found?.get(key);
      const later = other === undefined ? value : laterDraft(value, other);
      // Unread, the database may hold a later one under this key: don't take its place.
      if (!found || later === null) beside.push([key, value]);
      else found.set(key, later);
    }
    for (const [key, value] of found ?? []) if (!mine(key)) memory.set(key, value);
    for (const [key, value] of beside) void keepBeside(key, value);
  })();
  return loading;
}
