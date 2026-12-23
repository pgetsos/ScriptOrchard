import type { Line } from "./model.ts";
import { toCsv } from "./csv.ts";
import type { Item } from "./speakers.ts";

/** Of a recording. Saved in English. */
// i18n
export const statuses = [
  "Unrecorded",
  "Scheduled",
  "Recorded",
  "Retake",
  "Approved",
];
// i18n: missing, approved, review
const reviews = {
  source: "Source",
  missing: "Missing",
  approved: "Approved",
  review: "Review",
} as const;
export function review(item: Item, code: string) {
  if (!code) return reviews.source;
  const text = item.translations[code],
    mark = item.approvals?.[code];
  if (!text?.trim()) return reviews.missing;
  return mark && mark.text === text && mark.source === item.text
    ? reviews.approved
    : reviews.review;
}
export function approve(item: Item, code: string) {
  const text = item.translations[code];
  if (!code || !text?.trim() || !item.text.trim())
    throw Error("Both versions need text.");
  (item.approvals ??= {})[code] = { text, source: item.text };
  (item.translatedFrom ??= {})[code] = item.text;
}
export function take(l: Line, code: string) {
  const rec = l.takes?.[code];
  const script = code ? l.translations[code] || "" : l.text;
  const audio = code ? rec?.audio : l.audio;
  const status =
    (code ? rec?.status : l.recording) || (audio ? "Recorded" : "Unrecorded");
  const stale =
    !!(audio || status === "Recorded" || status === "Approved") &&
    (rec?.script !== script || rec?.speaker !== l.speaker);
  return {
    audio,
    script,
    status,
    stale,
    seconds: rec?.seconds,
    approval: review(l, code),
  };
}
export function saveTake(
  l: Line,
  code: string,
  change: { audio?: string; status?: string; seconds?: number },
) {
  const rec = ((l.takes ??= {})[code] ??= {});
  if ("seconds" in change) rec.seconds = change.seconds;
  if ("audio" in change) {
    if (code) rec.audio = change.audio;
    else l.audio = change.audio;
    rec.seconds = change.seconds;
  }
  if (change.status) {
    if (code) rec.status = change.status;
    else l.recording = change.status;
  }
  if (
    change.audio ||
    (!take(l, code).audio &&
      (change.status === "Recorded" || change.status === "Approved"))
  ) {
    rec.script = take(l, code).script;
    rec.speaker = l.speaker;
  }
}
export function timing(l: Line) {
  const entries = Object.keys(l.takes || {}).flatMap((code) => {
    const { seconds, stale, script } = take(l, code);
    return seconds && !stale && script.trim()
      ? [[code.replaceAll("-", "_") || "source", seconds]]
      : [];
  });
  return entries.length ? { orchardTiming: Object.fromEntries(entries) } : {};
}
export function sheet(lines: Line[], code: string) {
  return toCsv([
    [
      "Line ID",
      "Start",
      "Speaker",
      "Language",
      "Source",
      "Script",
      "Emotion",
      "Direction",
      "Seconds",
      "Translation",
      "Recording",
      "Attached",
    ],
    ...lines.map((l) => {
      const t = take(l, code);
      return [
        l.id,
        l.entry || "",
        l.speaker,
        code || "Source",
        l.text,
        t.script,
        l.emotion || "",
        l.direction || "",
        String(t.seconds ?? ""),
        t.approval,
        t.stale ? "Script changed" : t.status,
        t.audio ? "Yes" : "No",
      ];
    }),
  ]);
}
