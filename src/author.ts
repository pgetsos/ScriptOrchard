import type { Choice, Game, Line } from "../server/model.ts";
import { turns } from "../server/conversations.ts";
import { isAuto } from "../server/game.ts";

// Keep stable turn numbers when one path is folded. A shared descendant stays
// visible while any unfolded route still reaches it.
export function authorOutline(game: Game, root: string, folded: Set<string>) {
  const rows = turns(game, root);
  const numbers = new Map(rows.map((l, i) => [l.id, i + 1]));
  const incoming = new Map<string, Line[]>();
  for (const l of rows) {
    for (const c of l.choices) {
      if (!c.target) continue;
      const parents = incoming.get(c.target) ?? [];
      if (parents.at(-1) !== l) parents.push(l);
      incoming.set(c.target, parents);
    }
  }
  const visible = new Set([root]);
  for (const key of visible) {
    const n = numbers.get(key);
    if (n) {
      for (const c of rows[n - 1].choices) {
        if (c.target && !folded.has(c.id)) visible.add(c.target);
      }
    }
  }
  return { rows, numbers, incoming, visible };
}

// Only condense the plain single transition made by reply(). Never change
// authored data or hide labels that carry extra information.
export function isHandoff(l: Line, c: Choice) {
  return (
    isAuto(c, l) &&
    (c.text === "" || c.text === "Continue") &&
    !!c.target &&
    !c.conditions.length &&
    !c.effects.length &&
    !c.quest &&
    !c.consequence &&
    !Object.keys(c.translations).length &&
    !Object.keys(c.approvals || {}).length &&
    !Object.keys(c.translatedFrom || {}).length
  );
}

export function recentVoices(rows: Line[], current: number) {
  const seen = new Set([rows[current].speaker.trim().toLowerCase()]);
  const voices: Line[] = [];
  for (let i = current - 1; i >= 0 && voices.length < 3; i--) {
    const key = rows[i].speaker.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    voices.push(rows[i]);
  }
  return voices;
}

export function speakerTint(line: Line) {
  const name = line.character || line.speaker.trim().toLowerCase();
  if (!name) return "var(--dim)";
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return "var(--series-" + ((hash % 4) + 1) + ")";
}

export function readingTime(l: Line) {
  const length = Array.from(l.text.trim()).length;
  const spoken = length ? Math.max(1, Math.ceil(length / 16)) : 0;
  return Math.ceil(
    (l.sequence ?? []).reduce((end, cue) => {
      const pause = cue.kind === "Pause" ? Number(cue.value) : 0;
      return Math.max(
        end,
        cue.at + (Number.isFinite(pause) && pause > 0 ? pause : 0),
      );
    }, spoken),
  );
}

export function nextCue(l: Line, kind: string, value: string) {
  const at = (l.sequence ?? []).reduce((end, cue) => {
    const wait = cue.kind === "Pause" ? Number(cue.value) : 0;
    return Math.max(
      end,
      cue.at + (Number.isFinite(wait) && wait > 0 ? wait : 0),
    );
  }, 0);
  const pause = kind === "Pause" ? Number(value) : 0;
  if (
    !value.trim() ||
    at > 599 ||
    !Number.isFinite(pause) ||
    (kind === "Pause" && pause <= 0) ||
    at + pause > 599
  )
    return;
  return { kind, at, value: kind === "Pause" ? String(pause) : value.trim() };
}
