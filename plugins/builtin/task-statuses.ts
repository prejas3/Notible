import type { PluginType } from "../../packages/plugin-api/src/index.ts";

/**
 * Which task statuses a project shows (repair plan D2, 01.10). The Task type
 * keeps all schema statuses; a project created from 0.93.3 on
 * is marked `statusSet: "simple"` and shows four of them. "All statuses" in
 * the view's ⋯ menu switches a project back to the full set. Projects made
 * before have no mark and keep showing the full set.
 */
export const SIMPLE_TASK_STATUSES = ["todo", "in-progress", "blocked", "done"];

/** Props every new project starts with. */
export const NEW_PROJECT_PROPS = { statusSet: "simple" } as const;

// CCS/1 RULE: Keep in sync with is_closed_status in src-tauri/src/db.rs.
const CLOSED_STATUSES = new Set([
  "done", "completed", "complete", "closed", "resolved", "cancelled", "canceled", "archived", "released", "merged",
]);

export function isClosedStatus(status: unknown): boolean {
  return typeof status === "string" && CLOSED_STATUSES.has(status.trim().toLowerCase());
}

export function statusColor(status: string): string | undefined {
  const key = status.trim().toLowerCase().replaceAll(/[ _]+/g, "-");
  if (isClosedStatus(key)) return "var(--notible-color-green)";
  if (/^(?:review|in-review)$/u.test(key)) return "var(--notible-color-violet)";
  if (/^(?:in-progress|doing)$/u.test(key)) return "var(--notible-color-blue)";
  if (/^(?:blocked|waiting)$/u.test(key)) return "var(--notible-danger)";
  if (/^(?:todo|to-do)$/u.test(key)) return "var(--notible-muted)";
  return undefined;
}

export function orderStatuses(statuses: string[]): string[] {
  const columns = [...statuses];
  const closed = columns.findIndex(isClosedStatus);
  if (closed < 0) return columns;
  const reviews = columns.filter((status, index) => index > closed && /^(?:in[ _-])?review$/iu.test(status));
  if (!reviews.length) return columns;
  return [...columns.slice(0, closed), ...reviews, ...columns.slice(closed).filter((status) => !reviews.includes(status))];
}

export function schemaField(types: PluginType[], typeName: string, field: string): { options?: unknown } | undefined {
  const type = types.find((candidate) => candidate.name === typeName);
  if (!type) return undefined;
  try {
    return JSON.parse(type.schema)?.fields?.[field] ?? undefined;
  } catch {
    return undefined;
  }
}

export function selectOptions(types: PluginType[], typeName: string, field: string): string[] {
  const options = schemaField(types, typeName, field)?.options;
  return Array.isArray(options) ? options.filter((value): value is string => typeof value === "string") : [];
}

export function defaultStatus(types: PluginType[], typeName: string, containerProps?: Record<string, unknown>): string | undefined {
  return shownStatuses(selectOptions(types, typeName, "status"), containerProps, typeName)
    .find((status) => status.trim() && !isClosedStatus(status));
}

export function statusForType(types: PluginType[], typeName: string, value: string): string | undefined {
  const field = schemaField(types, typeName, "status");
  if (!field) return undefined;
  const trimmed = value.trim();
  if (!trimmed || !Array.isArray(field.options)) return trimmed;
  return selectOptions(types, typeName, "status").find((option) => option.toLowerCase() === trimmed.toLowerCase());
}

export function isSimpleStatusSet(containerProps: Record<string, unknown> | undefined): boolean {
  return containerProps?.statusSet === "simple";
}

/** The statuses to offer for `typeName` inside a container with these props. */
export function shownStatuses(all: string[], containerProps: Record<string, unknown> | undefined, typeName: string): string[] {
  if (typeName !== "task" || !isSimpleStatusSet(containerProps)) return all;
  const simple = SIMPLE_TASK_STATUSES.filter((status) => all.includes(status));
  return simple.length > 0 ? simple : all;
}

export function boardStatusesForTypes(types: PluginType[], itemTypes: string[], containerProps: Record<string, unknown>, primary: string[]): string[] {
  return orderStatuses([...new Set([
    ...primary,
    ...[...new Set(itemTypes)].flatMap((type) => shownStatuses(selectOptions(types, type, "status"), containerProps, type)),
  ])]);
}

/** A status list for a picker: the shown ones, plus the record's own value if it is outside them. */
export function statusChoices(shown: string[], current: string): string[] {
  return current && !shown.some((status) => status.toLowerCase() === current.toLowerCase()) ? [...shown, current] : shown;
}

export function statusLabel(value: string, t: (key: string) => string): string {
  if (!value) return "";
  switch (value.toLowerCase()) {
    case "open": return t("Open (status)").replace(/ \(status\)$/, "");
    case "todo": return t("To do");
    case "in-progress": return t("In progress");
    case "blocked": return t("Blocked");
    case "review": return t("In review");
    default: {
      const words = value.replaceAll(/[-_]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
      return t(words.charAt(0).toUpperCase() + words.slice(1));
    }
  }
}

export function emptyStatusColumns(statuses: string[], recordStatuses: string[]): string[] {
  const occupied = new Set(recordStatuses.map((status) => status.trim().toLowerCase()));
  return statuses.filter((status) => !occupied.has(status.toLowerCase()));
}

export function visibleKanbanColumns<T>(columns: string[], grouped: Map<string, T[]>, includeEmpty: boolean): string[] {
  return includeEmpty ? columns : columns.filter((column) => grouped.get(column)?.length);
}
