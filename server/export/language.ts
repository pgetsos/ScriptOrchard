import type { Project } from "../../shared/model.ts";
import type { Numbered } from "../../shared/scenes.ts";
import { languageOf } from "../../shared/languages.ts";
import { sceneText } from "../../shared/text.ts";

// What the language of a manuscript decides: the words an export adds itself,
// the direction of the text and which shapes Chinese characters get.

const rightToLeft = /^(?:ar|arc|ckb|dv|fa|he|iw|ps|sd|ug|ur|yi)(?:-|$)/i;
export const isRtl = (language: string) =>
  rightToLeft.test(language) && !/-latn(?:-|$)/i.test(language);

const count = (text: string, letters: RegExp) =>
  text.match(letters)?.length ?? 0;
/** The language of a text, or "und" when its letters don't tell. */
export function guessLanguage(text: string) {
  const all = count(text, /\p{L}/gu);
  if (!all) return "en";
  const most = (letters: RegExp) => count(text, letters) > all / 2;
  if (most(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu))
    return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? "ja" : "zh";
  if (most(/\p{Script=Hangul}/gu)) return "ko";
  if (most(/\p{Script=Arabic}/gu)) return /[پچژگ]/.test(text) ? "fa" : "ar";
  if (most(/\p{Script=Hebrew}/gu)) return "he";
  if (most(/\p{Script=Thai}/gu)) return "th";
  if (most(/\p{Script=Greek}/gu)) return "el";
  if (most(/\p{Script=Cyrillic}/gu))
    return /[іїєґ]/i.test(text) ? "uk" : /[ыэ]/i.test(text) ? "ru" : "und";
  return languageOf(text).code ?? "und";
}
/** The project's own setting, or what its first pages are written in. */
export function bookLanguage(p: Pick<Project, "language" | "acts" | "title">) {
  if (p.language) return p.language;
  let sample = "";
  for (const act of p.acts)
    for (const chapter of act.chapters)
      for (const scene of chapter.scenes) {
        if (sample.length > 4000) break;
        sample +=
          sceneText({ ...scene, body: scene.body.slice(0, 8000) }) + "\n";
      }
  return guessLanguage(/\p{L}/u.test(sample) ? sample.slice(0, 8000) : p.title);
}

type Words = Numbered & {
  contents: string;
  /** Between a title and its author, where the language has a short word. */
  by?: string;
  words: (n: number) => string;
};
const names: Record<
  string,
  [contents: string, act: string, chapter: string, words: string]
> = {
  en: ["Contents", "Act #", "Chapter #", "about # words"],
  de: ["Inhalt", "Akt #", "Kapitel #", "etwa # Wörter"],
  el: ["Περιεχόμενα", "Πράξη #", "Κεφάλαιο #", "περίπου # λέξεις"],
  es: ["Índice", "Acto #", "Capítulo #", "unas # palabras"],
  fr: ["Table des matières", "Acte #", "Chapitre #", "environ # mots"],
  it: ["Indice", "Atto #", "Capitolo #", "circa # parole"],
  nl: ["Inhoud", "Akte #", "Hoofdstuk #", "ongeveer # woorden"],
  pt: ["Índice", "Ato #", "Capítulo #", "cerca de # palavras"],
  pl: ["Spis treści", "Akt #", "Rozdział #", "około # słów"],
  ru: ["Содержание", "Акт #", "Глава #", "около # слов"],
  uk: ["Зміст", "Акт #", "Розділ #", "близько # слів"],
  ar: ["المحتويات", "الجزء #", "الفصل #", "# كلمة تقريبًا"],
  he: ["תוכן העניינים", "חלק #", "פרק #", "כ־# מילים"],
  zh: ["目录", "第#幕", "第#章", "约#字"],
  ja: ["目次", "第#幕", "第#章", "約#語"],
  ko: ["차례", "제#막", "제#장", "약 #단어"],
};
/** Words an export adds to a manuscript, in its language where known. */
export function wordsIn(language: string): Words {
  const base = language.toLowerCase().split("-")[0];
  const [contents, act, chapter, words] = names[base] ?? names.en;
  const known = names[base] ? language : "en";
  const fill = (text: string) => (n: number | string) =>
    text.replace("#", String(n));
  return {
    contents,
    act: fill(act),
    chapter: fill(chapter),
    ...(known === "en" || base === "en" ? { by: "by" } : {}),
    // Digits stay European, as page numbers do.
    words: (n) =>
      fill(words)(
        new Intl.NumberFormat(known, { numberingSystem: "latn" }).format(n),
      ),
  };
}

/** Upper case as the language writes it: Greek drops its accents. */
export function capitals(text: string, language: string) {
  try {
    return text.toLocaleUpperCase(language);
  } catch {
    return text.toUpperCase();
  }
}
const rtlLetter = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
/** Whether a paragraph reads from right to left, by its first letter. */
export function readsRtl(text: string, otherwise = false) {
  const first = /\p{L}/u.exec(text.slice(0, 2000))?.[0];
  return first ? rtlLetter.test(first) : otherwise;
}
