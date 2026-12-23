// English spelling. British and American forms are both accepted.
import nspell from "nspell";
import dictionary from "dictionary-en";
import { stopwatch } from "./hunspell.ts";

type Spell = ReturnType<typeof nspell>;
let spell: Spell | undefined;
const checker = () =>
  (spell ??= nspell({
    aff: Buffer.from(dictionary.aff),
    dic: Buffer.from(dictionary.dic),
  }));
/** Frees the memory of the word list until it is needed again. */
export function rest() {
  spell = undefined;
  cache.clear();
}
/** Corrections from the checker, or none once the search takes too long. */
function search(word: string): string[] {
  const all = checker() as Spell & { data: Record<string, unknown> };
  const late = stopwatch(600),
    // not translated: nobody reads it
    stopped = Error("late");
  // The checker has no time limit, but it asks for one word after another.
  const limited: Spell = Object.assign(Object.create(all), {
    data: new Proxy(all.data, {
      get(words, key) {
        if (late()) throw stopped;
        return Reflect.get(words, key);
      },
    }),
  });
  try {
    return limited.suggest(word);
  } catch (error) {
    if (error === stopped) return [];
    throw error;
  }
}
const listed = (word: string) => {
  const s = checker();
  return s.correct(word) || s.correct(word.toLowerCase());
};

// The dictionary is American. These turn British spellings into the American
// ones, so a word is accepted when its counterpart exists.
const ourStems =
  "arb|ard|arm|behavi|cand|clam|clang|col|dem|dol|enam|endeav|fav|ferv|flav|glam|harb|hon|hum|lab|neighb|od|parl|ranc|rig|rum|sav|savi|splend|succ|tum|val|vap|vig";
const american = RegExp("^(" + ourStems + ")or(?!i[sz]|ous|ar)");
const british: [RegExp, string][] = [
  [RegExp("(" + ourStems + ")our"), "$1or"],
  [/is(e|ed|es|er|ers|ing|ation|ations|able)$/, "iz$1"],
  [/ys(e|ed|es|er|ers|ing)$/, "yz$1"],
  [
    /(cent|theat|[ml]et|lit|fib|calib|somb|lust|spect|sab|meag|scept|sepulch|mit|saltpet)re(s?)$/,
    "$1er$2",
  ],
  [/(cent|sepulch|mit)red$/, "$1ered"],
  [/programme(s?)$/, "program$1"],
  [
    /((?<![aeiou])[aeiou]|[fd]ue|ia)ll(?=(ed|ing|ings|er|ers|or|ors|ous|ously|ist|ists)$)/,
    "$1l",
  ],
  [/(fulfi|enro|insta|ski|wi|disti|appa|enthra)l(?=$|s$|ment|ful)/, "$1ll"],
  [/ogue/, "og"],
  [/(def|off|lic|pret)ence/, "$1ense"],
  [/practis/, "practic"],
  [/dgement/, "dgment"],
  [/manoeuv(re|r)/, "maneuv$1"],
  [/maneuvre/, "maneuver"],
  [/(?<=.)[ao]e(?=..)/, "e"],
  [/^grey/, "gray"],
  [/mould/, "mold"],
  [/moult/, "molt"],
  [/smoulder/, "smolder"],
  [/plough/, "plow"],
  [/draught/, "draft"],
  [/moustach/, "mustach"],
  [/sceptic/, "skeptic"],
  [/sulph/, "sulf"],
  [/cheque/, "check"],
  [/tyre/, "tire"],
  [/kerb/, "curb"],
  [/pyjama/, "pajama"],
  [/gaol/, "jail"],
  [/jewellery/, "jewelry"],
  [/woollen/, "woolen"],
  [/^cos(y|ie|i)/, "coz$1"],
  [/aeroplane/, "airplane"],
  [/aluminium/, "aluminum"],
  [/(l|r|p)eapt$|(l)earnt$|(d)reamt$/, "$1$2$3eap"],
];
const accepted = new Set(
  (
    "learnt dreamt spelt spilt leapt burnt storey storeys ageing amongst whilst " +
    "maths arse arses arsed arsehole whisky whiskies nought noughts lorry mum " +
    "hm hmm mm mmm mhm argh aargh ahh ohh ooh shh psst tsk pff ok oy oi " +
    "'tis 'twas daren't oughtn't mightn't y'all ma'am o'clock"
  ).split(" "),
);
// Words often written without their first letters: ’em, ’cause, ’bout.
export const clipped = new Set(
  "em tis twas til bout cause cos round nother kay scuse fore neath gainst".split(
    " ",
  ),
);

export function isKnown(raw: string): boolean {
  const word = raw.replace(/’/g, "'");
  const lower = word.toLowerCase();
  if (accepted.has(lower) || listed(word)) return true;
  // Drawn-out sounds, such as Nooo and Aaargh.
  if (/(\p{L})\1\1/iu.test(word)) return true;
  // couldn't've, she'd've
  if (/'\p{L}+'ve$/iu.test(word)) return isKnown(word.slice(0, -3));
  const plain = word.normalize("NFD").replace(/\p{M}/gu, "");
  if (plain !== word && listed(plain)) return true;
  return british.some(([from, to]) => {
    const other = lower.replace(from, to);
    return (
      other !== lower &&
      (listed(other) ||
        british.some(([f, t]) => {
          const twice = other.replace(f, t);
          return twice !== other && listed(twice);
        }))
    );
  });
}

// What people usually mean by the slips that a dictionary ranks badly.
const slips = new Map(
  (
    "teh:the hte:the adn:and nad:and wich:which whcih:which thier:their taht:that " +
    "tahn:than thta:that wiht:with whit:with fro:for waht:what hwo:how yuo:you " +
    "alot:a_lot aswell:as_well infact:in_fact incase:in_case eachother:each_other " +
    "dont:don't doesnt:doesn't didnt:didn't isnt:isn't wasnt:wasn't arent:aren't " +
    "couldnt:couldn't wouldnt:wouldn't shouldnt:shouldn't havent:haven't " +
    "hasnt:hasn't hadnt:hadn't werent:weren't wont:won't youre:you're " +
    "theyre:they're ive:I've im:I'm youve:you've thats:that's whats:what's " +
    "becuase:because becasue:because beleive:believe freind:friend wierd:weird " +
    "occured:occurred occuring:occurring untill:until tommorow:tomorrow " +
    "tommorrow:tomorrow accross:across agian:again definately:definitely " +
    "seperate:separate fourty:forty happend:happened suprise:surprise " +
    "suprised:surprised truely:truly wether:whether writting:writing"
  )
    .split(" ")
    .map((pair) => pair.split(":") as [string, string]),
);
const cache = new Map<string, string[]>();
export function suggest(raw: string): string[] {
  const word = raw.replace(/’/g, "'").slice(0, 60);
  const cached = cache.get(word);
  if (cached) return cached;
  const lower = word.toLowerCase();
  const found: string[] = [];
  const slip = slips.get(lower);
  if (slip) found.push(slip.replace("_", " "));
  // Two swapped letters are the commonest slip, so those come first.
  for (let i = 0; i + 1 < lower.length; i++) {
    const swapped =
      lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2);
    if (swapped !== lower && lower.length > 3 && checker().correct(swapped))
      found.push(swapped);
  }
  // Longer words take the checker a long time and rarely match anything.
  if (word.length < 18)
    for (const x of search(word)) found.push(x, x.replace(american, "$1our"));
  const cased = found.map((x) =>
    /^\p{Lu}/u.test(word) ? x[0].toUpperCase() + x.slice(1) : x,
  );
  const list = [...new Set(cased)].slice(0, 5);
  if (cache.size > 2000) cache.clear();
  cache.set(word, list);
  return list;
}
