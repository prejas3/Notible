import { PREFIX } from "./unsavedDrafts.ts";

/**
 * CCS/1 RULE:DRAFT-STORE (NO-478)
 * RULE:drafts are read from memory and written to IndexedDB with strict durability; localStorage only holds those of Notible 1.3.0 and older, or a refused write
 * WHY:WebView2 limits how often it writes localStorage to disk (minutes after a busy start), so a killed app lost a draft kept only there
 */
const memory = new Map<string, string>();
const removed = new Set<string>();
let database: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("notible-unsaved-drafts", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("drafts"); };
    request.onsuccess = () => resolve(request.result);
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

export const draftStore = {
  get length() { return memory.size; },
  key: (index: number) => [...memory.keys()][index] ?? null,
  getItem: (key: string) => memory.get(key) ?? null,
  setItem(key: string, value: string) {
    memory.set(key, value);
    write((drafts) => drafts.put(value, key)).catch((reason) => {
      console.error("[notible] unsaved text went to localStorage instead:", reason);
      if (memory.get(key) === value) try { localStorage.setItem(key, value); } catch { /* still in memory */ }
    });
  },
  removeItem(key: string) {
    removed.add(key);
    memory.delete(key);
    localStorage.removeItem(key);
    write((drafts) => drafts.delete(key)).catch((reason) => console.error("[notible] removing saved text failed:", reason));
  },
};

async function read(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction("drafts").objectStore("drafts").openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(); return; }
      const key = String(cursor.key);
      if (!memory.has(key) && !removed.has(key)) memory.set(key, String(cursor.value));
      cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
}

let loading: Promise<void> | null = null;
/** Reading can take seconds right after a start, so nothing waits for it: the note open by then takes its draft when this resolves. */
export function loadDrafts(): Promise<void> {
  loading ??= (async () => {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX) && !memory.has(key)) memory.set(key, localStorage.getItem(key)!);
    await read().catch((reason) => console.error("[notible] reading unsaved text failed:", reason));
  })();
  return loading;
}
