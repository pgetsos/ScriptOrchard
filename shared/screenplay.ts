import { id, type Line, type Entry, type Project } from "./model.ts";
import { english, message, type Message } from "./message.ts";
import { characterTest } from "./categories.ts";
import { line, choice } from "./game.ts";
import { lineOf, placeName } from "./script.ts";
/** What a cue is. Saved in English. */
// i18n
export const directions = [
  "Location",
  "Entrance",
  "Action",
  "Camera",
  "Animation",
  "Music",
  "Sound effect",
  "Pause",
  "Transition",
  "Dialogue",
  "Event",
] as const;
const commands = new Map<string, string>([
  ...directions.map((k) => [k.toUpperCase(), k] as const),
  ["SCENE", "Location"],
  ["ENTER", "Entrance"],
  ["WAIT", "Pause"],
  ["SFX", "Sound effect"],
  ["FADE OUT", "Transition"],
  ["FADE IN", "Transition"],
]);
export type Cue = { at: number; kind: string; value: string };
export type Beat = {
  speaker: string;
  text: string;
  emotion: string;
  cues: Cue[];
};
const labelled = /^([^:]{1,100}):\s*(.*)$/;
/** The part before a colon, unless it is a time, an address or a quotation. */
export function labelOf(row: string) {
  const m = labelled.exec(row);
  if (!m || (/\d$/.test(m[1]) && /^\d/.test(row.slice(m[1].length + 1))))
    return;
  if (m[2].startsWith("//") || /["“”„«»]/.test(m[1])) return;
  return { label: m[1].trim(), value: m[2].trim() };
}
export const named = /^([^[\]]+?)(?:\s*\[([^[\]]+)\])?$/;
// "He knew one thing: ..." is a sentence and names nobody.
export const sentence =
  /^(?:I|you|he|she|it|we|they|there|this|that|these|those|what|who|here|then|when|and|but|so|if)\s+['’\p{Ll}]/iu;
export type Names = ReadonlySet<string>;
const nobody: Names = new Set();
/** What a line of a draft needs, or what to look at again. */
export type Remark = { row: number; about: Message; wrong: boolean };
/** Reads a draft. Names in `speakers` count as speakers whatever they look like. */
export function parseScript(raw: string, speakers = nobody) {
  // Zero-based source rows belong to the editor only, never the materialized lines.
  const spans: { start: number; end: number }[] = [];
  let first = -1,
    last = -1;
  const beats: Beat[] = [],
    remarks: Remark[] = [];
  let cues: Cue[] = [],
    time = 0;
  function emit(text: string, speaker = "", emotion = "") {
    beats.push({ speaker, text, emotion, cues });
    spans.push({ start: first, end: last });
    first = -1;
    cues = [];
    time = 0;
  }
  for (const [i, source] of raw.split(/\r?\n/).entries()) {
    const row = source.trim(),
      line = String(i + 1);
    const remark = (about: Message, wrong = true) =>
      remarks.push({ row: i, about, wrong });
    if (!row) continue;
    if (first < 0) first = i;
    last = i;
    const { kind: type, words } = lineOf(row);
    const heading =
      /^SCENE\s+[—–-]\s*(.+)$/i.exec(row)?.[1] ??
      (type === "heading" ? placeName(words) : "");
    const entrance =
      /^(.+?) enters(?: from .+)?$/i.test(row) && !row.includes(":");
    const m = labelOf(row);
    const label = m?.label ?? "",
      cmd = label.toUpperCase(),
      value = m?.value ?? "";
    const known = commands.has(cmd) || speakers.has(label);
    const prose = !!m && !known && sentence.test(label);
    const cut = type === "transition" && !(known && value);
    if (m && !value && !cut && !prose && !heading) {
      remark(
        message("Line {line} · Add wording after {label}.", { line, label }),
      );
      continue;
    }
    const kind = heading
      ? "Location"
      : entrance
        ? "Entrance"
        : cut
          ? "Transition"
          : commands.get(cmd);
    if (kind) {
      const v =
        heading || (cut ? words.replace(/[.:]$/, "") : entrance ? row : value);
      const pause =
        kind === "Pause" ? Number(v.replace(/\s*(s|seconds?)$/i, "")) : 0;
      if (
        kind === "Pause" &&
        (!Number.isFinite(pause) || pause <= 0 || time + pause > 599)
      ) {
        remark(
          message("Line {line} · Use a positive wait within 599 seconds.", {
            line,
          }),
        );
        continue;
      }
      cues.push({
        kind,
        at: time,
        value:
          cmd.startsWith("FADE ") && !cut
            ? cmd + " " + v
            : kind === "Pause"
              ? String(pause)
              : v,
      });
      time += pause;
      continue;
    }
    if (!m || prose || cmd === "NARRATE" || cmd === "NARRATOR") {
      if ((!m || prose) && row.includes(":"))
        remark(
          message("Line {line} · Read as narration. Check the speaker.", {
            line,
          }),
          false,
        );
      emit(m && !prose ? value : row);
      continue;
    }
    const person = named.exec(label);
    if (!person || !person[1].trim() || cmd === "KEY") {
      remark(
        message(
          "Line {line} · Use Speaker [emotion] followed by dialogue, or prefix with NARRATE.",
          { line },
        ),
      );
      continue;
    }
    if (label === cmd && !person[2])
      remark(
        message("Line {line} · Check that {label} is a speaker.", {
          line,
          label,
        }),
        false,
      );
    emit(value, person[1].trim(), person[2]?.trim() || "");
  }
  if (cues.length) emit("");
  const said = (wrong: boolean) =>
    remarks.filter((x) => x.wrong === wrong).map((x) => english(x.about));
  if (!beats.length && !said(true).length)
    remarks.push({
      row: 0,
      about: message("Add a line to the screenplay."),
      wrong: true,
    });
  return {
    beats,
    spans,
    remarks,
    issues: said(true),
    warnings: said(false),
  };
}

/**
 * A line of a draft in which someone speaks, or nothing if the draft would
 * not be read that way.
 */
export function speakerLine(name: string, emotion = "", speech = "") {
  const who = name.trim(),
    feeling = emotion.trim();
  const start = who + (feeling ? " [" + feeling + "]" : "") + ": ";
  if (!who || /[\r\n]/.test(start)) return;
  const { beats, issues } = parseScript(start + "x");
  return !issues.length &&
    beats[0].speaker === who &&
    beats[0].emotion === feeling
    ? start + speech
    : undefined;
}
export function materialize(
  beats: Beat[],
  scene: string,
  entries: Entry[],
  categories?: Project["categories"],
) {
  const isCharacter = characterTest({ categories });
  const rows = beats.map((b) => {
    const l = line(scene);
    const matches = entries.filter(
      (e) => isCharacter(e) && e.title === b.speaker && b.speaker,
    );
    Object.assign(l, {
      speaker: b.speaker,
      text: b.text,
      emotion: b.emotion,
      character: matches.length === 1 ? matches[0].id : undefined,
      sequence: b.cues.map((c) => ({ ...c, id: id() })),
    });
    return l;
  });
  for (let i = 1; i < rows.length; i++)
    rows[i - 1].choices.push({
      ...choice(),
      auto: true,
      target: rows[i].id,
    });
  return rows;
}
export function direction(l: Line) {
  return {
    emotion: l.emotion || "",
    cues: (l.sequence || []).map(({ kind, at, value }) => ({
      kind,
      at,
      value,
    })),
  };
}
