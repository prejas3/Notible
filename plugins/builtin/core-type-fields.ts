interface SchemaFieldLike { type?: string; options?: string[]; refType?: string }

/**
 * NO-293: the fields each Core type really has: its seed in src-tauri/src/db.rs,
 * its migrations and the builtin plugins that extend it (work-models adds
 * milestoneId/cycleId/releaseId/deps). Taken from a fresh install's list_types;
 * the scenario scripts/cdp/scenarios/properties-per-type.cjs fails when a fresh
 * install has a field this list lacks, so the two can't drift apart unseen.
 *
 * WHY: a type's schema can hold fields that don't belong to it. Migration 007
 * merged every object's legacy `_customFields` into its type, so one old note
 * with ad-hoc fields (POST TOKEN, URI...) gave every note those fields; any
 * plugin, MCP client or synced device can also upsert a Core type's schema.
 * The schema is never rewritten here (other devices and plugins read it): the
 * panel only decides what to show.
 *
 * Types not listed here (plugin types, user types) keep their whole schema.
 */
export const CORE_TYPE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  activity_entry: ["activityType", "dueDate"],
  bookmark: ["url"],
  cycle: ["capacity", "startDate", "status", "targetDate"],
  dashboard: [],
  financial_entry: ["amount", "attachment", "category", "currency", "date", "kind", "milestoneId", "recurrence", "status", "vendor"],
  folder: [],
  issue: ["actualEffort", "assignee", "cycleId", "deps", "due", "estimate", "milestoneId", "priority", "recurrence", "releaseId", "reminder", "reportedDate", "reporter", "severity", "startDate", "status", "tags", "team"],
  milestone: ["owner", "status", "targetDate"],
  note: ["tags"],
  person: ["accountId", "avatar", "email"],
  project: ["approvedBudget", "baseCurrency", "budgetAlertThreshold", "due", "financeVisibility", "health", "lead", "openingCash", "owner", "plannedBudget", "priority", "startDate", "status", "tags", "targetDate", "team", "updateCadence"],
  release: ["status", "targetDate", "version"],
  space: [],
  task: ["actualEffort", "assignee", "cycleId", "deps", "due", "estimate", "milestoneId", "priority", "recurrence", "releaseId", "reminder", "reportedDate", "reporter", "startDate", "status", "tags", "team"],
  time_entry: ["billable", "billableRate", "costRate", "currency", "date", "description", "hours", "person"],
  todo: ["done"],
  vendor: ["category", "email", "taxId", "url"],
  whiteboard: [],
};

/** A value the user actually filled in: not missing, not blank, not an empty
 * list, not an unticked box. */
export function hasFilledValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

/** True when `name` is one of the type's own fields (always, for a type this
 * file doesn't know). */
export function belongsToType(typeName: string | undefined, name: string, pluginFields: readonly string[] = []): boolean {
  const own = typeName ? CORE_TYPE_FIELDS[typeName] : undefined;
  return !own || own.includes(name) || pluginFields.includes(name);
}

/**
 * The schema's fields split for the Properties panel: `own` are the type's
 * fields (shown as before), `other` are fields that don't belong to the type
 * but hold a value on this item (shown under "Other fields", so nothing stored
 * is lost from view). Fields that don't belong and are empty are left out.
 */
export function splitSchemaFields<F extends SchemaFieldLike>(
  typeName: string | undefined,
  fields: [string, F][],
  values: Record<string, unknown>,
  pluginFields: readonly string[] = [],
): { own: [string, F][]; other: [string, F][] } {
  const own: [string, F][] = [];
  const other: [string, F][] = [];
  // The item's own ad-hoc fields (`_customFields`) are shown by their own
  // section: a stray schema field of the same key would show the value twice.
  const custom = new Set(Array.isArray(values._customFields)
    ? values._customFields.map((entry) => (entry && typeof entry === "object" ? (entry as { key?: unknown }).key : undefined)).filter((key): key is string => typeof key === "string")
    : []);
  for (const entry of fields) {
    if (belongsToType(typeName, entry[0], pluginFields)) own.push(entry);
    else if (!custom.has(entry[0]) && hasFilledValue(values[entry[0]])) other.push(entry);
  }
  return { own, other };
}
