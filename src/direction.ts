// The direction of text. Interface and text can differ: someone may write
// Arabic in the English interface.

export type Direction = "ltr" | "rtl";

const letter = /[\p{L}\u200e\u200f]/u;
// Hebrew, Arabic, Syriac, Thaana, N'Ko and their relatives, with the mark that
// stands for one of their letters.
const rtlLetter =
  /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** The direction of the first letter, or "" for text without letters. */
export function textDirection(text: string): Direction | "" {
  const first = letter.exec(text)?.[0];
  return first ? (rtlLetter.test(first) ? "rtl" : "ltr") : "";
}

const rtlScripts = /-(Arab|Hebr|Syrc|Thaa|Nkoo|Adlm|Rohg)\b/i,
  otherScripts = /-(Latn|Cyrl|Deva|Grek)\b/i;
/** The direction of a language, by its BCP 47 tag. */
export function languageDirection(tag = ""): Direction {
  if (rtlScripts.test(tag)) return "rtl";
  if (otherScripts.test(tag)) return "ltr";
  return /^(ar|he|iw|fa|ur|yi|ji|ps|sd|ug|dv|ckb|arc|syr|nqo)\b/i.test(tag)
    ? "rtl"
    : "ltr";
}
/** Attributes for an element that shows text of the project. */
export const textLanguage = ({ language }: { language?: string }) => ({
  lang: language || undefined,
  dir: languageDirection(language),
});
/** Attributes for fields and labels with text of the project. */
export const ownText = ({ language }: { language?: string }) => ({
  lang: language || undefined,
  // Names and notes can be in another script than the manuscript.
  dir: "auto" as const,
});
export type OwnText = ReturnType<typeof ownText>;
