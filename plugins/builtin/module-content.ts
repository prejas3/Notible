import type { PluginContext, PluginObject } from "../../packages/plugin-api/src/index.ts";
import { dateRangeOf } from "./ganttCascade.ts";
import { descendantsOf } from "./workspace-objects.ts";

/**
 * NO-228: "does this module hold anything for this container?" for the builtin object tabs.
 * Core asks only for containers with no saved module list (`_modules` absent: made before
 * 1.1, by MCP or by a script), to keep empty modules out of their view picker. Every answer
 * is read-only and cheap; a failure reads as "has content", so a module is never hidden by
 * an error.
 */

export function propsOfObject(object: PluginObject | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(object?.props || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}

/** A value someone set: not missing, not "", not an empty list or object. */
export function isFilled(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

const WORK_TYPES = ["task", "issue"];
const PLANNING_TYPES = ["milestone", "cycle", "release"];

/** Pure rules, one per module, over the container's props and its records. Checked in container-modules-check. */
export const contentRules = {
  timeline: (records: PluginObject[]) => records.some((record) => (WORK_TYPES.includes(record.type) || PLANNING_TYPES.includes(record.type)) && dateRangeOf(record) !== null),
  planning: (records: PluginObject[]) => records.some((record) => PLANNING_TYPES.includes(record.type)),
  finance: (props: Record<string, unknown>, records: PluginObject[]) =>
    ["plannedBudget", "approvedBudget", "openingCash", "_resourceSchedule"].some((key) => isFilled(props[key]))
    || records.some((record) => record.type === "financial_entry" || record.type === "time_entry"),
  calendar: (props: Record<string, unknown>, records: PluginObject[]) => {
    const config = props._projectCalendars as { connections?: unknown } | undefined;
    return records.some((record) => record.type === "calendar_event") || (Array.isArray(config?.connections) && config.connections.length > 0);
  },
  workTable: (props: Record<string, unknown>, records: PluginObject[]) => isFilled(props._views) || records.some((record) => WORK_TYPES.includes(record.type)),
  board: (boards: PluginObject[]) => boards.some((board) => {
    if (propsOfObject(board)._containerBoard !== true) return false;
    try {
      const doc = JSON.parse(board.content || "{}") as { nodes?: unknown[]; edges?: unknown[] };
      return (doc.nodes?.length ?? 0) > 0 || (doc.edges?.length ?? 0) > 0;
    } catch { return true; }
  }),
};

type Check = (context: PluginContext, objectId: string) => Promise<boolean>;
const safe = (check: Check): Check => async (context, objectId) => {
  try { return await check(context, objectId); } catch { return true; }
};
const records = (context: PluginContext, objectId: string) => descendantsOf(context.data.objects, objectId);
const props = async (context: PluginContext, objectId: string) => propsOfObject(await context.data.objects.get(objectId));

export const timelineHasContent = safe(async (context, id) => contentRules.timeline(await records(context, id)));
export const planningHasContent = safe(async (context, id) => contentRules.planning(await records(context, id)));
export const financeHasContent = safe(async (context, id) => {
  const [own, children] = await Promise.all([props(context, id), records(context, id)]);
  return contentRules.finance(own, children);
});
export const calendarHasContent = safe(async (context, id) => {
  const [own, children] = await Promise.all([props(context, id), records(context, id)]);
  return contentRules.calendar(own, children);
});
export const workTableHasContent = safe(async (context, id) => {
  const [own, children] = await Promise.all([props(context, id), records(context, id)]);
  return contentRules.workTable(own, children);
});
export const boardHasContent = safe(async (context, id) => contentRules.board(await context.data.objects.query({ parentId: id, type: "whiteboard", limit: 100 })));
