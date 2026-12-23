import { knownWords, wordKey } from "../shared/dictionary.ts";
import { english, message, type Message } from "../shared/message.ts";
import { clipped } from "./english.ts";
import {
  languageOf,
  languagesOf,
  proofLimit,
  type Language,
} from "../shared/languages.ts";
import { countWords } from "../shared/text.ts";
import { greekSlip, spellerFor, unmixed } from "./spelling.ts";

export type Finding = {
  /** Where the text starts, in characters. */
  at: number;
  /** The text this finding is about, exactly as written. */
  word: string;
  /** What is wrong, in English. */
  hint: string;
  /** What the hint is made of, when it quotes words. */
  about?: Message;
  kind: "spelling" | "name" | "grammar";
  /** The language it was checked in. */
  lang: Language;
  /** Ready replacements. Spelling suggestions are looked up on request. */
  fixes?: string[];
};
const maybeName = message("Not in the dictionary. Is it a name?");
const said = (hint: Message): Pick<Finding, "hint" | "about"> => ({
  hint: english(hint),
  ...(Object.keys(hint.values).length && { about: hint }),
});
/** The most findings returned at once. */
const most = 500;

const set = (words: string) => new Set(words.split(" "));
const twice = set(
  "had that ha no yes very bye knock tap tick tock so now there well hey hush " +
    "come go long far more many please ding dong blah chop la da na boo hear never",
);
// Many languages double words on purpose: σιγά σιγά, piano piano, nous nous.
// Outside English, only these are never doubled.
const once: Partial<Record<Language, Set<string>>> = {
  el: set(
    "ο οι το τα τη την των ένα μια να θα δεν δε και σε για από στο στη στην στα που πως ότι είναι ήταν όταν αλλά",
  ),
  fr: set("le les un une des et du au dans qui pour sur avec est mais sans"),
  de: set("und ein eine einen nicht mit für von dem im auf aber aus bei nach"),
  es: set("el los las un una de en que con por para es su pero como sin"),
  it: set("il lo gli un una di che con per non del della ma nel sono"),
  pt: set("o os um uma de do da em com para não mas no na é seu sua"),
  nl: set("een en met voor niet maar aan naar"),
};
once["pt-pt"] = once.pt;
const abbreviations = set(
  "mr mrs ms dr st vs etc jr sr prof capt lt sgt col gen rev hon dept est " +
    "fig inc ltd co ca cf ie eg al am pm approx " +
    "κα κος κας δηλ βλ σελ αρ τηλ κεφ αγ κτλ κλπ λπ κλ πχ πμ μμ χλμ εκ κοκ οκ " +
    "mme mlle mm env ex bzw usw nr vgl str evtl ggf inkl max min tel geb sog zb " +
    "sra srta dra ud uds pág sig dott ecc pag dhr mevr enz bijv bv blz",
);
const notArticle = set(
  "is are was were and or in of at on as an if it to for from",
);
const upper = (x: string) => x[0].toUpperCase() + x.slice(1);
type Rule = [
  RegExp,
  (
    m: RegExpMatchArray,
    lang: Language,
  ) => { fix: string; hint: Message; skip?: number } | null,
  /** Leave out to use the rule in every language. */
  Language?,
];
const bare = (x: string) => x.normalize("NFD").replace(/\p{M}/gu, "");
// The text can be anything, such as 200,000 letters without a space. Each rule
// reads a run of letters or spaces once: it starts only where the run starts,
// and looks at what comes before a word only after finding that word.
const rules: Rule[] = [
  [
    /(?<![\p{L}\p{M}'’-])(\p{L}+)[ \t\u00a0]+\1(?![\p{L}\p{M}'’-])/giu,
    (m, lang) => {
      const word = m[1].toLowerCase();
      return (lang === "en" ? twice.has(word) : !once[lang]?.has(word))
        ? null
        : { fix: m[1], hint: message("Repeated word") };
    },
  ],
  [
    /(?<!\p{L})(\p{L}+["”’»)]?)[ \t\u00a0]+([,;!?]|\.(?!\s*\.|[\p{L}\d]))/gu,
    (m, lang) =>
      // French puts a space before these.
      lang === "fr" && /[;!?]/.test(m[2])
        ? null
        : { fix: m[1] + m[2], hint: message("Extra space before punctuation") },
  ],
  [
    /(?<!\p{L})(\p{L}{2,})\.[ \t\u00a0]+(\p{Ll}[\p{L}'’]*)/gu,
    (m) =>
      abbreviations.has(m[1].toLowerCase())
        ? null
        : {
            fix: upper(m[2]),
            hint: message("Start the sentence with a capital"),
            skip: m[0].length - m[2].length,
          },
  ],
  [
    /\.(["”’])([ \t\u00a0]+(?:he|she|they|it|we) (?:said|says|asked|asks|whispered|replied|shouted|murmured|muttered|answered|cried|called|added|yelled))\b/gu,
    (m) => ({
      fix: "," + m[1] + m[2],
      hint: message("Use a comma before the speech tag"),
    }),
    "en",
  ],
  [
    /\b(could|should|would|must|might) of\b/giu,
    (m) => ({
      fix: m[1] + " have",
      hint: message("“{word} have” is meant here", {
        word: m[1].toLowerCase(),
      }),
    }),
    "en",
  ],
  [
    /(they|we|you)(?<=(?:^|[.!?;:—\n]\s*|["“]|\b(?:but|because|if|when|while|although),? )\1) (is|was)\b/giu,
    (m) => ({
      fix: m[1] + (m[2] === "is" ? " are" : " were"),
      hint: message("The verb does not match “{word}”", {
        word: m[1].toLowerCase(),
      }),
    }),
    "en",
  ],
  [
    /(she|he|it)(?<=(?:^|[.!?;:—\n]\s*|["“]|\b(?:but|because|if|when|while|although),? )\1) are\b/giu,
    (m) => ({
      fix: m[1] + " is",
      hint: message("The verb does not match “{word}”", {
        word: m[1].toLowerCase(),
      }),
    }),
    "en",
  ],
  [
    /\b(its) (?=(?:been|a|an|not)\b)/giu,
    (m) => ({
      fix: m[1] === "its" ? "it's" : "It's",
      hint: message("“It’s” is short for “it is” or “it has”"),
    }),
    "en",
  ],
  [
    /\b(your) (?=(?:welcome|not|an?|the)\b)/giu,
    (m) => ({
      fix: m[1] === "your" ? "you're" : "You're",
      hint: message("“You’re” is short for “you are”"),
    }),
    "en",
  ],
  [
    /(?<![\p{L}\p{M}'’.-])(a|A(?<=(?:^|[.!?\n"“])\s*A)|an|An) (\p{Ll}[\p{L}'’]+)/gu,
    (m) => {
      const next = m[2].toLowerCase();
      if (notArticle.has(next)) return null;
      const vowel =
        /^(?:[aeio]|u|hour|honest|hono[u]?r|heir)/.test(next) &&
        !/^(?:eu|ew|one|once|ouija|u[bcfkrst][aeiou]|uni(?!n|m)|ut[ei])/.test(
          next,
        );
      const an = m[1].length === 2;
      // Both are right before a sounded or silent h: an historic, an herb.
      if (vowel === an || (an && next.startsWith("h"))) return null;
      const fix = (m[1][0] === "A" ? "A" : "a") + (vowel ? "n" : "");
      return {
        fix: fix + " " + m[2],
        hint: message("Use “{article}” before “{word}”", {
          article: fix.toLowerCase(),
          word: m[2],
        }),
      };
    },
    "en",
  ],
  [
    /(?<![\p{L}\p{M}'’-])([Ττ]η|[Σσ]τη|[Δδ]ε) (?=(\p{L}+))/gu,
    (m) => {
      // “Οι δε άλλοι” means “and the others”, not “not”.
      if (
        /δε$/i.test(m[1]) &&
        /(?:^|[^\p{L}])(?:ο|η|το|οι|τα|τις|τους) $/iu.test(
          m.input!.slice(Math.max(0, m.index! - 6), m.index),
        )
      )
        return null;
      return /^(?:[αεηιουωκπτξψ]|γκ|μπ|ντ)/i.test(bare(m[2]).toLowerCase())
        ? {
            fix: m[1] + "ν",
            hint: message("Keep the final “ν” before “{word}”", { word: m[2] }),
          }
        : null;
    },
    "el",
  ],
  [
    /(Που|Πως)(?<=(?:^|[.!;\u037e…«"“—–-])\s*\1) (?=[^.!;\u037e…\n]{1,160}[;\u037e])/gmu,
    (m) => ({
      fix: m[1] === "Που" ? "Πού" : "Πώς",
      hint: message("Questions take an accent: “πού”, “πώς”"),
    }),
    "el",
  ],
];

/** Where a web or email address starts in text without spaces, or -1. */
export function addressAt(text: string) {
  const mail = text.indexOf("@", 1);
  if (mail > 0 && text.lastIndexOf(".", text.length - 2) > mail + 1) return 0;
  let at = text.search(/(?:https?:\/\/|www\.)\S/i);
  const site = /[\w-]\.(?:com|org|net|io)\b/i.exec(text);
  if (site) {
    let start = site.index;
    while (start && /[\w-]/.test(text[start - 1])) start--;
    if (at < 0 || start < at) at = start;
  }
  return at;
}

/** A Greek name without its ending, so Γιάννης also covers Γιάννη. */
const greekStem = (word: string) =>
  bare(word).replace(/(?:ους|ου|οι|ος|ων|ης|ας|ες|εις|ις|ο|ε|η|α|ι)$/, "");
const greek = /\p{Script=Greek}/u;
// Words in other scripts have no dictionary and no rules here.
const readable = /^\p{M}*[\p{Script=Latin}\p{Script=Greek}]/u,
  unreadable =
    /(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}])\p{L}/u;

/** The likeliest corrections of one word, best first. */
export const suggest = (word: string, lang: Language = "en") =>
  spellerFor(lang).suggest(word);

/** Spelling and common slips. Lines are separate paragraphs. */
export const proof = (text: string, names: string[], chosen: Language[] = []) =>
  review(text, names, chosen).findings;

/**
 * Checks a text in the chosen languages, or in the ones it is written in.
 * `before` are the languages of the scene that a paragraph belongs to.
 */
export function review(
  text: string,
  names: string[],
  chosen: Language[] = [],
  before: Language[] = [],
): {
  languages: Language[];
  findings: Finding[];
  /** Some paragraphs are in a language without a dictionary here. */
  foreign: boolean;
} {
  let languages = chosen.length
    ? chosen
    : languagesOf(text.slice(0, proofLimit), before);
  const skip = knownWords(names);
  const stems = new Set(
    [...skip].map(greekStem).filter((x) => x.length > 2 && greek.test(x)),
  );
  // Addresses are not prose. Blanks keep every position the same.
  const source = text.slice(0, proofLimit).replace(/\S+/g, (x) => {
    const at = addressAt(x);
    return at < 0 ? x : x.slice(0, at) + " ".repeat(x.length - at);
  });
  const latin = languages.filter((l) => l !== "el"),
    hasGreek = languages.includes("el");
  // Where each paragraph starts, and the language of its Latin letters.
  const paragraphs: {
    at: number;
    lang?: Language;
    words: number;
    unknown: number;
    /** Words in a script that has no dictionary here. */
    other: number;
  }[] = [];
  let start = 0,
    last = latin[0];
  for (const line of source.split("\n")) {
    const { code } = latin.length > 1 ? languageOf(line) : { code: undefined };
    if (code && latin.includes(code)) last = code;
    paragraphs.push({
      at: start,
      words: 0,
      unknown: 0,
      other: 0,
      lang: last,
    });
    start += line.length + 1;
  }
  const paragraphAt = (at: number) => {
    let low = 0,
      high = paragraphs.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (paragraphs[mid].at <= at) low = mid;
      else high = mid - 1;
    }
    return paragraphs[low];
  };
  const curly = source.includes("’");
  const items: Finding[] = [];
  const taken = (at: number, end: number) =>
    items.some((x) => x.at < end && x.at + x.word.length > at);
  for (const [find, read, only] of rules) {
    if (only && !languages.includes(only)) continue;
    for (const m of source.matchAll(find)) {
      const lang = greek.test(m[0])
        ? hasGreek && ("el" as const)
        : paragraphAt(m.index).lang;
      if (!lang || (only && lang !== only) || m[0].includes("\n")) continue;
      if (unreadable.test(m[0])) continue;
      const result = read(m, lang);
      if (!result) continue;
      const word = m[0].slice(result.skip ?? 0).trimEnd(),
        at = m.index + (result.skip ?? 0);
      if (items.length >= most || taken(at, at + word.length)) continue;
      items.push({
        at,
        word,
        ...said(result.hint),
        kind: "grammar",
        lang,
        fixes: [curly ? result.fix.replace(/'/g, "’") : result.fix],
      });
    }
  }
  const grammar = [...items];
  const known = new Map<string, boolean>();
  const isKnown = (word: string, list: Language[]) => {
    let found = known.get(word);
    if (found === undefined) {
      found = list.some((l) => spellerFor(l).known(word));
      known.set(word, found);
    }
    return found;
  };
  // A word used as a name in one place is a name at the start of a sentence too.
  const called = new Set<string>();
  for (const m of source.matchAll(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu)) {
    const at = m.index,
      paragraph = paragraphAt(at);
    if (!readable.test(m[0])) {
      // Chinese, Japanese and Thai have no spaces between words.
      const n = countWords(m[0]);
      paragraph.words += n;
      paragraph.unknown += n;
      paragraph.other += n;
      continue;
    }
    if (m[0].length > 62) continue;
    const word = m[0].replace(/['’]s$/i, ""),
      key = wordKey(word);
    if (word.length < 3 || word.length > 60 || skip.has(key)) continue;
    const isGreek = greek.test(word),
      mixed = isGreek && /[\p{Script=Latin}µ]/u.test(word);
    paragraph.words++;
    if (isGreek) {
      if (!hasGreek || stems.has(greekStem(key))) continue;
    } else {
      if (!latin.length || word.length > 31) continue;
      // Other scripts have no dictionary here.
      const plain = bare(key);
      if (
        latin.length === 1 && latin[0] === "en"
          ? /[^a-z']/.test(plain)
          : /[^\p{Script=Latin}']/u.test(plain)
      )
        continue;
    }
    const lang: Language = isGreek ? "el" : paragraph.lang!;
    const list: Language[] = isGreek ? ["el"] : latin;
    const before = source[at - 1] ?? "\n",
      after = source[at + m[0].length] ?? "\n";
    if (/[\d_@#/\\]/.test(before) || /[\d_@/\\]/.test(after)) continue;
    // Short capitals are usually initials: NPC, INT.
    if (word === word.toUpperCase() && word.length <= 5 && !mixed) continue;
    if (lang === "en") {
      if (/['’]/.test(before) && clipped.has(key)) continue;
      if (/['’]/.test(after) && /in$/i.test(word) && isKnown(word + "g", list))
        continue;
    } else {
      // A vowel is often dropped: φέρ’ το, quest’ anno, ’κείνος.
      const vowels = isGreek ? "αεηιο" : "aeio";
      if (
        /['’]/.test(after) &&
        [...vowels].some((v) => isKnown(word + v, list))
      )
        continue;
      if (
        /['’]/.test(before) &&
        [...vowels].some((v) => isKnown(v + key, list))
      )
        continue;
      // Marias Boot: a name with an s.
      if (/^(?:de|nl)$/.test(lang) && skip.has(key.replace(/s$/, ""))) continue;
      // Joined words cut short: Arbeits- und Wohnzimmer.
      if (after === "-" && isKnown(word.replace(/s$/, ""), list)) continue;
      // Portuguese verbs lose their r: levantá-lo, fazê-la.
      if (
        /^pt/.test(lang) &&
        /^-l[oa]/.test(source.slice(at + word.length, at + word.length + 3)) &&
        isKnown(bare(word) + "r", list)
      )
        continue;
    }
    if (!mixed && isKnown(word, list)) continue;
    if (after === "." && abbreviations.has(key)) continue;
    const lead = at ? source.slice(Math.max(0, at - 12), at) : "\n";
    // “Mr. Hale” and «κ. Παππάς» are not new sentences.
    const short = /(?<![\p{L}\p{M}])(\p{L}+)\.\s*$/u.exec(lead)?.[1];
    const opens =
      /(?:^|[.!?:;·¿¡\n…–—])[\s"“”'‘’«»„([*_-]*$/u.test(lead) &&
      !(
        short &&
        (short.length === 1 || abbreviations.has(short.toLowerCase()))
      );
    const name =
      !mixed &&
      // German nouns have capitals too.
      lang !== "de" &&
      /^\p{Lu}\p{Ll}/u.test(word) &&
      !opens;
    if (name) called.add(word);
    else paragraph.unknown++;
    // Fixing the grammar comes first. The next check brings the word back.
    if (
      grammar.some((x) => x.at < at + word.length && x.at + x.word.length > at)
    )
      continue;
    const plain = mixed ? unmixed(word) : "";
    if (mixed && !plain) continue;
    const slip = mixed
      ? {
          fixes: [plain],
          hint: message("Some letters are Latin, not Greek"),
        }
      : isGreek
        ? greekSlip(word)
        : null;
    items.push({
      at,
      word,
      lang,
      ...said(slip?.hint ?? (name ? maybeName : message("Check the spelling"))),
      kind: name && !slip ? "name" : "spelling",
      ...(slip && { fixes: slip.fixes }),
    });
    if (items.length >= most) break;
  }
  for (const x of items)
    if (x.kind === "spelling" && !x.fixes && called.has(x.word)) {
      x.kind = "name";
      x.hint = english(maybeName);
    }
  // Most words are unknown, so this is another language or an invented one.
  // A writer who chose the languages wants every word checked.
  const strange = new Set(
    chosen.length
      ? []
      : paragraphs.filter((x) => x.words > 5 && x.unknown * 2 > x.words),
  );
  const used = paragraphs.filter((x) => x.words);
  // Nothing here could be read, so no language was checked.
  if (!chosen.length && used.length && used.every((x) => x.other === x.words))
    languages = [];
  return {
    languages,
    foreign:
      strange.size > 0 ||
      (!chosen.length && used.some((x) => x.other * 2 > x.words)),
    findings: items
      .filter((x) => !strange.size || !strange.has(paragraphAt(x.at)))
      .sort((a, b) => a.at - b.at),
  };
}
