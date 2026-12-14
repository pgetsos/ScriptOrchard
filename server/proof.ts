import nspell from "nspell";
import dictionary from "dictionary-en";
let spell: ReturnType<typeof nspell> | undefined;
export function proof(text: string, names: string[]) {
  spell ??= nspell({
    aff: Buffer.from(dictionary.aff),
    dic: Buffer.from(dictionary.dic),
  });
  const skip = new Set(
    names.slice(0, 3000).flatMap((n) => String(n).toLowerCase().split(/\s+/)),
  );
  const items: { word: string; hint: string; at: number }[] = [];
  const source = text.slice(0, 60000);
  for (const [re, hint] of [
    [/\b([a-z]+)\s+\1\b/gi, "Repeated word"],
    [/\s+[,.;!?]/g, "Remove the space before punctuation"],
    [/[.!?]\s+[a-z]/g, "Start a sentence with a capital"],
    [
      /\b(?:they|we|you) is\b|\b(?:she|he|it) are\b/gi,
      "Check subject and verb agreement",
    ],
    [/\b(?:a [aei]|an [bcdfgjklmnpqrstvwxyz])/gi, "Check the article"],
  ] as const) {
    for (const m of source.matchAll(re)) {
      items.push({ word: m[0], hint, at: m.index });
      if (items.length >= 24) return items;
    }
  }
  for (const m of source.matchAll(/\b[A-Za-z][A-Za-z']{2,30}\b/g)) {
    const word = m[0];
    if (
      skip.has(word.toLowerCase()) ||
      spell.correct(word) ||
      spell.correct(word.toLowerCase())
    )
      continue;
    items.push({
      word,
      at: m.index,
      hint:
        word.length < 18
          ? spell.suggest(word).slice(0, 3).join(", ") || "Check spelling"
          : "Check spelling",
    });
    skip.add(word.toLowerCase());
    if (items.length >= 16) break;
  }
  return items;
}
