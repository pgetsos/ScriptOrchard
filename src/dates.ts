// Dates, numbers, lists and names of languages, as people write them in the
// language of the interface.
import { locale } from "./i18n.ts";

type Time = Date | string | number;

/** "2026-11-02" as the reader writes it: "2 Nov 2026". */
export function day(iso: string, language = locale) {
  const parts = /^(\d{4})-(\d\d)-(\d\d)(?:$|T)/.exec(iso);
  if (!parts) return iso;
  // A stored day has no time zone: midnight UTC would be the day before.
  const at = new Date(+parts[1], +parts[2] - 1, +parts[3]);
  return at.getMonth() === +parts[2] - 1 && at.getDate() === +parts[3]
    ? at.toLocaleDateString(language, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : iso;
}
/** A day that is stored without a time, in the parts one asks for. */
export const dayAs = (iso: string, how: Intl.DateTimeFormatOptions) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString(locale, {
    timeZone: "UTC",
    ...how,
  });
/** "2 Nov 2026" */
export const date = (at: Time) =>
  new Date(at).toLocaleDateString(locale, { dateStyle: "medium" });
/** "2 November 2026" */
export const longDate = (at: Time) =>
  new Date(at).toLocaleDateString(locale, { dateStyle: "long" });
/** "2 Nov 2026, 14:30" */
export const moment = (at: Time) =>
  new Date(at).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
/** "21 January", with the year when it is another one */
export function longDay(at: Time) {
  const when = new Date(at);
  return when.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    ...(when.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}
/** "Monday, 2 November 2026 at 14:30" */
export const fully = (at: Time) =>
  new Date(at).toLocaleString(locale, {
    dateStyle: "full",
    timeStyle: "short",
  });
/** With seconds, for logs and copies: "02/11/2026, 14:30:05" */
export const exactly = (at: Time) => new Date(at).toLocaleString(locale);
/** "14:30", or "14:30:05" */
export const clock = (at: Date, seconds = false) =>
  at.toLocaleTimeString(locale, { timeStyle: seconds ? "medium" : "short" });
/** The next days by their name: "14:30", "Friday, 14:30" or "2 Nov, 14:30" */
export function soon(at: Date) {
  const now = new Date(),
    time = clock(at);
  if (at.toDateString() === now.toDateString()) return time;
  const near = at.getTime() - now.getTime() < 6 * 86400000;
  return (
    at.toLocaleDateString(
      locale,
      near ? { weekday: "long" } : { day: "numeric", month: "short" },
    ) +
    ", " +
    time
  );
}
/** "2 hours ago", "yesterday" */
export const ago = (n: number, unit: Intl.RelativeTimeFormatUnit) =>
  new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-n, unit);

/** With a fixed number of digits: "1.5" or "1,5" */
export const decimal = (n: number, digits = 1) =>
  n.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** The day a week starts with here, where the browser knows. Else Monday. */
export function firstWeekday(): number {
  try {
    const here = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return ((here.getWeekInfo?.() ?? here.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}
/** "1.2K" for 1234, where there is little room */
export const compact = (n: number) =>
  n.toLocaleString(locale, { notation: "compact", maximumFractionDigits: 1 });

const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
/** "3.4 MB". Limits count 1024 as well. */
export function bytes(size: number) {
  const step = size
    ? Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024)))
    : 0;
  const value = size / 1024 ** step;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: units[step],
    unitDisplay: step ? "short" : "long",
    maximumFractionDigits: step && value < 100 ? 1 : 0,
  }).format(value);
}

/** "Mara, Jonas and Elia" */
export const list = (names: string[]) =>
  new Intl.ListFormat(locale).format(names);
/** For sort(): the order of the alphabet people know. */
export const compare = (a: string, b: string) => a.localeCompare(b, locale);

/**
 * "Greek" for "el", or the code itself when it has no name. A dialect is
 * "American English" instead of "English (United States)".
 */
export function languageName(
  code: string,
  language = locale,
  languageDisplay: "standard" | "dialect" = "standard",
) {
  try {
    return (
      new Intl.DisplayNames([language], {
        type: "language",
        // "English (United States)" sorts below English.
        languageDisplay,
      }).of(code) ?? code
    );
  } catch {
    return code;
  }
}
