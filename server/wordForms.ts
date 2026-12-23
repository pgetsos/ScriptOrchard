// English word forms for the thesaurus: from "walked" to "walk", and from
// "stroll" to "strolled". Only what a dictionary of base forms needs.

/** Base form, past and participle of verbs that don't follow the rules. */
const irregular = `
arise arose arisen,awake awoke awoken,be was been,bear bore borne,beat beat beaten,
become became become,begin began begun,bend bent,bet bet,bind bound,bite bit bitten,bleed bled,
blow blew blown,break broke broken,breed bred,bring brought,build built,burst burst,buy bought,
cast cast,catch caught,choose chose chosen,cling clung,come came come,cost cost,creep crept,cut cut,
deal dealt,dig dug,do did done,draw drew drawn,drink drank drunk,drive drove driven,eat ate eaten,
fall fell fallen,feed fed,feel felt,fight fought,find found,flee fled,fling flung,fly flew flown,
forbid forbade forbidden,forget forgot forgotten,forgive forgave forgiven,forsake forsook forsaken,
freeze froze frozen,get got,give gave given,go went gone,grind ground,grow grew grown,hang hung,
have had,hear heard,hide hid hidden,hit hit,hold held,hurt hurt,keep kept,kneel knelt,know knew known,
lay laid,lead led,leave left,lend lent,let let,lie lay lain,lose lost,make made,mean meant,meet met,
overcome overcame overcome,overtake overtook overtaken,pay paid,put put,quit quit,read read,rend rent,
ride rode ridden,ring rang rung,rise rose risen,run ran run,say said,see saw seen,seek sought,sell sold,
send sent,set set,shake shook shaken,shed shed,shine shone,shoot shot,show showed shown,shrink shrank shrunk,
shut shut,sing sang sung,sink sank sunk,sit sat,slay slew slain,sleep slept,slide slid,sling slung,slink slunk,
slit slit,sow sowed sown,speak spoke spoken,speed sped,spend spent,spin spun,spit spat,split split,
spread spread,spring sprang sprung,stand stood,steal stole stolen,stick stuck,sting stung,stink stank stunk,
stride strode stridden,strike struck,string strung,strive strove striven,swear swore sworn,sweep swept,
swell swelled swollen,swim swam swum,swing swung,take took taken,teach taught,tear tore torn,tell told,
think thought,throw threw thrown,thrust thrust,tread trod trodden,undergo underwent undergone,
understand understood,undertake undertook undertaken,wake woke woken,wear wore worn,weave wove woven,
weep wept,win won,wind wound,withdraw withdrew withdrawn,withstand withstood,wring wrung,write wrote written`
  .trim()
  .split(/,\s*/)
  .map((line) => {
    const [base, past, participle = past] = line.split(" ");
    return { base, past, participle };
  });
/** What can stand before such a verb, as in "withhold" and "overcome". */
const prefixed = /^(fore?|over|under|with|out|mis|un|up|re|be)(\w+)$/;
/** Such a verb, also with something before it. */
const irregularVerb = (word: string) => {
  const own = irregular.find((x) => x.base === word);
  if (own || word === "relay" || word === "belay") return own;
  const [, before, rest] = prefixed.exec(word) ?? [];
  const found = rest && irregular.find((x) => x.base === rest);
  return found
    ? {
        past: before + found.past,
        participle: before + found.participle,
      }
    : undefined;
};
/** Nouns with a plural of their own, and comparisons. */
const plurals = new Map(
  "man men,woman women,child children,foot feet,tooth teeth,goose geese,mouse mice,louse lice,ox oxen,person people,wife wives,knife knives,life lives,half halves,leaf leaves,loaf loaves,wolf wolves,shelf shelves,self selves,thief thieves,calf calves,elf elves,scarf scarves,hoof hooves,sheaf sheaves,sheep sheep,deer deer,fish fish,species species,series series,crisis crises,phenomenon phenomena,hero heroes,echo echoes,potato potatoes,tomato tomatoes"
    .split(",")
    .map((x) => x.split(" ") as [string, string]),
);
const compared = new Map([
  ["good", ["better", "best"]],
  ["well", ["better", "best"]],
  ["bad", ["worse", "worst"]],
  ["badly", ["worse", "worst"]],
  ["far", ["farther", "farthest"]],
]);
/** Longer verbs with the stress at the end, which double their last letter. */
const doubled = new Set(
  "abet abhor aver acquit admit allot begin commit compel concur confer control corral deter defer emit equip excel expel forbid forget impel incur infer occur omit patrol permit prefer propel rebel recur refer regret repel submit transfer transmit upset".split(
    " ",
  ),
);

// i18n
export const wordKinds = ["noun", "verb", "adjective", "adverb"] as const;
export type WordKind = (typeof wordKinds)[number];
export type Form =
  "base" | "plural" | "third" | "past" | "participle" | "ing" | "more" | "most";
/** What a written word can be a form of. */
export type Reading = { base: string; kind?: WordKind; form: Form };

const double = (word: string) =>
  doubled.has(word) ||
  // One syllable with one vowel before the last letter: "stop", "plan".
  /^(?:[^aeiou]*|[^aeiou]*qu)[aeiou][bdfgklmnprtvz]$/.test(word)
    ? word + word.at(-1)
    : word;
const addS = (word: string) =>
  /(?:s|x|z|ch|sh)$/.test(word)
    ? word + "es"
    : /[^aeiou]y$/.test(word)
      ? word.slice(0, -1) + "ies"
      : word + "s";
const addEd = (word: string) =>
  word.endsWith("e")
    ? word + "d"
    : /[^aeiou]y$/.test(word)
      ? word.slice(0, -1) + "ied"
      : double(word) + "ed";
const addIng = (word: string) =>
  word.endsWith("ie")
    ? word.slice(0, -2) + "ying"
    : /[^eoy]e$/.test(word) && word !== "be"
      ? word.slice(0, -1) + "ing"
      : double(word) + "ing";
const syllables = (word: string) =>
  word.replace(/e$/, "").match(/[aeiouy]+/g)?.length ?? 1;
function compare(word: string, most: boolean) {
  if (/^(?:better|best|worse|worst|more|most|less|least)$/.test(word))
    return word;
  const own = compared.get(word)?.[most ? 1 : 0];
  if (own) return own;
  if (word.includes(" ") || syllables(word) > (word.endsWith("y") ? 2 : 1))
    return (most ? "most " : "more ") + word;
  const stem = /[^aeiou]y$/.test(word)
    ? word.slice(0, -1) + "i"
    : word.endsWith("e")
      ? word.slice(0, -1)
      : double(word);
  return stem + (most ? "est" : "er");
}

/** A base form in the form that is asked for. "give up" becomes "gave up". */
export function inflect(word: string, form: Form): string {
  if (form === "base") return word;
  if (form === "more" || form === "most") return compare(word, form === "most");
  const words = word.split(" ");
  // A verb changes at its start, a noun at its end: "street lamps".
  const at = form === "plural" ? words.length - 1 : 0;
  const one = words[at];
  const verb = irregularVerb(one);
  words[at] =
    form === "plural"
      ? (plurals.get(one) ?? addS(one))
      : form === "third"
        ? ({ be: "is", have: "has", do: "does", go: "goes" }[one] ?? addS(one))
        : form === "ing"
          ? addIng(one)
          : (verb?.[form] ?? addEd(one));
  return words.join(" ");
}

/** What a word can be a form of. The lookup decides which of them exist. */
export function readings(word: string): Reading[] {
  const space = word.indexOf(" ");
  if (space < 0) return ofOne(word);
  // "gave up" is a form of "give up", and "street lamps" of "street lamp".
  const last = word.lastIndexOf(" ");
  return [
    { base: word, form: "base" },
    ...ofOne(word.slice(0, space))
      .filter((x) => x.kind === "verb")
      .map((x) => ({ ...x, base: x.base + word.slice(space) })),
    ...ofOne(word.slice(last + 1))
      .filter((x) => x.form === "plural")
      .map((x) => ({ ...x, base: word.slice(0, last + 1) + x.base })),
  ];
}
function ofOne(word: string): Reading[] {
  const found: Reading[] = [{ base: word, form: "base" }];
  const add = (base: string, kind: WordKind, form: Form) => {
    if (
      base.length > 1 &&
      !found.some((x) => x.base === base && x.form === form)
    )
      found.push({ base, kind, form });
  };
  const [, before = "", rest] = prefixed.exec(word) ?? [];
  for (const [start, end] of [
    ["", word],
    [before, rest],
  ])
    for (const x of irregular) {
      if (x.base === end) continue;
      if (x.past === end) add(start + x.base, "verb", "past");
      else if (x.participle === end) add(start + x.base, "verb", "participle");
    }
  if (word === "is") add("be", "verb", "third");
  if (word === "are" || word === "am") add("be", "verb", "base");
  if (word === "were") add("be", "verb", "past");
  if (word === "has") add("have", "verb", "third");
  for (const [one, many] of plurals)
    if (many === word && one !== many) add(one, "noun", "plural");
  for (const [base, [more, most]] of compared) {
    if (more === word) add(base, "adjective", "more");
    if (most === word) add(base, "adjective", "most");
  }
  /** The stems an ending can belong to. Only those that lead back count. */
  const ending = (
    end: string,
    stems: (rest: string) => string[],
    kind: WordKind,
    form: Form,
  ) => {
    if (!word.endsWith(end) || word.length <= end.length) return;
    for (const stem of stems(word.slice(0, -end.length)))
      if (inflect(stem, form) === word) add(stem, kind, form);
  };
  const single = (rest: string) =>
    rest.at(-1) === rest.at(-2) ? [rest.slice(0, -1)] : [];
  ending("s", (x) => [x], "noun", "plural");
  ending("es", (x) => [x], "noun", "plural");
  ending("ies", (x) => [x + "y"], "noun", "plural");
  ending("s", (x) => [x], "verb", "third");
  ending("es", (x) => [x], "verb", "third");
  ending("ies", (x) => [x + "y"], "verb", "third");
  ending("ied", (x) => [x + "y"], "verb", "past");
  ending("ed", (x) => [x, x + "e", ...single(x)], "verb", "past");
  ending("ying", (x) => [x + "ie"], "verb", "ing");
  ending("ing", (x) => [x, x + "e", ...single(x)], "verb", "ing");
  for (const kind of ["adjective", "adverb"] as const) {
    ending("ier", (x) => [x + "y"], kind, "more");
    ending("er", (x) => [x, x + "e", ...single(x)], kind, "more");
    ending("iest", (x) => [x + "y"], kind, "most");
    ending("est", (x) => [x, x + "e", ...single(x)], kind, "most");
  }
  return found;
}
