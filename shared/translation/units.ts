import type { Game, Line } from "../model.ts";
import { cleanText } from "../doc.ts";
import { isAuto } from "../game.ts";
import { openings, shapeOf } from "../shape.ts";
import { speakerNames, type Item } from "../speakers.ts";
import { english, message, type Say } from "../message.ts";

export type Unit = {
  id: string;
  kind: "Line" | "Choice" | "Speaker";
  item: Item;
  /** The line itself, or the line a choice belongs to. */
  line?: Line;
  speaker: string;
  /** The start name of the conversation, or how it begins. */
  conversation: string;
  scene: string;
};

const short = (text: string) =>
  text.length > 60 ? text.slice(0, 60).trimEnd() + "…" : text;
export function units(g: Game, scene: (id: string) => string = () => "") {
  const starts = openings(shapeOf(g));
  const lines = new Map(g.lines.map((l) => [l.id, l]));
  const list: Unit[] = speakerNames(g).map((item) => ({
    id: item.id,
    kind: "Speaker",
    item,
    speaker: item.text,
    conversation: "",
    scene: "",
  }));
  for (const line of g.lines) {
    const first = lines.get(starts.get(line.id) ?? "") ?? line;
    const where = {
      line,
      conversation: first.entry?.trim() || short(first.text.trim()) || first.id,
      scene: line.scene && scene(line.scene),
    };
    list.push({
      ...where,
      id: line.id,
      kind: "Line",
      item: line,
      speaker: line.speaker,
    });
    for (const c of line.choices)
      if (!isAuto(c, line))
        list.push({
          ...where,
          id: c.id,
          kind: "Choice",
          item: c,
          speaker: "Player",
        });
  }
  return list;
}
/** How people recognise a line on the screen: who says what. */
export const unitLabel = ({ kind, speaker, item }: Unit, say: Say = english) =>
  (kind === "Speaker"
    ? say(message("Speaker name"))
    : kind === "Choice"
      ? say(message("Player"))
      : speaker || say(message("Narration"))) +
  " · " +
  (item.text.trim() ? short(item.text.trim()) : item.id);

/** What a translator should know, one fact for each line. */
export function notesOf(unit: Unit) {
  const { kind, line } = unit;
  if (kind === "Speaker") return ["Name of a speaker"];
  const answer = kind === "Choice" && line!.text.trim();
  return [
    "Speaker: " + (unit.speaker || "Narration"),
    unit.conversation && "Conversation: " + unit.conversation,
    unit.scene && "Scene: " + unit.scene,
    answer && "Answer to: " + short(answer),
    kind === "Line" && line!.emotion && "Emotion: " + line!.emotion,
    kind === "Line" && line!.direction && "Direction: " + line!.direction,
  ].flatMap((x) => (x ? [x.replace(/\s+/g, " ").trim()] : []));
}

/** The text as every file format can hold it. */
export const plain = (text: string) => cleanText(text.replace(/\r\n?/g, "\n"));
/** Programs trim cells and wrap lines anew. That changes nothing. */
export const sameText = (a: string, b: string) =>
  a === b || plain(a).trim() === plain(b).trim();

export type Status = "missing" | "review" | "final";
export function statusOf(item: Item, language: string): Status {
  const text = item.translations[language];
  if (!text?.trim()) return "missing";
  const mark = item.approvals?.[language];
  return mark?.text === text && mark.source === item.text ? "final" : "review";
}
/** The wording a translation was made from, if that has changed since. */
export function olderSource(item: Item, language: string) {
  const from = item.translatedFrom?.[language];
  return from !== undefined &&
    item.translations[language]?.trim() &&
    !sameText(from, item.text)
    ? from
    : undefined;
}
/** The languages somebody has translated into, in alphabetical order. */
export const languagesOf = (g: Game) =>
  [
    ...new Set(
      [
        ...g.lines.flatMap((l) => [l, ...l.choices]),
        ...(g.speakers ?? []),
      ].flatMap((x) => Object.keys(x.translations)),
    ),
  ].sort();
