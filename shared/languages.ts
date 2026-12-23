/** Longest text checked in one request. */
export const proofLimit = 200_000;
/** Languages proofreading can check, in the order Settings lists them. */
// i18n: name
export const languages = [
  { code: "en", name: "English" },
  { code: "el", name: "Greek" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "es", name: "Spanish" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese (Brazil)" },
  { code: "pt-pt", name: "Portuguese (Portugal)" },
  { code: "nl", name: "Dutch" },
] as const;
export type Language = (typeof languages)[number]["code"];

export const languageName = (code: string) =>
  languages.find((l) => l.code === code)?.name ?? code;
/** The known languages in a list, in the usual order. */
export const readLanguages = (value: unknown): Language[] =>
  Array.isArray(value)
    ? languages.map((l) => l.code).filter((code) => value.includes(code))
    : [];
/** What proofreading checks a manuscript language with, if it can. */
export function proofLanguage(tag = ""): Language | undefined {
  const code = tag.toLowerCase();
  return (
    languages.find((l) => l.code === code) ??
    languages.find((l) => l.code === code.split("-")[0])
  )?.code;
}

const set = (words: string) => new Set(words.split(" "));
// Short words found in nearly every paragraph of a language.
const everyday: [Exclude<Language, "el">, Set<string>][] = [
  [
    "en",
    set(
      "the a an i and of to was he she his her that with for had you not it in is were they said from but at as on this have be my what all",
    ),
  ],
  [
    "fr",
    set(
      "le la les des et un une est dans que qui pas pour elle il je ne se sur au avec ce sa son mais était vous nous du de tu dit plus",
    ),
  ],
  [
    "de",
    set(
      "der die das und ist nicht ein eine ich sie er es mit den dem war zu auf von sich im in hatte aber wie als auch noch nur wir du",
    ),
  ],
  [
    "es",
    set(
      "el los las de que y en un una no se es por con para su lo la como pero había era más del al yo muy sin le dijo ella él",
    ),
  ],
  [
    "it",
    set(
      "il la di che e un una non si è per con le i gli del della mi ma era lo come sono più aveva da nel al disse lei lui io",
    ),
  ],
  [
    "pt",
    set(
      "o a os as de que e do da em um uma não se para com por mais era ele ela mas no na seu sua estava ao disse eu foi muito",
    ),
  ],
  [
    "nl",
    set(
      "de het een en van ik je dat niet is op te zijn hij ze in was met voor maar had aan er haar zei wat nog ook we naar",
    ),
  ],
];
const isGreek = /^\p{Script=Greek}/u,
  isLatin = /^\p{Script=Latin}/u;

/**
 * What a paragraph is written in. Greek has its own letters, so it is counted
 * apart from the likeliest language of the Latin ones, if that is clear.
 * Other scripts have no dictionary and are left out.
 */
export function languageOf(paragraph: string): {
  code?: Exclude<Language, "el">;
  words: number;
  greek: number;
} {
  const list = paragraph.toLowerCase().match(/\p{L}+/gu) ?? [];
  const others = list.filter((w) => isLatin.test(w));
  // One word used often, such as "a", proves nothing.
  const different = [...new Set(others)];
  let best: Exclude<Language, "el"> | undefined,
    most = 0,
    next = 0;
  for (const [code, common] of everyday) {
    const hits = different.filter((w) => common.has(w)).length;
    if (hits > most) {
      next = most;
      most = hits;
      best = code;
    } else if (hits > next) next = hits;
  }
  return {
    code: most > 1 && most > next ? best : undefined,
    words: others.length,
    greek: list.filter((w) => isGreek.test(w)).length,
  };
}
/**
 * The languages a text is written in, the main one first. `before` are those
 * of the text around it, for a paragraph too short to tell.
 */
export function languagesOf(text: string, before: Language[] = []): Language[] {
  const counts = new Map<Language, number>();
  let all = 0;
  const add = (code: Language | undefined, words: number) => {
    if (!code || !words) return;
    all += words;
    counts.set(code, (counts.get(code) ?? 0) + words);
  };
  for (const paragraph of text.split("\n")) {
    const { code, words, greek } = languageOf(paragraph);
    add(code, words);
    add("el", greek);
  }
  const found = [...counts]
    .filter(([, n]) => n >= Math.min(60, all * 0.15))
    .sort((a, b) => b[1] - a[1])
    .map(([code]) => code);
  // Both spellings of Portuguese are fine until the writer picks one.
  if (found.includes("pt")) found.push("pt-pt");
  const list = [...new Set([...before, ...found])];
  return list.length ? list : ["en"];
}
