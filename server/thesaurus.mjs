// Makes the thesaurus in release/thesaurus from the WordNet files, and copies
// their licence. Part of the build: production has no package with word lists.
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const kinds = ["noun", "verb", "adj", "adv"];
// How meanings are connected, by the signs of WordNet's data files.
const links = {
  "@": "broader",
  "~": "narrower",
  "&": "similar",
  "^": "similar",
  $: "similar",
};
// Nobody should be offered these in place of an ordinary word.
const hurtful =
  /\b(?:ethnic slur|slur|offensive|disparag\w+|derogat\w+|vulgar|obscene)\b/i;

const lines = (file) =>
  readFileSync(file, "latin1")
    .split("\n")
    // The licence stands at the top, indented.
    .filter((line) => line && line[0] !== " ");
const word = (text) => text.replace(/\((?:a|p|ip)\)$/, "").replaceAll("_", " ");

/** One meaning: its words, a short definition and its connections. */
function readMeaning(line, kind) {
  const bar = line.indexOf(" | ");
  const parts = line.slice(0, bar).split(" ");
  const offset = parts[0],
    count = parseInt(parts[3], 16);
  const words = Array.from({ length: count }, (_, i) => word(parts[4 + i * 2]));
  let at = 4 + count * 2;
  const to = { broader: [], narrower: [], similar: [], opposite: [] };
  let instance = false;
  for (let left = Number(parts[at++]); left > 0; left--, at += 4) {
    const [sign, target, type, places] = parts.slice(at, at + 4);
    const key =
      (type === "a" || type === "s"
        ? "adj"
        : type === "r"
          ? "adv"
          : type === "n"
            ? "noun"
            : "verb") + target;
    if (sign === "@i") instance = true;
    if (sign === "!")
      to.opposite.push([
        parseInt(places.slice(0, 2), 16) - 1,
        key,
        parseInt(places.slice(2), 16) - 1,
      ]);
    else if (links[sign]) to[links[sign]].push(key);
  }
  // Examples follow the definition in quotes.
  const about = line
    .slice(bar + 3)
    .split(/; "/)[0]
    .replace(/`([^'`]*)'/g, "“$1”")
    .trim();
  return { key: kind + offset, kind, words, about, to, instance };
}

export function makeThesaurus(from, out) {
  const meanings = new Map();
  for (const kind of kinds)
    for (const line of lines(join(from, "data." + kind))) {
      const found = readMeaning(line, kind);
      // Towns and people have no synonyms.
      if (!found.instance && !hurtful.test(found.about))
        meanings.set(found.key, found);
    }
  let next = 0;
  for (const x of meanings.values()) x.id = ++next;
  const ids = (keys) =>
    [...new Set(keys)].flatMap((key) => meanings.get(key)?.id ?? []);

  rmSync(out, { force: true });
  const db = new DatabaseSync(out);
  db.exec(`PRAGMA page_size=4096; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
CREATE TABLE meanings(id INTEGER PRIMARY KEY,kind INTEGER NOT NULL,about TEXT NOT NULL,words TEXT NOT NULL,links TEXT);
CREATE TABLE words(word TEXT PRIMARY KEY,uses INTEGER NOT NULL,meanings TEXT NOT NULL) WITHOUT ROWID;
BEGIN`);
  const addMeaning = db.prepare("INSERT INTO meanings VALUES(?,?,?,?,?)");
  for (const { id, kind, about, words, to } of meanings.values()) {
    const list = {};
    for (const name of ["similar", "broader", "narrower"]) {
      const found = ids(to[name]);
      if (found.length) list[name] = found.slice(0, 80);
    }
    // An opposite belongs to one word of a meaning, not to all of them.
    const opposite = to.opposite.flatMap(([own, key, other]) => {
      const target = meanings.get(key);
      return target
        ? [[words[own] ?? "", target.words[other] ?? target.words[0]]]
        : [];
    });
    if (opposite.length) list.opposite = opposite;
    addMeaning.run(
      id,
      kinds.indexOf(kind),
      about,
      words.join("|"),
      Object.keys(list).length ? JSON.stringify(list) : null,
    );
  }
  // How often a word was counted as a noun, a verb and so on.
  const counted = new Map();
  for (const line of lines(join(from, "index.sense"))) {
    const [key, , , count] = line.split(" ");
    const [name, type] = key.split("%");
    const kind = ["", "noun", "verb", "adj", "adv", "adj"][Number(type[0])];
    if (Number(count))
      counted.set(kind + name, (counted.get(kind + name) ?? 0) + Number(count));
  }
  // Which meanings a word has, its most common use first.
  const found = new Map();
  for (const kind of kinds)
    for (const line of lines(join(from, "index." + kind))) {
      const parts = line.trimEnd().split(" ");
      const list = ids(
        parts.slice(6 + Number(parts[3])).map((offset) => kind + offset),
      );
      if (!list.length) continue;
      const name = word(parts[0]);
      const all = found.get(name) ?? [];
      all.push([counted.get(kind + parts[0]) ?? 0, list]);
      found.set(name, all);
    }
  const addWord = db.prepare("INSERT INTO words VALUES(?,?,?)");
  for (const [name, list] of [...found].sort(([a], [b]) => (a < b ? -1 : 1)))
    addWord.run(
      name,
      list.reduce((n, x) => n + x[0], 0),
      list
        .sort((a, b) => b[0] - a[0])
        .flatMap((x) => x[1])
        .join(" "),
    );
  db.exec("COMMIT; VACUUM");
  db.close();
  return found.size;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const from = "node_modules/wordnet-db/",
    out = "release/thesaurus/";
  mkdirSync(out, { recursive: true });
  const count = makeThesaurus(from + "dict", out + "words.sqlite");
  copyFileSync(from + "LICENSE", out + "license.txt");
  const { size } = statSync(out + "words.sqlite");
  console.log(
    `Prepared a thesaurus of ${count} words, ${Math.round(size / 1e6)} MB.`,
  );
}
