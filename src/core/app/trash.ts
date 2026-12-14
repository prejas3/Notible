export interface TrashRow {
  id: string;
  type: string;
  title: string;
  parent_id: string | null;
  trashed_at: number;
  updated_at: number;
  batch: string | null;
  path: string[];
  missing: boolean;
  ai: boolean;
  until: number | null;
}

export function trashScope(rows: TrashRow[], root: TrashRow | null, sameBatch = false) {
  const tree = root ? [root] : [...rows];
  if (root) {
    const seen = new Set([root.id]);
    for (const parent of tree) {
      for (const row of rows) {
        if (row.parent_id !== parent.id || seen.has(row.id)) continue;
        if (sameBatch && (!root.batch || row.batch !== root.batch)) continue;
        seen.add(row.id);
        tree.push(row);
      }
    }
  }
  return { tree, eligible: tree.filter(row => row.until === null), held: tree.filter(row => row.until !== null) };
}

export function units(n: number, pl: boolean, task = false) {
  const forms = task ? ["zadanie", "zadania", "zadań"] : ["element", "elementy", "elementów"];
  const category = new Intl.PluralRules(pl ? "pl" : "en").select(n);
  const noun = pl ? forms[category === "one" ? 0 : category === "few" ? 1 : 2]
    : (task ? "task" : "item") + (n === 1 ? "" : "s");
  return n + " " + noun;
}

export function purgeTitle(items: TrashRow[], pl: boolean) {
  const [first, ...children] = items;
  let scope = units(items.length, pl);
  if (first?.type === "project" || first?.type === "folder") {
    scope = first.type === "folder" ? "folder" : pl ? "projekt" : "project";
    if (children.length) scope += (pl ? " i " : " and ") + units(children.length, pl, children.every(r => r.type.split(".").pop() === "task"));
  }
  return pl ? "Trwale usunąć " + scope + "?" : "Delete " + scope + " forever?";
}

export function purgeResult(n: number, held: number, pl: boolean) {
  const deleted = pl ? "Usunięto trwale " + units(n, true) : units(n, false) + " deleted for good";
  return deleted + "." + (held ? (pl ? " W koszu pod ochroną: " : " Protected in Trash: ") + units(held, pl) + "." : "");
}
