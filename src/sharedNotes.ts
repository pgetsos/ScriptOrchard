import type { Editor } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import * as Y from "yjs";
import {
  footnoteOf,
  noteBeingWritten,
  noteHtml,
  notesOf,
  noteText,
  noteWords,
  sharedNotes,
  writeNote,
} from "./footnote";
import { hold, rewrite } from "./sharedText";

// In the document a footnote is one piece, so of two people who write in it at
// the same time only one would keep the letters. In a shared draft the text of
// each note is therefore a shared text as well, and the piece follows it.

const typed = "a footnote",
  filled = "a new footnote";
/** Keeps the footnotes of a shared draft together. Returns how to stop. */
export function shareNotes(editor: Editor, doc: Y.Doc) {
  const { schema } = editor;
  const shared = (note: string) => doc.getText("note-" + note);
  const htmlOf = (note: string) =>
    noteHtml(schema, noteText(schema, shared(note).toString()));
  const undo: Y.UndoManager | undefined = (editor.state as any)["y-undo$"]
    ?.undoManager;
  undo?.addTrackedOrigin(typed);

  /** Puts back a note that Undo removed although others wrote in it. */
  function putBack(before: PMNode) {
    const there = new Set(
      notesOf(editor.state.doc).map((x) => footnoteOf(x.node).id),
    );
    for (const { node } of notesOf(before)) {
      const { id } = footnoteOf(node);
      if (there.has(id) || !noteWords(schema, htmlOf(id)).trim()) continue;
      const { doc: now, tr } = editor.state;
      const at = now.content.findDiffStart(before.content);
      if (at === null || !now.resolve(at).parent.inlineContent) continue;
      const note = node.type.create({ id, html: htmlOf(id) }, null, node.marks);
      editor.view.dispatch(tr.insert(at, note).setMeta("addToHistory", false));
    }
  }
  function changed({ transaction }: { transaction: Transaction }) {
    if (!transaction.docChanged) return;
    if (isChangeOrigin(transaction)) {
      if (transaction.getMeta("y-sync$").isUndoRedoOperation)
        putBack(transaction.before);
      return;
    }
    const known = new Map(
      notesOf(transaction.before).map(({ node }) => {
        const { id, html } = footnoteOf(node);
        return [id, html];
      }),
    );
    const card = noteBeingWritten.get(editor)?.state;
    const behind = card && card.doc.content.size - card.selection.to;
    for (const { node } of notesOf(editor.state.doc)) {
      const { id, html } = footnoteOf(node),
        text = shared(id);
      if (html === known.get(id) || html === htmlOf(id)) continue;
      const own = known.has(id);
      if (own) undo?.addToScope(text);
      doc.transact(() => rewrite(text, html, behind), own ? typed : filled);
    }
  }
  /** Shows what others wrote, and what is left after an Undo. */
  function arrived({ local, origin }: Y.Transaction) {
    if ((local && !(origin instanceof Y.UndoManager)) || editor.isDestroyed)
      return;
    // Showing it ends the group of letters that one Undo takes back, although
    // the writer here never paused.
    const typedAt = undo?.lastChange;
    for (const { node } of notesOf(editor.state.doc)) {
      const { id, html } = footnoteOf(node);
      // A note can arrive before its text.
      if (!shared(id).length) continue;
      const now = htmlOf(id);
      if (now !== html) writeNote(editor, id, now, true);
    }
    if (undo && typedAt !== undefined) undo.lastChange = typedAt;
  }
  sharedNotes.set(editor, {
    html: (note) => (shared(note).length ? htmlOf(note) : undefined),
    hold: (note, pos) => hold(shared(note), pos),
  });
  // Before any card is open, which reads the shared text after this.
  editor.on("transaction", changed);
  doc.on("afterTransaction", arrived);
  return () => {
    sharedNotes.delete(editor);
    editor.off("transaction", changed);
    doc.off("afterTransaction", arrived);
  };
}
