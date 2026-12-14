import { isClosedStatus } from "./task-statuses.ts";
import { nextUpDaysOf } from "./next-up-horizon.ts";

const workTypes = ["task", "issue", "milestone", "cycle", "release"];
export type Bucket = "overdue" | "today" | "soon" | "later" | "missing";

export function localDay(now: Date): string {
  return [String(now.getFullYear()).padStart(4, "0"), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

/** Validate the source calendar date before JS can roll February 30 into March. */
export function parseDay(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value)) return "";
  const day = value.slice(0, 10);
  const civil = new Date(day);
  if (!Number.isFinite(+civil) || civil.toISOString().slice(0, 10) !== day) return "";
  if (value === day) return day;
  const instant = new Date(value);
  return Number.isFinite(+instant) ? localDay(instant) : "";
}

export function dayDistance(day: string, today: string): number {
  // ISO date-only strings parse at UTC midnight, even across a local DST boundary.
  return (Date.parse(day) - Date.parse(today)) / 86400000;
}

export function inWeek(day: string, now: Date): boolean {
  const offset = dayDistance(day, localDay(now)) + (now.getDay() + 6) % 7;
  return offset >= 0 && offset < 7;
}

type Props = Record<string, unknown>;
/** Extensions opt individual records in through props. Timed events and ledger rows stay separate. */
export function isWork(type: string, props: Props) {
  return workTypes.includes(type) || (props._workDeadline === true && !["calendar_event", "financial_entry", "time_entry"].includes(type));
}

export function workDeadline(type: string, props: Props, now: Date, horizon = 7) {
  const eligible = isWork(type, props);
  const closed = isClosedStatus(props.status);
  const invalid: string[] = [];
  let date = "";
  if (eligible) for (const key of ["due", "targetDate"]) {
    const value = props[key];
    if (value == null || (typeof value === "string" && !value.trim())) continue;
    const day = parseDay(value);
    if (!day) invalid.push(key);
    else if (!date) date = day;
  }
  const days = date ? dayDistance(date, localDay(now)) : null;
  let bucket: Bucket | null = null;
  if (eligible && !closed) {
    if (days !== null) bucket = days < 0 ? "overdue" : days === 0 ? "today" : days <= horizon ? "soon" : "later";
    else if (!invalid.length) bucket = "missing";
  }
  return { eligible, closed, date, days, bucket, invalid, thisWeek: !!bucket && inWeek(date, now) };
}

export type DeadlineFilter = "overdue" | "today" | "soon" | "this_week" | "no_date";
export function matchesDeadline(deadline: ReturnType<typeof workDeadline>, filter: DeadlineFilter): boolean {
  return filter === "this_week" ? deadline.thisWeek : deadline.bucket === (filter === "no_date" ? "missing" : filter);
}

type Container = { id: string; type: string; props: string; parent_id?: string | null };
export async function workspaceHorizon(current: Container | null | undefined, get: (id: string) => Promise<Container | null | undefined>) {
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.type === "space") {
      try { return nextUpDaysOf(JSON.parse(current.props)); } catch { break; }
    }
    current = current.parent_id ? await get(current.parent_id) : null;
  }
  return nextUpDaysOf(null);
}
