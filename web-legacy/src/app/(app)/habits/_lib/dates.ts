/**
 * Calendar maths on 'YYYY-MM-DD' strings. Everything goes through UTC so the
 * result is identical on the server and in the browser (no hydration drift)
 * and never shifts by a day around midnight or a DST change.
 */

function toUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1))
}

/** `dateStr` moved by `days` (negative goes back). */
export function shiftDate(dateStr: string, days: number): string {
  const dt = toUtc(dateStr)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayIndex(dateStr: string): number {
  return toUtc(dateStr).getUTCDay()
}

/** The Monday of the week `dateStr` falls in. */
export function mondayOf(dateStr: string): string {
  return shiftDate(dateStr, -((weekdayIndex(dateStr) + 6) % 7))
}

/** First day of the month `dateStr` falls in. */
export function firstOfMonth(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86400000)
}

/** Locale-stable formatting of a calendar date. */
export function formatDay(dateStr: string, options: Intl.DateTimeFormatOptions): string {
  return toUtc(dateStr).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
}

export const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const
