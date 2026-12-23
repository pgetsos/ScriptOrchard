// Days of writing as text such as "2026-01-31". Everything here works on those
// dates alone, so no time zone and no change of the clock can move a day.

/** Days without writing that don't end a streak. */
export type Rest = {
  /** Every week: 0 is Sunday, 6 is Saturday. */
  weekdays: number[];
  /** Single days, such as a holiday. */
  days: string[];
};
export type WritingDay = {
  day: string;
  /** Empty for projects that are gone. */
  book: string;
  /** Words added less words removed. */
  words: number;
};
export type Sprint = {
  id: string;
  /** When it began, in milliseconds. */
  start: number;
  minutes: number;
  words: number;
};
/** Everything the statistics of one person are made of. */
export type Writing = {
  days: WritingDay[];
  sprints: Sprint[];
  rest: Rest;
  /** Titles of the projects this person can open. */
  projects: { id: string; title: string }[];
};
export const noRest: Rest = { weekdays: [], days: [] };
export const sprintMinutes = { least: 10, most: 60 };

const DAY = 86400000;
const time = (day: string) => Date.parse(day + "T00:00:00Z");
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const isDay = (day: unknown): day is string =>
  typeof day === "string" &&
  /^[12]\d{3}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(time(day)) &&
  date(time(day)) === day;

/** The date where the writer is. */
export const dayHere = (now = new Date()) =>
  date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
export const addDays = (day: string, n: number) => date(time(day) + n * DAY);
export const weekday = (day: string) => new Date(time(day)).getUTCDay();
/** The first day of the week or month that a day belongs to. */
export const weekOf = (day: string, first = 1) =>
  addDays(day, -((weekday(day) - first + 7) % 7));
export const monthOf = (day: string) => day.slice(0, 8) + "01";
export function addMonths(day: string, n: number) {
  const [year, month] = day.split("-").map(Number);
  return date(Date.UTC(year, month - 1 + n, 1));
}

/** Words per day, week or month, whatever `key` makes of a day. */
export function sums(
  days: readonly WritingDay[],
  key: (day: WritingDay) => string,
) {
  const found = new Map<string, number>();
  for (const x of days) found.set(key(x), (found.get(key(x)) ?? 0) + x.words);
  return found;
}

/**
 * Writing days in a row, now and at best. Days of rest are passed over: they
 * neither end a streak nor add to it, unless something was written. Today only
 * counts once it has words, and is no gap before.
 */
export function streaks(written: Iterable<string>, rest: Rest, today: string) {
  const days = [...new Set(written)].filter((day) => day <= today).sort();
  const weekdays = new Set(rest.weekdays),
    single = new Set(rest.days);
  const resting = (day: string) =>
    weekdays.has(weekday(day)) || single.has(day);
  /** Whether all days between two are for rest. */
  const joined = (from: string, to: string) => {
    for (let day = addDays(from, 1); day < to; day = addDays(day, 1))
      if (!resting(day)) return false;
    return true;
  };
  let current = 0,
    best = 0,
    last = "";
  for (const day of days) {
    current = last && joined(last, day) ? current + 1 : 1;
    best = Math.max(best, current);
    last = day;
  }
  if (last && last < today && !joined(last, today)) current = 0;
  return { current, best };
}
