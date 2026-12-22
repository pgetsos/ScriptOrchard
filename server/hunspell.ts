// Looks words up in a Hunspell dictionary without expanding it. Endings are
// taken off as a word is checked, so languages with many forms stay small.

type Rule = {
  flag: string;
  cross: boolean;
  strip: string;
  add: string;
  /** Flags the finished form carries, for a second ending or a compound. */
  next: string[];
  /** A pattern the stem has to match. */
  fits: string;
};
/**
 * Tells when a search has used its share of processor time. Unlike a clock,
 * this gives a busy computer the same suggestions as an idle one.
 */
export function stopwatch(limit: number) {
  const spent = () => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  const end = spent() + limit;
  let calls = 0,
    late = false;
  return () => (late ||= ++calls % 64 === 0 && spent() > end);
}
export type Checker = {
  has(word: string): boolean;
  /** Corrections, best first. Same-sounding words lead. */
  suggest(word: string): string[];
};
type Form = { entry: string[]; next: string[]; affixed: boolean };

const plain = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "");

/** A long sorted list stays in one buffer and is searched in place. */
function flatList(dic: Buffer) {
  const start = dic.indexOf(10) + 1;
  const line = (at: number) => {
    const from = at > start ? dic.lastIndexOf(10, at - 1) + 1 : start;
    let to = dic.indexOf(10, from);
    if (to < 0) to = dic.length;
    return [Math.max(from, start), to] as const;
  };
  return (word: string) => {
    const key = Buffer.from(word);
    let low = start,
      high = dic.length;
    while (low < high) {
      const [from, to] = line((low + high) >> 1);
      const end = dic[to - 1] === 13 ? to - 1 : to;
      const order = key.compare(dic, from, end);
      if (!order) return true;
      if (order < 0) high = from;
      else low = to + 1;
    }
    return false;
  };
}
/** Whether the words can be searched in place: no endings, in byte order. */
function isFlat(dic: Buffer) {
  if (dic.includes("/")) return false;
  const start = dic.indexOf(10) + 1;
  // A sample is enough: a list is either sorted throughout or not at all.
  for (let i = 0; i < 400; i++) {
    const from =
      dic.indexOf(10, start + Math.floor(((dic.length - start) * i) / 400)) + 1;
    const next = dic.indexOf(10, from) + 1,
      end = dic.indexOf(10, next);
    if (!from || !next || end < 0) break;
    if (dic.compare(dic, next, end, from, next - 1) > 0) return false;
  }
  return true;
}

export function createChecker(
  affix: Buffer,
  dic: Buffer,
  /** How a word sounds, roughly. Words that sound alike are suggested first. */
  sound = (word: string) =>
    plain(word).replace(/ß/g, "s").replace(/(.)\1/g, "$1"),
): Checker {
  const options = new Map<string, string>(),
    replacements: [RegExp, string][] = [],
    similar: string[] = [],
    input: [string, string][] = [],
    prefixes = new Map<string, Rule[]>(),
    suffixes = new Map<string, Rule[]>(),
    tests = new Map<string, RegExp>();
  // Conditions repeat a lot, and most are never needed.
  const test = (source: string, stem: string) => {
    let pattern = tests.get(source);
    if (!pattern) tests.set(source, (pattern = RegExp(source)));
    return pattern.test(stem);
  };
  let longestPrefix = 0,
    longestSuffix = 0;
  const lines = affix
    .toString("utf8")
    .replace(/^\ufeff/, "")
    .split(/\r?\n/);
  const mode = lines.find((l) => l.startsWith("FLAG "))?.split(/\s+/)[1];
  const cached = new Map<string, string[]>();
  function flags(raw = ""): string[] {
    let list = cached.get(raw);
    if (!list) {
      list =
        mode === "long"
          ? (raw.match(/../gsu) ?? [])
          : mode === "num"
            ? raw.split(",")
            : [...raw];
      cached.set(raw, list);
    }
    return list;
  }
  const headers = new Set<string>();
  for (const text of lines) {
    const part = text.trim().split(/\s+/);
    const [name, flag] = part;
    if (name === "PFX" || name === "SFX") {
      const key = name + flag;
      if (!headers.has(key)) {
        headers.add(key);
        options.set(key, part[2]);
        continue;
      }
      if (part.length < 4) continue;
      const [added, next] = part[3].split("/");
      const suffix = name === "SFX",
        add = added === "0" ? "" : added,
        condition = part[4] && part[4] !== "." ? part[4] : "";
      const source = suffix ? condition + "$" : "^" + condition;
      const rule: Rule = {
        flag,
        cross: options.get(key) === "Y",
        strip: part[2] === "0" ? "" : part[2],
        add,
        next: flags(next),
        fits: condition ? source : "",
      };
      const table = suffix ? suffixes : prefixes;
      if (!table.has(add)) table.set(add, []);
      table.get(add)!.push(rule);
      if (suffix) longestSuffix = Math.max(longestSuffix, add.length);
      else longestPrefix = Math.max(longestPrefix, add.length);
    } else if (name === "REP" && part.length > 2) {
      const from = flag.replace(/[.*+?(){}|[\]\\]/g, "\\$&");
      replacements.push([RegExp(from, "g"), part[2].replace(/_/g, " ")]);
    } else if (name === "MAP" && part.length === 2 && !/^\d+$/.test(flag))
      similar.push(flag);
    else if (name === "ICONV" && part.length > 2)
      input.push([flag, part[2] === "0" ? "" : part[2]]);
    else if (name && flag && !options.has(name)) options.set(name, flag);
  }

  let words: Map<string, string> | undefined, inList: (w: string) => boolean;
  if (isFlat(dic)) inList = flatList(dic);
  else {
    words = new Map();
    for (const text of dic.toString("utf8").split(/\r?\n/).slice(1)) {
      // A tab starts notes about the word.
      const entry = text.split("\t")[0].trim();
      if (!entry) continue;
      const at = entry.indexOf("/", 1);
      const word = at < 0 ? entry : entry.slice(0, at),
        raw = at < 0 ? "" : entry.slice(at + 1).split(" ")[0];
      const old = words.get(word);
      // Homonyms keep separate flags.
      words.set(word, old === undefined ? raw : old + "\n" + raw);
    }
    inList = (w) => words!.has(w);
  }
  const entries = (word: string): string[][] => {
    const raw = words?.get(word);
    if (raw === undefined) return [];
    return raw.includes("\n") ? raw.split("\n").map(flags) : [flags(raw)];
  };
  const flagOf = (name: string) => options.get(name) ?? "";
  const needsAffix = flagOf("NEEDAFFIX"),
    forbidden = flagOf("FORBIDDENWORD"),
    around = flagOf("CIRCUMFIX"),
    inside = flagOf("ONLYINCOMPOUND"),
    anywhere = flagOf("COMPOUNDFLAG"),
    first = flagOf("COMPOUNDBEGIN"),
    middle = flagOf("COMPOUNDMIDDLE"),
    last = flagOf("COMPOUNDEND"),
    permitted = flagOf("COMPOUNDPERMITFLAG");
  const compounds = !!(anywhere || (first && last));
  // Only these flags can follow another ending.
  const second = new Set(
    [...suffixes.values()].flat().flatMap((rule) => rule.next),
  );

  function* unsuffixed(word: string): Generator<[string, Rule]> {
    const most = Math.min(longestSuffix, word.length);
    for (let n = 0; n <= most; n++)
      for (const rule of suffixes.get(n ? word.slice(-n) : "") ?? []) {
        const stem = (n ? word.slice(0, -n) : word) + rule.strip;
        if (stem && (!rule.fits || test(rule.fits, stem))) yield [stem, rule];
      }
  }
  function* unprefixed(word: string): Generator<[string, Rule]> {
    const most = Math.min(longestPrefix, word.length);
    for (let n = 0; n <= most; n++)
      for (const rule of prefixes.get(word.slice(0, n)) ?? []) {
        const stem = rule.strip + word.slice(n);
        if (stem && (!rule.fits || test(rule.fits, stem))) yield [stem, rule];
      }
  }
  /** Every way the dictionary can build this word. */
  function* forms(word: string): Generator<Form> {
    for (const entry of entries(word))
      if (!needsAffix || !entry.includes(needsAffix))
        yield { entry, next: [], affixed: false };
    const wraps = (rule: Rule) => !!around && rule.next.includes(around);
    const complete = (rule: Rule) =>
      !needsAffix || !rule.next.includes(needsAffix);
    for (const [stem, rule] of unsuffixed(word)) {
      if (!wraps(rule) && complete(rule))
        for (const entry of entries(stem))
          if (entry.includes(rule.flag))
            yield { entry, next: rule.next, affixed: true };
      // A second ending, when the first one allows it.
      if (!second.has(rule.flag) || !complete(rule) || wraps(rule)) continue;
      for (const [root, inner] of unsuffixed(stem))
        if (inner.next.includes(rule.flag))
          for (const entry of entries(root))
            if (entry.includes(inner.flag))
              yield { entry, next: rule.next, affixed: true };
    }
    for (const [rest, before] of unprefixed(word)) {
      if (!wraps(before) && complete(before))
        for (const entry of entries(rest))
          if (entry.includes(before.flag))
            yield { entry, next: before.next, affixed: true };
      if (!before.cross) continue;
      for (const [stem, rule] of unsuffixed(rest)) {
        if (!rule.cross || wraps(before) !== wraps(rule)) continue;
        for (const entry of entries(stem))
          if (
            entry.includes(rule.flag) &&
            (entry.includes(before.flag) || rule.next.includes(before.flag))
          )
            yield {
              entry,
              next: [...rule.next, ...before.next],
              affixed: true,
            };
        if (!second.has(rule.flag)) continue;
        for (const [root, inner] of unsuffixed(stem))
          if (inner.next.includes(rule.flag))
            for (const entry of entries(root))
              if (
                entry.includes(inner.flag) &&
                (entry.includes(before.flag) ||
                  inner.next.includes(before.flag) ||
                  rule.next.includes(before.flag))
              )
                yield {
                  entry,
                  next: [...rule.next, ...before.next],
                  affixed: true,
                };
      }
    }
  }
  const marked = (f: Form, flag: string) =>
    !!flag && (f.entry.includes(flag) || f.next.includes(flag));
  function fitsPart(word: string, place: string, inner: boolean) {
    for (const f of forms(word)) {
      if (marked(f, forbidden)) return false;
      if (
        (marked(f, place) || marked(f, anywhere)) &&
        (!inner || !f.affixed || !permitted || f.next.includes(permitted))
      )
        return true;
    }
    return false;
  }
  // Guesses for one joined word share most of their parts.
  const parts = new Map<string, boolean>();
  function part(word: string, place: string, inner: boolean) {
    const key = (inner ? "+" : "-") + place + " " + word;
    let fits = parts.get(key);
    if (fits === undefined) {
      fits = fitsPart(word, place, inner);
      if (parts.size > 60000) parts.clear();
      parts.set(key, fits);
    }
    return fits;
  }
  /** Joined words, such as Haustür: a start, any middles and an end. */
  function joined(word: string, depth = 0): boolean {
    for (let at = 3; at <= word.length - 3; at++) {
      if (!part(word.slice(0, at), depth ? middle : first, true)) continue;
      const rest = word.slice(at);
      if (part(rest, last, false)) return true;
      if (depth < 2 && rest.length >= 6 && joined(rest, depth + 1)) return true;
    }
    return false;
  }
  const known = new Map<string, boolean>();
  function look(text: string, whole = false) {
    let word = text;
    for (const [from, to] of input) word = word.replaceAll(from, to);
    if (!words) return inList(word);
    for (const entry of entries(word))
      if (forbidden && entry.includes(forbidden)) return false;
    for (const f of forms(word))
      if (!marked(f, forbidden) && !marked(f, inside)) return true;
    if (whole || !compounds || word.length < 7 || word.length > 60)
      return false;
    return joined(word);
  }
  function has(word: string) {
    let found = known.get(word);
    if (found === undefined) {
      found = look(word);
      if (known.size > 60000) known.clear();
      known.set(word, found);
    }
    return found;
  }

  const letters = [
    ...new Set(
      (options.get("TRY") ?? "aeioubcdfghjklmnpqrstvwxyz").toLowerCase(),
    ),
  ].filter((x) => /\p{L}/u.test(x));
  const family = new Map<string, string[]>();
  for (const letter of letters) {
    const base = plain(letter);
    if (!family.has(base)) family.set(base, []);
    family.get(base)!.push(letter);
  }
  /** Letters people mix up: another accent, or one that sounds the same. */
  const lookalikes = (letter: string) => [
    ...(family.get(plain(letter)) ?? []),
    ...similar.filter((x) => x.includes(letter)).flatMap((x) => [...x]),
  ];
  function* likely(word: string): Generator<string> {
    // The same letters with the accents elsewhere.
    const bare = plain(word);
    if (bare !== word) yield bare;
    for (const base of new Set([word, bare]))
      for (let i = 0; i < base.length; i++)
        for (const x of lookalikes(base[i]))
          if (x !== base[i]) yield base.slice(0, i) + x + base.slice(i + 1);
    for (const [from, to] of replacements)
      for (const m of word.matchAll(from))
        yield word.slice(0, m.index) + to + word.slice(m.index + m[0].length);
    for (let i = 0; i + 1 < word.length; i++)
      if (word[i] !== word[i + 1])
        yield word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
    for (let i = 0; i < word.length; i++)
      yield word.slice(0, i) + word[i] + word.slice(i);
    for (let i = 0; i < word.length; i++)
      yield word.slice(0, i) + word.slice(i + 1);
  }
  function* possible(word: string): Generator<string> {
    for (let i = word.length; i >= 0; i--)
      for (const x of letters) yield word.slice(0, i) + x + word.slice(i);
    for (let i = word.length - 1; i >= 0; i--)
      for (const x of letters)
        if (x !== word[i]) yield word.slice(0, i) + x + word.slice(i + 1);
  }
  /** Long words have many neighbours, so the search ends after a while. */
  function suggest(word: string) {
    const late = stopwatch(600);
    const found = new Set<string>(),
      tried = new Set<string>([word]);
    const lower = word.toLowerCase();
    // Guesses are whole words. Joining any two would accept too much.
    let whole = true;
    const real = (x: string) => look(x, whole);
    const offer = (x: string) => {
      if (tried.has(x)) return;
      tried.add(x);
      if (x.includes(" ")) {
        if (x.split(" ").every((w) => w.length > 1 && real(w))) found.add(x);
        return;
      }
      if (real(x)) return void found.add(x);
      // Names, and nouns in some languages, exist only with a capital.
      const name = x[0]?.toUpperCase() + x.slice(1);
      if (name !== word && real(name)) found.add(name);
    };
    offer(lower);
    const near = [...new Set(likely(lower))];
    for (const x of near) offer(x);
    if (found.size < 4 && word.length < 24)
      for (const x of possible(lower)) {
        offer(x);
        if (found.size > 11 || late()) break;
      }
    // Nothing fits, so this may be a slip in a joined word: keukentafl.
    if (!found.size && compounds && word.length > 7 && word.length < 32) {
      whole = false;
      tried.clear();
      for (const x of near) offer(x);
      for (const x of possible(lower)) {
        if (found.size > 4 || late()) break;
        offer(x);
      }
      whole = true;
    }
    // Two slips take many more guesses, so those searches have a time limit.
    const heard = sound(lower);
    const same = (x: string) => sound(x.toLowerCase()) === heard;
    const search = (starts: string[], fits?: (x: string) => boolean) => {
      const enough = stopwatch(150);
      for (const x of starts)
        for (const y of likely(x)) {
          if (!fits || fits(y)) offer(y);
          if (found.size > 11 || enough() || late()) return;
        }
    };
    if (word.length > 3 && word.length < 20) {
      // Such as a missing accent and a missing letter.
      if (![...found].some(same)) search(near.filter(same), same);
      if (!found.size) search(near);
    }
    for (let i = 2; i <= lower.length - 2 && !found.size; i++)
      offer(lower.slice(0, i) + " " + lower.slice(i));
    return [...found].sort((a, b) => +same(b) - +same(a));
  }
  return { has, suggest };
}
