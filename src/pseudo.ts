// Invented languages for tests. A text in brackets went through t(), so one
// without them is still to be converted. The letters added at the end show
// what doesn't fit, as other languages need more room than English. This file
// is not part of a release: see src/languages.ts and tests/greek.spec.ts.

const accents: Record<string, string> = {
  a: "á",
  e: "é",
  i: "í",
  o: "ó",
  u: "ú",
  A: "Á",
  E: "É",
  I: "Í",
  O: "Ó",
  U: "Ú",
};
/** "Save {name}" becomes "⟦Sávé {name} ····⟧". */
export function stretch(text: string) {
  const plain = text.replace(/\{\w+\}|<[^>]*>/g, "");
  return (
    "⟦" +
    text.replace(
      /\{\w+\}|<[^>]*>|[aeiou]/gi,
      (x) => accents[x as keyof typeof accents] ?? x,
    ) +
    " " +
    "·".repeat(Math.ceil(plain.length * 0.4)) +
    "⟧"
  );
}
/** Takes the texts of a complete language, as each text of the code is there. */
export const pseudo = (complete: Record<string, string>) =>
  Object.fromEntries(
    Object.keys(complete).map((key) => [
      key,
      stretch(key.replace(/(\|\w+|##[^#]*)$/, "")),
    ]),
  );
