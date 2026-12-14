/**
 * How far ahead the Workspace's "Next up" list reaches (NO-215).
 *
 * Stored per workspace as `props._nextUpDays`, next to `_modules`, so it syncs
 * and is saved by the same Save in "Modules and view settings". Shared by the
 * dashboard (reads it) and the dialog (writes it), so both agree on what a
 * missing or broken value means.
 */
export const NEXT_UP_DAYS_KEY = "_nextUpDays";
export const NEXT_UP_DEFAULT_DAYS = 7;
export const NEXT_UP_CHOICES = [3, 7, 14, 30] as const;
export const NEXT_UP_MIN_DAYS = 1;
export const NEXT_UP_MAX_DAYS = 365;

function isValidDays(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= NEXT_UP_MIN_DAYS && value <= NEXT_UP_MAX_DAYS;
}

/** CCS/1 RULE:NEXT-UP-HORIZON Missing, non-integer or out-of-range means the default (7). */
export function nextUpDaysOf(props: Record<string, unknown> | null | undefined): number {
  const value = props?.[NEXT_UP_DAYS_KEY];
  return isValidDays(value) ? value : NEXT_UP_DEFAULT_DAYS;
}

/** What the user typed into "Custom…": a whole number 1–365, or null. */
export function parseCustomDays(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return isValidDays(value) ? value : null;
}

/** Writes the horizon into a container's props (a copy). */
export function withNextUpDays(props: Record<string, unknown>, days: number): Record<string, unknown> {
  if (!isValidDays(days)) throw new RangeError(`Next up horizon must be a whole number ${NEXT_UP_MIN_DAYS}-${NEXT_UP_MAX_DAYS}`);
  return { ...props, [NEXT_UP_DAYS_KEY]: days };
}
