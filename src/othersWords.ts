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

type Range = {
  from: number;
  to: number;
  /** Someone here deleted it, and Undo brought it back. Redo may delete it. */
  back?: boolean;
};
type Others = {
  /** Where the text came from others, in order. */
  ranges: readonly Range[];
  /** Words that were deleted here, with the parts that came from others. */
  taken: ReadonlyMap<string, readonly Range[]>;
  /** Words that others added to a footnote, by its id. */
  notes: ReadonlyMap<string, ReadonlySet<string>>;
};
const key = new PluginKey<Others>("othersWords");
/** Marks a change that shows what others wrote. */
export const byOthers = (tr: Transaction) => tr.setMeta(key, true);

const letters = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu;
const wordsOf = (text: string) => text.toLowerCase().match(letters) ?? [];
/** Written without spaces, where each character can be a word. */
const dense =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

type Line = Range & { text: string };
/** What a range holds of each paragraph. A picture is one sign. */
function lines(doc: PMNode, { from, to }: Range) {
  const found: Line[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "figure" && pos >= from)
      found.push({ text: "\ufffc", from: pos, to: pos + node.nodeSize });
    if (!node.isTextblock) return true;
    const start = Math.max(from, pos + 1),
      end = Math.min(to, pos + 1 + node.content.size);
    if (start < end)
      found.push({
        text: node.textBetween(start - pos - 1, end - pos - 1, "", "\ufffc"),
        from: start,
        to: end,
      });
    return false;
  });
  return found;
}
/** A word or picture, and how far a range covers it. */
type Piece = Line & { word: string; start: number };
/**
 * The words in a range, and its pictures. Of a word that is only partly in it,
 * a letter or two are a correction, and don't make it theirs.
 */
function pieces(doc: PMNode, range: Range) {
  const found: Piece[] = [];
  for (const line of lines(doc, range)) {
    if (line.text === "\ufffc")
      found.push({ ...line, word: line.text, start: line.from });
    const { parent, parentOffset } = doc.resolve(line.from);
    const whole = parent.textBetween(0, parent.content.size, "", "\ufffc");
    for (const { 0: word, index } of whole.matchAll(letters)) {
      const from = Math.max(parentOffset, index),
        to = Math.min(parentOffset + line.text.length, index + word.length),
        text = whole.slice(from, to);
      if (from >= to) continue;
      if (text.length < 3 && text.length * 2 < word.length && !dense.test(text))
        continue;
      const at = line.from - parentOffset;
      found.push({
        text,
        from: at + from,
        to: at + to,
        word,
        start: at + index,
      });
    }
  }
  return found;
}

/** Finds deleted words of others in what Undo brought back. */
function returned(doc: PMNode, now: Range, taken: Others["taken"]) {
  if (!taken.size) return;
  return pieces(doc, now).flatMap(({ word, start, from, to }) =>
    (taken.get(word) ?? [])
      .map((part) => ({
        from: Math.max(from, start + part.from),
        to: Math.min(to, start + part.to),
        back: true,
      }))
      .filter((part) => part.from < part.to),
  );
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
  }) => Range[] | undefined,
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
                { ...r, to: from },
                { ...r, from },
              ]
            : [r];
        gone.push({
          ...r,
          from: Math.max(r.from, from),
          to: Math.min(r.to, to),
        });
        return [
          { ...r, to: from },
          { ...r, from: to },
        ].filter((x) => x.from < x.to);
      });
      const theirs = visit({
        before,
        after,
        old: { from, to },
        now: { from: newFrom, to: newTo },
        gone,
      });
      if (theirs) added.push(...theirs);
    });
    ranges = [
      ...kept.map((r) => ({
        ...r,
        from: map.map(r.from, 1),
        to: map.map(r.to, -1),
      })),
      ...added,
    ]
      .filter((r) => r.from < r.to)
      .sort((a, b) => a.from - b.from)
      .reduce<Range[]>((list, r) => {
        const last = list.at(-1);
        if (last && r.from <= last.to && !last.back === !r.back)
          last.to = Math.max(last.to, r.to);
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
const undoing = (tr: Transaction): { redo: boolean } | undefined =>
  tr.getMeta("history$");
/** Whether an Undo or Redo removes words of others from the text. */
function removes(tr: Transaction, { ranges }: Others) {
  if (!ranges.length) return false;
  const lost: string[] = [],
    back: string[] = [];
  follow(tr, ranges, ({ before, after, now, gone }) => {
    for (const range of gone)
      if (!range.back || !undoing(tr)?.redo)
        lost.push(...pieces(before, range).map((x) => x.text));
    // A paragraph that moves is removed and added.
    for (const { text } of lines(after, now)) back.push(text);
    return undefined;
  });
  return lost.some((text) => !back.some((line) => line.includes(text)));
}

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
        init: () => ({ ranges: [], taken: new Map(), notes: new Map() }),
        apply(tr, value) {
          if (!tr.docChanged) return value;
          const others = !!tr.getMeta(key);
          if (!others && !value.ranges.length && !value.taken.size)
            return value;
          let taken: Map<string, readonly Range[]> | undefined;
          const ranges = follow(
            tr,
            value.ranges,
            ({ before, after, old, now, gone }) => {
              if (!others) {
                for (const range of gone)
                  for (const x of pieces(before, range)) {
                    const from = x.from - x.start,
                      to = x.to - x.start,
                      parts = (taken ?? value.taken).get(x.word) ?? [];
                    if (parts.some((p) => p.from === from && p.to === to))
                      continue;
                    taken ??= new Map(value.taken);
                    taken.set(x.word, [...parts, { from, to }]);
                  }
                return undoing(tr) && returned(after, now, value.taken);
              }
              const text = (doc: PMNode, { from, to }: Range) =>
                doc.textBetween(from, to, "\n", "\ufffc");
              // The same words with another format are nobody else's.
              return text(before, old) === text(after, now) ? undefined : [now];
            },
          );
          return {
            ranges,
            taken: taken ?? value.taken,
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
