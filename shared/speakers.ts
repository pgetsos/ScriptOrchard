import type { Choice, Game, Line } from "./model.ts";

/** What can be translated: lines, choices and the names of speakers. */
export type Item = Pick<
  Line | Choice,
  "id" | "text" | "translations" | "approvals" | "translatedFrom"
>;
const prefix = "speaker:";
/** Longer names can't be an id. Nobody has a name like that. */
const longest = 280;
export const speakerId = (name: string) => prefix + name;
const speakable = (name: string) => !!name.trim() && name.length <= longest;
/** The names in the order they first speak, each with its translations. */
export function speakerNames(g: Game): Item[] {
  const known = new Map((g.speakers ?? []).map((s) => [s.text, s]));
  return [...new Set(g.lines.map((l) => l.speaker).filter(speakable))].map(
    (text) =>
      known.get(text) ?? { id: speakerId(text), text, translations: {} },
  );
}
/** The stored entry for a name. The first translation creates it. */
export function speakerItem(g: Game, name: string): Item {
  let item = g.speakers?.find((s) => s.text === name);
  if (!item) {
    item = { id: speakerId(name), text: name, translations: {} };
    (g.speakers ??= []).push(item);
  }
  return item;
}
