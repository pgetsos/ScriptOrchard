import type { Game, Line } from "./model.ts";
import type { Book } from "./storyboard.ts";
export function baseline(row: { speaker?: string; text?: string }) {
  return JSON.stringify([row.speaker || "", row.text || ""]);
}
export type Incoming = {
  id: string;
  before: string;
  speaker: string;
  text: string;
  status: "External edit" | "Conflict" | "Unversioned" | "Repeated line";
  shot: number;
};
export function changes(book: Book, g: Game) {
  const byId = new Map(g.lines.map((l) => [l.id, l]));
  const keys = new Map<string, Line | null>();
  for (const l of g.lines)
    if (l.entry?.trim())
      keys.set(l.entry.trim(), keys.has(l.entry.trim()) ? null : l);
  const candidates: Incoming[] = [];
  const variants = new Map<string, Set<string>>();
  for (const [i, shot] of book.shots.entries()) {
    const l = shot.orchardLine
      ? byId.get(shot.orchardLine)
      : keys.get(shot.key || "");
    if (!l || !shot.text?.trim()) continue;
    const before = baseline(l),
      after = baseline(shot);
    let seen = variants.get(l.id);
    if (!seen) variants.set(l.id, (seen = new Set()));
    if (seen.has(after)) continue;
    seen.add(after);
    if (after === before || shot.orchardBase === after) continue;
    candidates.push({
      id: l.id,
      before,
      speaker: shot.speaker || "",
      text: shot.text,
      shot: i + 1,
      status: !shot.orchardBase
        ? "Unversioned"
        : shot.orchardBase === before
          ? "External edit"
          : "Conflict",
    });
  }
  for (const c of candidates)
    if (variants.get(c.id)!.size > 1) c.status = "Repeated line";
  return candidates;
}
export function acceptIncoming(g: Game, edits: Incoming[]) {
  const lines = new Map(g.lines.map((l) => [l.id, l]));
  if (
    new Set(edits.map((c) => c.id)).size !== edits.length ||
    edits.some((c) => {
      const l = lines.get(c.id);
      return !l || baseline(l) !== c.before;
    })
  )
    return false;
  for (const c of edits) {
    const l = lines.get(c.id)!;
    if (l.speaker !== c.speaker) delete l.character;
    l.speaker = c.speaker;
    l.text = c.text;
  }
  return true;
}
