/** Words a writer added. Kept short, so one paste cannot flood a project. */
export const dictionaryLimit = 5000;
const longest = 60;

/** Compare words without case or the kind of apostrophe. */
export const wordKey = (word: string) =>
  word.normalize("NFC").replace(/’/g, "'").toLowerCase();

/** The separate words in what someone typed or pasted. */
export function readWords(value: unknown): string[] {
  const parts = Array.isArray(value) ? value.map(String) : [String(value)];
  return parts
    .flatMap((x) => x.split(/[\s,;]+/))
    .map((x) =>
      x
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
        .replace(/['’]s$/i, "")
        .slice(0, longest),
    )
    .filter((x) => /\p{L}/u.test(x));
}

/** The list with some words added and others removed, in alphabetical order. */
export function changeWords(
  list: string[],
  { add = [], remove = [] }: { add?: unknown; remove?: unknown },
) {
  const words = new Map(list.map((w) => [wordKey(w), w]));
  for (const w of readWords(remove)) words.delete(wordKey(w));
  for (const w of readWords(add))
    if (words.size < dictionaryLimit || words.has(wordKey(w)))
      words.set(wordKey(w), w);
  return [...words.values()].sort((a, b) =>
    a.localeCompare(b, "en", { sensitivity: "base" }),
  );
}

/** Each part of these names and words that a check should accept. */
export function knownWords(names: string[]) {
  return new Set(
    names.flatMap((n) =>
      (wordKey(n).match(/[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*/gu) ?? []).flatMap(
        (w) => [w, w.replace(/'s$/, "")],
      ),
    ),
  );
}
