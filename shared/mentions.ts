import type { Entry } from "./schema.ts";

// Finds which Codex entries a text names, in one pass over its words however
// many names there are. A name counts where it stands alone, with no letter or
// digit right before or after it. Case does not matter, but accents do.

type Named = Pick<Entry, "id" | "title" | "aliases">;
/** One word or sign of a name, with the entries whose name ends here. */
type Step = { ids: string[]; next: Map<string, Step> };

// Letters that are the same regardless of case although their lower case
// differs, such as σ and ς (CaseFolding.txt of Unicode, status C and S).
const folds = new Map(
  (
    "17f:73 b5:3bc 345:3b9 1fbe:3b9 1fd3:390 3d0:3b2 3f5:3b5 3d1:3b8 3f0:3ba " +
    "3d6:3c0 3f1:3c1 3c2:3c3 3d5:3c6 1fe3:3b0 1c80:432 1c81:434 1c82:43e " +
    "1c83:441 1c84:442 1c85:442 1c86:44a 1c87:463 1c88:a64b 1e9b:1e61 fb06:fb05"
  )
    .split(" ")
    .map((pair) =>
      pair.split(":").map((code) => String.fromCodePoint(parseInt(code, 16))),
    ) as [string, string][],
);
const odd = RegExp("[" + [...folds.keys()].join("") + "]", "gu");
/** Text for comparing without case, as the `iu` flags of a pattern do. */
export const foldCase = (text: string) =>
  // The lower case of İ has two characters, so it only equals itself.
  text
    .split("İ")
    .map((x) => x.toLowerCase())
    .join("İ")
    .replace(odd, (x) => folds.get(x)!);

/** Words, and every other character by itself. */
const pieces = (text: string) =>
  foldCase(text).match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]/gu) ?? [];
const isWord = (piece = "") => /^[\p{L}\p{N}]/u.test(piece);

function plant(entries: readonly Named[]) {
  const root: Step = { ids: [], next: new Map() };
  for (const e of entries)
    for (const name of [e.title, ...e.aliases]) {
      if (!name.trim()) continue;
      let at = root;
      for (const piece of pieces(name)) {
        let step = at.next.get(piece);
        if (!step) at.next.set(piece, (step = { ids: [], next: new Map() }));
        at = step;
      }
      at.ids.push(e.id);
    }
  return root;
}
const planted = new WeakMap<readonly Named[], { key: string; root: Step }>();
/** The names of these entries, prepared once until one of them changes. */
function rootOf(entries: readonly Named[]) {
  const key = JSON.stringify(entries.map((e) => [e.id, e.title, e.aliases]));
  let known = planted.get(entries);
  if (known?.key !== key)
    planted.set(entries, (known = { key, root: plant(entries) }));
  return known.root;
}

/** The ids of the entries that a text names by title or alias. */
export function mentioned(entries: readonly Named[], text: string) {
  const found = new Set<string>();
  const root = rootOf(entries);
  if (!root.next.size) return found;
  const list = pieces(text);
  for (let i = 0; i < list.length; i++) {
    let at = root.next.get(list[i]);
    if (!at || (!isWord(list[i]) && isWord(list[i - 1]))) continue;
    for (let j = i; at; at = at.next.get(list[++j]))
      if (at.ids.length && (isWord(list[j]) || !isWord(list[j + 1])))
        for (const id of at.ids) found.add(id);
  }
  return found;
}
