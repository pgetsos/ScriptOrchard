// Looks words up in the thesaurus that a build makes from WordNet. SQLite reads
// the few pages it needs from the file, so none of it stays in memory.
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  inflect,
  readings,
  wordKinds,
  type Form,
  type WordKind,
} from "./wordForms.ts";

const built = new URL("../release/thesaurus/", import.meta.url);
/** Enough to choose from. "break" alone has 75 meanings. */
const most = { meanings: 24, words: 80 };

export const relations = [
  "synonyms",
  "similar",
  "opposite",
  "broader",
  "narrower",
] as const;
export type Relation = (typeof relations)[number];
export type Meaning = {
  kind: WordKind;
  /** A short definition. */
  about: string;
  /** The word this is a meaning of, where the text has another form of it. */
  base?: string;
  lists: { relation: Relation; words: string[] }[];
};
type Links = Partial<
  Record<"similar" | "broader" | "narrower", number[]> & {
    /** A word of this meaning, and its opposite. */
    opposite: [string, string][];
  }
>;

export function thesaurus(folder = fileURLToPath(built)) {
  const file = folder + "/words.sqlite";
  function open() {
    if (!existsSync(file)) return;
    const db = new DatabaseSync(file, { readOnly: true });
    return {
      db,
      word: db.prepare("SELECT uses,meanings FROM words WHERE word=?"),
      meaning: db.prepare(
        "SELECT kind,about,words,links FROM meanings WHERE id=?",
      ),
    };
  }
  let opened: ReturnType<typeof open>;
  return {
    /** The meanings of a word, or nothing if this build has no thesaurus. */
    find(asked: string): Meaning[] | undefined {
      opened ??= open();
      if (!opened) return;
      const { word, meaning } = opened;
      const text = asked
        .normalize("NFC")
        .toLowerCase()
        .replaceAll("’", "'")
        .trim()
        .replace(/\s+/g, " ");
      const wordsOf = (id: number) =>
        String(meaning.get(id)?.words ?? "").split("|");
      const found: Meaning[] = [];
      // "Stopping" is a form of "stop" before it is anything else.
      const known = readings(text)
        .flatMap((x) => {
          const row = word.get(x.base);
          return row ? [{ ...x, uses: Number(row.uses), row }] : [];
        })
        .sort((a, b) => b.uses - a.uses);
      for (const { base, kind, form, row } of known) {
        for (const id of String(row.meanings).split(" ")) {
          if (found.length >= most.meanings) return found;
          const row = meaning.get(Number(id))!;
          const own = wordKinds[Number(row.kind)];
          // "Better" is no form of the noun "good".
          if (kind && own !== kind) continue;
          const links: Links = row.links ? JSON.parse(String(row.links)) : {};
          const seen = new Set([base, text]);
          const pick = (list: string[]) => {
            const words: string[] = [];
            for (const one of list)
              for (const x of one === base ? [] : forms(one, form)) {
                if (seen.has(x) || words.length >= most.words) continue;
                seen.add(x);
                words.push(x);
              }
            return words;
          };
          const linked = (ids: number[] = []) => pick(ids.flatMap(wordsOf));
          const opposite = (links.opposite ?? [])
            .toSorted(([a], [b]) => Number(b === base) - Number(a === base))
            .map(([, x]) => x);
          const lists = {
            synonyms: pick(String(row.words).split("|")),
            opposite: pick(opposite),
            similar: linked(links.similar),
            broader: linked(links.broader),
            narrower: linked(links.narrower),
          };
          const full = relations
            .map((relation) => ({ relation, words: lists[relation] }))
            .filter((x) => x.words.length);
          if (full.length)
            found.push({
              kind: own,
              about: String(row.about),
              ...(base === text ? {} : { base }),
              lists: full,
            });
        }
      }
      return found;
    },
    licence: () =>
      existsSync(file) ? readFileSync(folder + "/license.txt", "utf8") : "",
    close() {
      opened?.db.close();
      opened = undefined;
    },
  };
}
/** "Walked" can be "ran" or, after "had", "run". Both are offered. */
const forms = (word: string, form: Form) =>
  form === "past"
    ? [inflect(word, "past"), inflect(word, "participle")]
    : [inflect(word, form)];
