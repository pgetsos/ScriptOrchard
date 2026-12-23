import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";

export type WordAt = { from: number; to: number; text: string };
const letter = /[\p{L}\p{M}\p{N}]/u,
  // Within a word, as in "o’clock" and "well-known".
  joint = /['’-]/;
/** A phrase can be looked up as well, up to this many words. */
const phrase = /^\S+(?: \S+){0,3}$/;

/** The word around a place in the text, or the few words that are selected. */
export function wordAt(
  { doc, selection }: EditorState,
  pos?: number,
): WordAt | undefined {
  const { from, to, empty } = selection;
  if (pos === undefined && !empty) {
    if (!selection.$from.sameParent(selection.$to)) return;
    const text = doc.textBetween(from, to, "\n", "\ufffc"),
      start = text.length - text.trimStart().length,
      inner = text.trim();
    if (inner.length > 60 || !phrase.test(inner) || inner.includes("\ufffc"))
      return;
    return letter.test(inner)
      ? { from: from + start, to: from + start + inner.length, text: inner }
      : undefined;
  }
  const $pos = doc.resolve(pos ?? from),
    { parent, parentOffset: at } = $pos;
  if (!parent.isTextblock) return;
  // Footnotes and line breaks take one place, as one sign does here.
  const text = parent.textBetween(0, parent.content.size, "", "\ufffc");
  const part = (i: number): boolean =>
    letter.test(text[i] ?? "") ||
    (joint.test(text[i] ?? "") &&
      letter.test(text[i - 1] ?? "") &&
      letter.test(text[i + 1] ?? ""));
  let start = at,
    end = at;
  while (start > 0 && part(start - 1)) start--;
  while (end < text.length && part(end)) end++;
  // "Anna’s" is about "Anna".
  const word = text.slice(start, end).replace(/['’]s$/i, "");
  return word
    ? {
        from: $pos.start() + start,
        to: $pos.start() + start + word.length,
        text: word,
      }
    : undefined;
}

/** Asks for the thesaurus. TextTools loads and shows it. */
export const askSynonyms = "orchard-synonyms";
export function openSynonyms(editor: Editor, word = wordAt(editor.state)) {
  if (!editor.isEditable) return;
  const { to } = editor.state.selection;
  const detail: WordAt = word ?? { from: to, to, text: "" };
  editor.view.dom.dispatchEvent(new CustomEvent(askSynonyms, { detail }));
}

/** A word with the capitals of the one it replaces. */
export function likeWritten(original: string, word: string) {
  const letters = original.replace(/[^\p{L}]/gu, "");
  if (
    letters.length > 1 &&
    letters === letters.toUpperCase() &&
    letters !== letters.toLowerCase()
  )
    return word.toUpperCase();
  const first = letters.charAt(0);
  return first && first !== first.toLowerCase()
    ? word.charAt(0).toUpperCase() + word.slice(1)
    : word;
}
