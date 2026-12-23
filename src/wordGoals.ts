// Writing goal arithmetic shared by the editor footer, Board and Review.
// Days are the writer's own calendar dates. A save tells the server which day
// its words belong to.

import { number } from "./i18n.ts";

export type Activity = { day: string; words: number };

/** The date where the writer is, such as 2026-01-31. */
export const localDay = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n, i) => String(n).padStart(i ? 2 : 4, "0"))
    .join("-");

/** Net words written today: the logged total plus unsaved or unlogged edits. */
export function todayWords(
  activity: readonly Activity[],
  day: string,
  pending = 0,
) {
  return (activity.find((a) => a.day === day)?.words || 0) + pending;
}

/** Share of a target reached, between 0 and 1. */
export function share(value: number, target: number) {
  if (!(target > 0)) return 0;
  return Math.min(1, Math.max(0, value / target));
}

/** Whole days from today until the deadline, counting both days. */
export function daysLeft(today: string, deadline: string) {
  const a = Date.parse(today + "T00:00:00Z"),
    b = Date.parse(deadline + "T00:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * Words per day needed to reach the target by the deadline. Words already
 * written today count toward today's share.
 */
export function pace(options: {
  total: number;
  target?: number;
  deadline?: string;
  today: string;
  writtenToday?: number;
}) {
  const { total, target, deadline, today } = options;
  if (!target || target <= 0) return null;
  const remaining = Math.max(0, target - total);
  if (!remaining) return { remaining, days: 0, perDay: 0, overdue: false };
  if (!deadline) return { remaining, days: NaN, perDay: NaN, overdue: false };
  const days = daysLeft(today, deadline);
  if (!Number.isFinite(days))
    return { remaining, days: NaN, perDay: NaN, overdue: false };
  if (days < 1) return { remaining, days, perDay: remaining, overdue: true };
  // Today's writing so far is part of today's quota.
  const start = remaining + Math.max(0, options.writtenToday || 0);
  return {
    remaining,
    days,
    perDay: Math.ceil(start / days),
    overdue: false,
  };
}

/** Net words since the session started; negative after cutting. */
export const sessionWords = (total: number, start: number) => total - start;

/** "+1,200", "−40" or "0" for net word changes. */
export const signed = (n: number) =>
  (n > 0 ? "+" : n < 0 ? "\u2212" : "") + number(Math.abs(n));
