export type Cue =
  "character" | "dialogue" | "aside" | "heading" | "action" | "transition";
export function cue(text: string, previous: Cue = "action"): Cue {
  const value = text.trim();
  if (!value) return "action";
  if (/^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)[. ]/i.test(value))
    return "heading";
  if (/(?: TO:|^FADE (?:IN:|OUT\.))$/i.test(value)) return "transition";
  if (/^\(.+\)$/.test(value)) return "aside";
  if (previous === "character" || previous === "aside") return "dialogue";
  if (
    value.length < 46 &&
    /\p{Lu}/u.test(value) &&
    !/[.!?:]$/.test(value) &&
    value.toUpperCase() === value
  )
    return "character";
  return "action";
}
export function pageEstimate(texts: string[]) {
  let lines = 0;
  for (const text of texts) {
    let previous: Cue = "action";
    for (const line of text.split(/\r?\n/)) {
      previous = cue(line, previous);
      lines +=
        Math.max(
          1,
          Math.ceil(line.length / (previous === "dialogue" ? 35 : 60)),
        ) + (previous === "heading" ? 1 : 0);
    }
  }
  return Math.max(1, Math.ceil(lines / 55));
}
