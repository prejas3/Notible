import type { DataApi, PluginObject } from "../../packages/plugin-api/src/index.ts";

export const CONTAINER_TYPES = new Set(["project", "folder", "space", "whiteboard"]);

/** CCS/1 RULE: Workspace and project dashboards traverse the same six levels. */
export async function descendantsOf(objects: DataApi["objects"], id: string): Promise<PluginObject[]> {
  const collected: PluginObject[] = [];
  let frontier = [id];
  const seen = new Set(frontier);
  for (let depth = 0; depth < 6 && frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const parentId of frontier) {
      const children = await objects.query({ parentId, limit: 500 });
      for (const child of children) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        collected.push(child);
        if (CONTAINER_TYPES.has(child.type)) next.push(child.id);
      }
    }
    frontier = next;
  }
  return collected;
}
