import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { footnoteOf, notesOf, noteWords } from "./footnote";
import { t } from "./i18n";
import { notify } from "./ui";

// Undo takes back what someone wrote here, from its beginning to its end.
// Others can have written in between since. Their words must not go with it,
// so an Undo or Redo that would remove some is not made. A shared draft needs
// none of this: its Undo only knows what was written here.

type Range = { from: number; to: number };
type Others = {
  /** Where the text came from others, in order. */
  ranges: readonly Range[];
  /** Words that others added to a footnote, by its id. */
  notes: ReadonlyMap<string, ReadonlySet<string>>;
};
const key = new PluginKey<Others>("othersWords");
/** Marks a change that shows what others wrote. */
export const byOthers = (tr: Transaction) => tr.setMeta(key, true);

const letters = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu;
const wordsOf = (text: string) => text.toLowerCase().match(letters) ?? [];

/** The whole words in a range, and its pictures. Not a corrected letter. */
function inside(doc: PMNode, { from, to }: Range) {
  const found: string[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "figure" && pos >= from) found.push("\ufffc");
    if (!node.isTextblock) return true;
    const text = node.textBetween(0, node.content.size, "", "\ufffc");
    for (const { 0: word, index } of text.toLowerCase().matchAll(letters)) {
      const at = pos + 1 + index;
      if (at >= from && at + word.length <= to) found.push(word);
    }
    return false;
  });
  return found;
}

/** Goes through the changes of a transaction, one by one. */
function follow(
  tr: Transaction,
  ranges: readonly Range[],
  visit: (change: {
    before: PMNode;
    after: PMNode;
    old: Range;
    now: Range;
    gone: Range[];
  }) => Range | undefined,
) {
  tr.mapping.maps.forEach((map, i) => {
    const before = tr.docs[i],
      after = tr.docs[i + 1] ?? tr.doc;
    const added: Range[] = [];
    let kept = [...ranges];
    map.forEach((from, to, newFrom, newTo) => {
      const gone: Range[] = [];
      kept = kept.flatMap((r) => {
        if (r.to <= from || r.from >= to)
          // Someone can write in the middle of what others wrote.
          return from === to && r.from < from && from < r.to
            ? [
                { from: r.from, to: from },
                { from, to: r.to },
              ]
            : [r];
        gone.push({ from: Math.max(r.from, from), to: Math.min(r.to, to) });
        return [
          { from: r.from, to: from },
          { from: to, to: r.to },
        ].filter((x) => x.from < x.to);
      });
      const more = visit({
        before,
        after,
        old: { from, to },
        now: { from: newFrom, to: newTo },
        gone,
      });
      if (more) added.push(more);
    });
    ranges = [
      ...kept.map((r) => ({ from: map.map(r.from, 1), to: map.map(r.to, -1) })),
      ...added,
    ]
      .filter((r) => r.from < r.to)
      .sort((a, b) => a.from - b.from)
      .reduce<Range[]>((list, r) => {
        const last = list.at(-1);
        if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
        else list.push({ ...r });
        return list;
      }, []);
  });
  return ranges;
}

const noteTexts = (doc: PMNode) =>
  new Map(
    notesOf(doc).map(({ node }) => {
      const { id, html } = footnoteOf(node);
      return [id, html];
    }),
  );
/** Adds the words that others put into footnotes. */
function withNotes(known: Others["notes"], before: PMNode, after: PMNode) {
  const old = noteTexts(before);
  let notes: Map<string, ReadonlySet<string>> | undefined;
  for (const [id, html] of noteTexts(after)) {
    if (html === old.get(id)) continue;
    const had = new Set(
      wordsOf(noteWords(after.type.schema, old.get(id) ?? "")),
    );
    const more = wordsOf(noteWords(after.type.schema, html)).filter(
      (word) => !had.has(word),
    );
    if (!more.length) continue;
    notes ??= new Map(known);
    notes.set(id, new Set([...(known.get(id) ?? []), ...more]));
  }
  return notes ?? known;
}
/** Whether a footnote loses words of others. */
function robbed({ notes }: Others, before: PMNode, after: PMNode) {
  if (!notes.size) return false;
  const old = noteTexts(before),
    now = noteTexts(after);
  return [...notes].some(([id, words]) => {
    const html = old.get(id);
    if (html === undefined || html === now.get(id)) return false;
    const left = new Set(
      wordsOf(noteWords(after.type.schema, now.get(id) ?? "")),
    );
    return wordsOf(noteWords(before.type.schema, html)).some(
      (word) => words.has(word) && !left.has(word),
    );
  });
}
/** Whether a transaction removes words of others from the text. */
function removes(tr: Transaction, { ranges }: Others) {
  if (!ranges.length) return false;
  const lost: string[] = [],
    back = new Set<string>();
  follow(tr, ranges, ({ before, after, now, gone }) => {
    for (const range of gone) lost.push(...inside(before, range));
    // A paragraph that moves is removed and added.
    for (const word of inside(after, now)) back.add(word);
    return undefined;
  });
  return lost.some((word) => !back.has(word));
}

const undoing = (tr: Transaction): { redo: boolean } | undefined =>
  tr.getMeta("history$");
const refused = () =>
  notify(
    t(
      "This would also remove what someone else wrote here. Change your own words by hand instead.",
    ),
    { seconds: 8 },
  );

export const OthersWords = Extension.create({
  name: "othersWords",
  addProseMirrorPlugins: () => [
    new Plugin<Others>({
      key,
      state: {
        init: () => ({ ranges: [], notes: new Map() }),
        apply(tr, value) {
          if (!tr.docChanged) return value;
          const others = !!tr.getMeta(key);
          if (!others && !value.ranges.length) return value;
          const ranges = follow(
            tr,
            value.ranges,
            ({ before, after, old, now }) => {
              if (!others) return;
              const text = (doc: PMNode, { from, to }: Range) =>
                doc.textBetween(from, to, "\n", "\ufffc");
              // The same words with another format are nobody else's.
              return text(before, old) === text(after, now) ? undefined : now;
            },
          );
          return {
            ranges,
            notes: others
              ? withNotes(value.notes, tr.before, tr.doc)
              : value.notes,
          };
        },
      },
      filterTransaction(tr: Transaction, state: EditorState) {
        if (!tr.docChanged || !undoing(tr)) return true;
        const others = key.getState(state)!;
        if (!removes(tr, others) && !robbed(others, tr.before, tr.doc))
          return true;
        // Not while the editor is at work.
        queueMicrotask(refused);
        return false;
      },
    }),
  ],
});
