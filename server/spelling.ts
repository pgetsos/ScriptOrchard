import { readFileSync } from "node:fs";
import * as english from "./english.ts";
import { createChecker, type Checker } from "./hunspell.ts";
import type { Language } from "../shared/languages.ts";
import { message } from "../shared/message.ts";

export type Speller = {
  known(word: string): boolean;
  suggest(word: string): string[];
};

const bare = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "");
const upper = (word: string) => word[0].toUpperCase() + word.slice(1);

/** Greek vowels that sound the same are the commonest slips. */
const greekSound = (word: string) =>
  bare(word)
    .replace(/ς/g, "σ")
    .replace(/ει|οι|υι|[ηυ]/g, "ι")
    .replace(/αι/g, "ε")
    .replace(/ω/g, "ο")
    .replace(/(.)\1/g, "$1");

function open(code: Language): Checker {
  // Word lists are read on first use, so unused languages cost nothing.
  const home = import.meta.resolve("dictionary-" + code);
  const read = (name: string) => readFileSync(new URL(name, home));
  return createChecker(
    read("index.aff"),
    read("index.dic"),
    code === "el" ? greekSound : undefined,
  );
}

/** Older accents and breathings, written the way they are today. */
function modern(word: string) {
  const parts = word.normalize("NFD");
  if (!/[\u0300\u0313\u0314\u0342\u0345]/.test(parts)) return word;
  return parts
    .replace(/[\u0313\u0314\u0345]/g, "")
    .replace(/[\u0300\u0342]/g, "\u0301")
    .normalize("NFC");
}
const greekPrefix =
  /^(ξανα|ξερο|ξε|μισο|κοντο|καλο|κακο|πολυ|μικρο|αυτο|παρα|υπερ|αντι|κρυφο|γλυκο|σιγο|χιλιο|ψιλο)(\p{L}{4,})$/u;

const greekWords = new Set(
  (
    "πωπώ πωπω ωπα όπα χμμ αλό τσου άου ουάου πφφ τσκ ντάξει λάπτοπ τάμπλετ σέλφι " +
    "μπλογκ σμάρτφον βιντεοκλήση βιντεοκλήσης βιντεοκλήσεις λεπτάκι λεπτάκια " +
    "καθεαυτός καθεαυτή καθεαυτό"
  ).split(" "),
);
// Surnames follow a few patterns, but no list has them all.
const surname =
  /^\p{Lu}\p{Ll}+(?:όπουλο[ςυ]?|οπούλου|άκης?|άκηδες|ίδης?|ίδου|άδης?|άδου|έλλης?)$/u;
// Slips that sound like a rarer word.
const greekSlips = new Map(
  Object.entries({ εινε: "είναι", ειναι: "είναι", δλδ: "δηλαδή" }),
);

function speller(code: Language): Speller {
  const checker = open(code);
  const { has } = checker;
  const vowels = code === "el" ? [..."εαοηι"] : [..."aeio"];
  function listed(word: string) {
    const lower = word.toLowerCase();
    return (
      has(word) ||
      has(lower) ||
      // Names and German nouns in capitals.
      (word === word.toUpperCase() && has(upper(lower)))
    );
  }
  function greek(word: string) {
    // Capitals are written without accents, so they cannot be looked up.
    if (word === word.toUpperCase()) return true;
    const today = modern(word);
    if (today !== word && (listed(today) || listed(bare(today)))) return true;
    const lower = today.toLowerCase();
    if (greekWords.has(lower) || surname.test(today)) return true;
    // Laughter: χαχα, χεχεχε.
    if (/^(?:χα|χε|χι|χο){2,}$/.test(lower)) return true;
    const plain = greekPrefix.exec(lower);
    if (plain && has(plain[2])) return true;
    // The accent moves onto the prefix: μισόκλεισε from έκλεισε.
    const moved = greekPrefix.exec(bare(lower).replace(/σ$/, "ς"));
    return (
      !!moved &&
      lower.normalize("NFD")[moved[1].length] === "\u0301" &&
      has("έ" + moved[2])
    );
  }
  function known(raw: string): boolean {
    const word = raw.normalize("NFC").replace(/’/g, "'");
    if (listed(word) || (code === "el" && greek(word))) return true;
    // Drawn-out sounds, such as Neeein and Όοοχι.
    if (/(\p{L})\1\1/iu.test(bare(word))) return true;
    // Shortened words lose a vowel: l'homme, dell'acqua, απ' όλα.
    if (word.includes("'"))
      return word
        .split("'")
        .every((p) => p.length < 3 || known(p) || shortened(p));
    return false;
  }
  const shortened = (word: string) => vowels.some((v) => has(word + v));
  function suggest(raw: string) {
    const word = raw.normalize("NFC").replace(/’/g, "'").slice(0, 60);
    const at = Math.max(word.lastIndexOf("'"), -1) + 1;
    // In l'homme only the part after the apostrophe can be looked up.
    const lead = at > 1 ? word.slice(0, at) : "",
      rest = word.slice(lead.length);
    const list = checker.suggest(rest).map((x) => lead + x);
    // A second accent belongs only before a short word like μου.
    const single = (x: string) =>
      x.normalize("NFD").split("\u0301").length < 3 ? 0 : 1;
    if (code === "el") list.sort((a, b) => single(a) - single(b));
    return list
      .filter(
        (x) =>
          code !== "el" ||
          !single(x) ||
          !list.some((y) => y !== x && bare(y) === bare(x)),
      )
      .map((x) => (/^\p{Lu}/u.test(word) ? upper(x) : x));
  }
  return { known, suggest };
}

const cache = new Map<string, string[]>();
const inEnglish: Speller = {
  known: english.isKnown,
  suggest: english.suggest,
};
const spellers = new Map<Language, Speller>(),
  // The dictionaries used since the last rest, and when each was last used.
  busy = new Set<Language>(),
  used = new Map<Language, number>();
/** Drops the dictionaries nobody has needed for this many milliseconds. */
export function restDictionaries(after: number, now = Date.now()) {
  for (const code of busy) used.set(code, now);
  busy.clear();
  for (const [code, last] of used) {
    if (now - last < after) continue;
    used.delete(code);
    spellers.delete(code);
    if (code === "en") english.rest();
    for (const key of cache.keys())
      if (key.startsWith(code + ":")) cache.delete(key);
  }
  return [...used.keys()];
}
export function spellerFor(code: Language): Speller {
  busy.add(code);
  if (code === "en") return inEnglish;
  let found = spellers.get(code);
  if (!found) {
    const made = speller(code);
    found = {
      known: made.known,
      suggest(word) {
        const key = code + ":" + word;
        let list = cache.get(key);
        if (!list) {
          list = [...new Set(made.suggest(word))].slice(0, 5);
          if (cache.size > 2000) cache.clear();
          cache.set(key, list);
        }
        return list;
      },
    };
    spellers.set(code, found);
  }
  return found;
}

const latin = new Map(
  Object.entries({
    A: "Α",
    B: "Β",
    E: "Ε",
    Z: "Ζ",
    H: "Η",
    I: "Ι",
    K: "Κ",
    M: "Μ",
    N: "Ν",
    O: "Ο",
    P: "Ρ",
    T: "Τ",
    Y: "Υ",
    X: "Χ",
    a: "α",
    e: "ε",
    i: "ι",
    k: "κ",
    n: "η",
    o: "ο",
    p: "ρ",
    t: "τ",
    u: "υ",
    v: "ν",
    x: "χ",
    y: "γ",
    w: "ω",
    á: "ά",
    é: "έ",
    í: "ί",
    ó: "ό",
    ú: "ύ",
    µ: "μ",
  }),
);
/** The word in Greek letters only, when look-alike Latin ones crept in. */
export function unmixed(word: string) {
  const fixed = [...word.normalize("NFC")].map((x) => latin.get(x) ?? x);
  return fixed.every((x) => /\p{Script=Greek}/u.test(x)) ? fixed.join("") : "";
}
/** Greek slips with one certain fix: a final sigma or a misplaced accent. */
export function greekSlip(word: string) {
  const { known } = spellerFor("el");
  const usual = greekSlips.get(word.toLowerCase());
  if (usual)
    return {
      fixes: [/^\p{Lu}/u.test(word) ? upper(usual) : usual],
      hint: message("Check the spelling"),
    };
  if (word.endsWith("σ") && known(word.slice(0, -1) + "ς"))
    return {
      fixes: [word.slice(0, -1) + "ς"],
      hint: message("Use “ς” at the end of a word"),
    };
  const plain = bare(word),
    missing = plain === word;
  if (!missing && known(plain))
    return { fixes: [plain], hint: message("This word has no accent") };
  // A name with an unusual accent is still a name.
  if (!missing && /^\p{Lu}/u.test(word)) return null;
  const fixes: string[] = [];
  for (let i = 0; i < plain.length; i++)
    if (/[αεηιουω]/iu.test(plain[i])) {
      const moved = (
        plain.slice(0, i + 1) +
        "\u0301" +
        plain.slice(i + 1)
      ).normalize("NFC");
      if (known(moved)) fixes.push(moved);
    }
  return fixes.length
    ? {
        fixes,
        hint: missing
          ? message("The accent is missing")
          : message("The accent is in the wrong place"),
      }
    : null;
}
