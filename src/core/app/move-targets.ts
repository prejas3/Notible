import { matchesAllWords } from "./search-results.ts";

type MoveObject = { id: string; type: string; title: string; parent_id?: string | null };
export type MoveTarget = { id: string; type: string; title: string; path: string };
export type MoveGroup = { kind: "project" | "folder" | "other"; items: MoveTarget[] };

function fold(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ł", "l");
}

export function matchesMoveTitle(title: string, query: string) {
  return matchesAllWords([fold(title)], fold(query));
}

export function moveGroups(objects: readonly MoveObject[], source: MoveObject, containers: ReadonlySet<string>, untitled: string, root: string, locale: string): MoveGroup[] {
  const byId = new Map(objects.map((object) => [object.id, object]));
  const titleCounts = new Map<string, number>();
  const groups: MoveGroup[] = [
    { kind: "project", items: [] },
    { kind: "folder", items: [] },
    { kind: "other", items: [] },
  ];
  for (const candidate of objects) {
    if (!containers.has(candidate.type) || candidate.id === source.id || candidate.id === source.parent_id) continue;
    const ancestors: string[] = [];
    const seen = new Set([candidate.id]);
    let parent = candidate.parent_id;
    while (parent && parent !== source.id && !seen.has(parent)) {
      seen.add(parent);
      const object = byId.get(parent);
      if (!object) break;
      ancestors.push(object.title || untitled);
      parent = object.parent_id;
    }
    if (parent === source.id || (parent && seen.has(parent) && byId.has(parent))) continue;
    const group = groups[candidate.type === "project" ? 0 : candidate.type === "folder" ? 1 : 2];
    const title = candidate.title || untitled;
    titleCounts.set(fold(title), (titleCounts.get(fold(title)) ?? 0) + 1);
    group.items.push({ id: candidate.id, type: candidate.type, title, path: ancestors.reverse().join(" / ") });
  }
  const compare = new Intl.Collator(locale, { sensitivity: "base" }).compare;
  for (const group of groups) {
    for (const item of group.items) {
      if (!item.path && (titleCounts.get(fold(item.title)) ?? 0) > 1) item.path = root;
    }
    group.items.sort((left, right) => compare(left.title, right.title) || compare(left.path, right.path));
  }
  return groups.filter(({ items }) => items.length > 0);
}
