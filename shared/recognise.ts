import type { Message } from "./message.ts";

/** The value between two parts of a sentence, for each gap. */
function gaps(said: string, parts: string[]) {
  const found: string[] = [];
  if (!said.startsWith(parts[0])) return undefined;
  let from = parts[0].length;
  for (const [i, part] of parts.slice(1).entries()) {
    const last = i === parts.length - 2;
    const at = last ? said.length - part.length : said.indexOf(part, from);
    if (at <= from || !said.startsWith(part, at)) return undefined;
    found.push(said.slice(from, at));
    from = at + part.length;
  }
  return found;
}
/**
 * Finds the pattern and the values of a sentence that was saved in English, for
 * instance why a job failed. The first pattern that fits is taken.
 */
export function recognise(
  said: string,
  patterns: readonly string[],
): Message | undefined {
  for (const text of patterns) {
    const names = [...text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]);
    const values = gaps(said, text.split(/\{\w+\}/));
    if (names.length && values)
      return {
        text,
        values: Object.fromEntries(names.map((name, i) => [name, values[i]])),
      };
  }
  return undefined;
}
