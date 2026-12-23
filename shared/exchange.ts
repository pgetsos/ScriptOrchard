import type { Game, Line } from "./model.ts";
import type { Book } from "./storyboard.ts";
/** How a shot and its line differ. The interface translates these. */
// i18n
const state = {
  external: "External edit",
  conflict: "Conflict",
  unversioned: "Unversioned",
  repeated: "Repeated line",
  ambiguous: "Ambiguous key",
  removed: "Removed or missing source",
  added: "New line",
  unmatched: "Unmatched",
  visual: "Visual beat",
  same: "In sync",
  wordless: "Missing storyboard wording",
  project: "Project edit",
} as const;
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
function validRevision(value?: string) {
  if (!value) return false;
  try {
    const pair = JSON.parse(value);
    return (
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair.every((v) => typeof v === "string")
    );
  } catch {
    return false;
  }
}

// Scope a decision to exactly the wording and target that were reviewed.
export function decisionKey(c: Incoming) {
  return JSON.stringify([c.shot, c.id, c.before, c.speaker, c.text, c.status]);
}

// A speaker change can detach a Codex character. Review these individually.
export function safeChanges(list: Incoming[]) {
  return list.filter(
    (c) => c.status === state.external && JSON.parse(c.before)[0] === c.speaker,
  );
}
export function changes(book: Book, g: Game) {
  const byId = new Map(g.lines.map((l) => [l.id, l]));
  const keys = new Map<string, Line | null>();
  for (const l of g.lines)
    if (l.entry?.trim())
      keys.set(l.entry.trim(), keys.has(l.entry.trim()) ? null : l);
  const candidates: Incoming[] = [];
  const variants = new Map<string, Set<string>>();
  const proposed = new Set<string>();
  for (const [i, shot] of book.shots.entries()) {
    const l = shot.orchardLine
      ? byId.get(shot.orchardLine)
      : keys.get(shot.key || "");
    if (!l || !shot.text?.trim()) continue;
    const before = baseline(l),
      after = baseline(shot);
    let seen = variants.get(l.id);
    if (!seen) variants.set(l.id, (seen = new Set()));
    // Two shots can share wording but disagree about the version it replaced.
    // Review that wording once, without trusting the first shot for a batch.
    seen.add(JSON.stringify([after, shot.orchardBase]));
    if (after === before || shot.orchardBase === after) continue;
    const proposal = JSON.stringify([l.id, after]);
    if (proposed.has(proposal)) continue;
    proposed.add(proposal);
    candidates.push({
      id: l.id,
      before,
      speaker: shot.speaker || "",
      text: shot.text,
      shot: i + 1,
      status: !validRevision(shot.orchardBase)
        ? state.unversioned
        : shot.orchardBase === before
          ? state.external
          : state.conflict,
    });
  }
  for (const c of candidates)
    if (variants.get(c.id)!.size > 1) c.status = state.repeated;
  return candidates;
}

// A missing runtime key alone could mean a new shot, a rename or a different project.
export function reviewShots(
  book: Book,
  game: Game,
  incoming = changes(book, game),
) {
  const lines = new Map(game.lines.map((l) => [l.id, l]));
  const keys = new Map<string, Line | null>();
  for (const l of game.lines) {
    const key = l.entry?.trim();
    if (key) keys.set(key, keys.has(key) ? null : l);
  }
  const edits = new Map(incoming.map((c) => [c.shot, c.status]));
  return book.shots.map((shot, i) => {
    const l = shot.orchardLine
      ? lines.get(shot.orchardLine)
      : keys.get(shot.key || "");
    if (l === null) return state.ambiguous;
    if (!l) {
      if (shot.orchardLine) return state.removed;
      if (shot.key?.trim() && shot.key.trim() === shot.key && shot.text?.trim())
        return state.added;
      return shot.key || shot.text?.trim() ? state.unmatched : state.visual;
    }
    if (edits.has(i + 1)) return edits.get(i + 1)!;
    if (baseline(shot) === baseline(l)) return state.same;
    if (!shot.text?.trim() && l.text.trim()) return state.wordless;
    return shot.orchardBase === baseline(shot) ? state.project : state.repeated;
  });
}

export function canAccept(game: Game, book: Book, edits: Incoming[]) {
  const live = new Set(changes(book, game).map(decisionKey));
  return (
    edits.length > 0 &&
    new Set(edits.map((c) => c.id)).size === edits.length &&
    edits.every((c) => live.has(decisionKey(c)))
  );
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
