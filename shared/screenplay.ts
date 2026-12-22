import { id, type Line, type Entry, type Project } from "./model.ts";
import { characterTest } from "./categories.ts";
import { line, choice } from "./game.ts";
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
export function parseScript(raw: string) {
  // Zero-based source rows belong to the editor only, never the materialized lines.
  const spans: { start: number; end: number }[] = [];
  let first = -1,
    last = -1;
  const beats: Beat[] = [],
    issues: string[] = [],
    warnings: string[] = [];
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
      prefix = "Line " + (i + 1) + " · ";
    if (!row) continue;
    if (first < 0) first = i;
    last = i;
    const heading = /^(?:INT\.|EXT\.|SCENE\s+[—–-])\s*(.+)$/i.exec(row);
    const entrance =
      /^(.+?) enters(?: from .+)?$/i.test(row) && !row.includes(":");
    const m = /^([^:]{1,100}):\s*(.*)$/.exec(row);
    const label = m?.[1].trim() || "",
      cmd = label.toUpperCase(),
      value = m?.[2].trim() || "";
    if (m && !value) {
      issues.push(prefix + "Add wording after " + label + ".");
      continue;
    }
    const kind = heading
      ? "Location"
      : entrance
        ? "Entrance"
        : commands.get(cmd);
    if (kind) {
      const v = heading?.[1] || (entrance ? row : value);
      const pause =
        kind === "Pause" ? Number(v.replace(/\s*(s|seconds?)$/i, "")) : 0;
      if (
        kind === "Pause" &&
        (!Number.isFinite(pause) || pause <= 0 || time + pause > 599)
      ) {
        issues.push(prefix + "Use a positive wait within 599 seconds.");
        continue;
      }
      cues.push({
        kind,
        at: time,
        value: cmd.startsWith("FADE ")
          ? cmd + " " + v
          : kind === "Pause"
            ? String(pause)
            : v,
      });
      time += pause;
      continue;
    }
    if (!m || cmd === "NARRATE" || cmd === "NARRATOR") {
      if (!m && row.includes(":"))
        warnings.push(prefix + "Read as narration. Check the speaker.");
      emit(m ? value : row);
      continue;
    }
    const person = /^([^\[\]]+?)(?:\s*\[([^\[\]]+)\])?$/.exec(label);
    if (!person || !person[1].trim() || cmd === "KEY") {
      issues.push(
        prefix +
          "Use Speaker [emotion] followed by dialogue, or prefix with NARRATE.",
      );
      continue;
    }
    if (label === cmd && !person[2])
      warnings.push(prefix + "Check that " + label + " is a speaker.");
    emit(value, person[1].trim(), person[2]?.trim() || "");
  }
  if (cues.length) emit("");
  if (!beats.length && !issues.length)
    issues.push("Add a line to the screenplay.");
  return { beats, spans, issues, warnings };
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
