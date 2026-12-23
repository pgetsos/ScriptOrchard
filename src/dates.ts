/** "2026-11-02" as the reader writes it: "2 Nov 2026". */
export function day(iso: string, language?: string) {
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
