import type { Editor } from "@tiptap/core";
import { baseKeymap, toggleMark } from "@tiptap/pm/commands";
import { closeHistory } from "@tiptap/pm/history";
import {
  ellipsis,
  emDash,
  inputRules,
  smartQuotes,
} from "@tiptap/pm/inputrules";
import { keymap } from "@tiptap/pm/keymap";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import {
  EditorState,
  TextSelection,
  type Command,
  type Transaction,
} from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { Bold, ChevronDown, ChevronUp, Italic, X } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useCardPlace } from "./cardPlace";
import type { OwnText } from "./direction";
import {
  earlyText,
  findNote,
  footnoteOf,
  isFootnote,
  noteBeingWritten,
  noteHtml,
  notesOf,
  noteText,
  removeNote,
  sharedNotes,
  writeNote,
} from "./footnote";
import { changeTo } from "./showText";
import { notify } from "./ui";
import { t } from "./i18n";

// i18n: label
const styles = [
  { name: "bold", label: "Bold", Icon: Bold },
  { name: "italic", label: "Italic", Icon: Italic },
] as const;

/** Any pasted text as one note: paragraphs become lines. */
function oneNote({ content }: Slice) {
  const nodes: PMNode[] = [];
  const add = (parent: Fragment) =>
    parent.forEach((node) => {
      const { schema } = node.type;
      if (node.isText || node.type.name === "hardBreak") nodes.push(node);
      else if (isFootnote(node)) {
        // A note has no notes of its own, so the words go into brackets.
        nodes.push(schema.text(" ["));
        add(noteText(schema, footnoteOf(node).html).content);
        nodes.push(schema.text("]"));
      } else {
        if (node.isTextblock && node.childCount && nodes.length)
          nodes.push(schema.nodes.hardBreak.create());
        add(node.content);
      }
    });
  add(content);
  return new Slice(Fragment.fromArray(nodes), 0, 0);
}
const newLine: Command = (state, dispatch) => {
  dispatch?.(
    state.tr
      .replaceSelectionWith(state.schema.nodes.hardBreak.create())
      .scrollIntoView(),
  );
  return true;
};

/**
 * The text of one footnote, next to its number. What someone writes goes into
 * the scene at once, so undo, saving and the other writers see one text.
 */
export function FootnoteCard({
  editor,
  note,
  open,
  own,
  close,
}: {
  editor: Editor;
  note: string;
  /** Shows another note. */
  open: (note: string) => void;
  /** The language and direction of the project's own words. */
  own: OwnText;
  close: () => void;
}) {
  const card = useRef<HTMLElement>(null),
    box = useRef<HTMLDivElement>(null),
    view = useRef<EditorView>(null),
    /** The two ends of the selection in a note that others write in too. */
    held = useRef<(() => number)[]>(undefined);
  const [shown, showMarks] = useState({ bold: false, italic: false });
  const { schema } = editor;
  const notes = notesOf(editor.state.doc);
  const index = notes.findIndex((x) => footnoteOf(x.node).id === note);
  const found = index < 0 ? undefined : notes[index];
  const html = found && footnoteOf(found.node).html;
  const mark = found && editor.view.nodeDOM(found.pos);
  const number =
    mark instanceof HTMLElement ? mark.textContent : String(index + 1);

  /** Closes the card. `back` returns to the text, behind the number. */
  function leave(back: boolean) {
    const last = findNote(editor.state.doc, note);
    if (last && back) {
      const { tr } = editor.state;
      editor.view.dispatch(
        tr.setSelection(TextSelection.create(tr.doc, last.pos + 1)),
      );
    }
    close();
    if (back) editor.view.focus();
  }
  const done = useEffectEvent(leave);
  const dispatch = useEffectEvent((next: EditorState, changed: boolean) => {
    const { bold, italic } = schema.marks,
      { $from, from, to, empty } = next.selection;
    const on = (type: typeof bold) =>
      empty
        ? !!type.isInSet(next.storedMarks ?? $from.marks())
        : next.doc.rangeHasMark(from, to, type);
    showMarks({ bold: on(bold), italic: on(italic) });
    if (changed) writeNote(editor, note, noteHtml(schema, next.doc));
  });
  const main = useEffectEvent((name: "undo" | "redo") => {
    editor.commands[name]();
    return true;
  });
  const editable = editor.isEditable;
  // Before the text, which can't have the focus while the card is hidden.
  useLayoutEffect(() => card.current?.showPopover?.(), []);
  useLayoutEffect(() => {
    const at = findNote(editor.state.doc, note),
      { marks } = schema;
    const typed = earlyText(editor.view);
    if (!at || !box.current) return;
    // Undo takes back the writing of the note before anything else.
    if (editable)
      editor.view.dispatch(
        closeHistory(editor.state.tr).setMeta("addToHistory", false),
      );
    const inner: EditorView = new EditorView(
      { mount: box.current },
      {
        state: EditorState.create({
          doc: noteText(schema, footnoteOf(at.node).html),
          plugins: [
            inputRules({ rules: [...smartQuotes, ellipsis, emDash] }),
            keymap({
              "Mod-z": () => main("undo"),
              "Mod-y": () => main("redo"),
              "Mod-Shift-z": () => main("redo"),
              "Mod-b": toggleMark(marks.bold),
              "Mod-i": toggleMark(marks.italic),
              "Mod-u": toggleMark(marks.underline),
              Enter: newLine,
              "Shift-Enter": newLine,
              "Mod-Enter": () => (done(true), true),
            }),
            keymap(baseKeymap),
          ],
        }),
        editable: () => editable,
        transformPasted: oneNote,
        dispatchTransaction(tr) {
          const next = inner.state.apply(tr);
          inner.updateState(next);
          dispatch(next, tr.docChanged && !tr.getMeta("shown"));
          const { anchor, head } = next.selection,
            shared = sharedNotes.get(editor);
          held.current =
            shared && [anchor, head].map((pos) => shared.hold(note, pos));
        },
      },
    );
    view.current = inner;
    noteBeingWritten.set(editor, inner);
    const { doc, tr } = inner.state;
    if (editable) {
      tr.setSelection(TextSelection.atEnd(doc));
      inner.dispatch(typed ? tr.insertText(typed) : tr);
      inner.focus();
    } else card.current?.focus({ preventScroll: true });
    return () => {
      noteBeingWritten.delete(editor);
      view.current = null;
      inner.destroy();
      if (editor.isDestroyed || !editable) return;
      const last = findNote(editor.state.doc, note);
      if (!last || footnoteOf(last.node).html.trim()) return;
      removeNote(editor, note);
      notify(t("The empty footnote was removed."));
    };
  }, [editor, note, editable, schema]);

  // Undo and other writers change the note while it is open.
  // At once, or the next letter typed here would be all that is left of it.
  useEffect(() => {
    const follow = (by?: { transaction: Transaction }) => {
      const inner = view.current,
        now = findNote(editor.state.doc, note);
      if (!now) return done(false);
      const html =
        sharedNotes.get(editor)?.html(note) ?? footnoteOf(now.node).html;
      if (!inner || noteHtml(schema, inner.state.doc) === html) return;
      const tr = changeTo(inner.state, noteText(schema, html));
      if (!tr.docChanged) return;
      const undone =
        by?.transaction.getMeta("history$") ??
        by?.transaction.getMeta("y-sync$")?.isUndoRedoOperation;
      // What others write at the caret stays behind it, or the letters of two
      // people who write in the same place would mix.
      if (!undone) {
        const { anchor, head } = inner.state.selection,
          [from, to] = held.current ?? [];
        const at = (pos: number, now?: () => number) =>
          Math.min(now?.() ?? tr.mapping.map(pos, -1), tr.doc.content.size);
        tr.setSelection(
          TextSelection.create(tr.doc, at(anchor, from), at(head, to)),
        );
      }
      inner.dispatch(tr.setMeta("shown", true));
    };
    follow();
    editor.on("transaction", follow);
    return () => void editor.off("transaction", follow);
  }, [editor, note, schema]);
  // Someone who goes on in the text is done here.
  useEffect(() => {
    const away = () => done(false);
    editor.on("focus", away);
    return () => void editor.off("focus", away);
  }, [editor]);

  useCardPlace(
    card,
    () => {
      const at = findNote(editor.state.doc, note);
      return at && !editor.isDestroyed
        ? editor.view.coordsAtPos(at.pos, 1)
        : undefined;
    },
    () => leave(true),
  );

  const go = (by: number) => {
    const next = notes.at((index + by + notes.length) % notes.length);
    if (next) open(footnoteOf(next.node).id);
  };
  const format = (name: "bold" | "italic") => {
    const inner = view.current;
    if (!inner) return;
    toggleMark(schema.marks[name])(inner.state, inner.dispatch);
    inner.focus();
  };
  const title = t("Footnote {n}", { n: number ?? "" });
  return (
    <section
      ref={card}
      className="footnote-card"
      role="dialog"
      aria-label={title}
      popover="manual"
      tabIndex={-1}
    >
      <div className="footnote-head">
        <strong>{title}</strong>
        {editable &&
          styles.map(({ name, label, Icon }) => (
            <button
              key={name}
              className="icon"
              title={t(label)}
              aria-label={t(label)}
              aria-pressed={shown[name]}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format(name)}
            >
              <Icon />
            </button>
          ))}
        <div className="grow" />
        {notes.length > 1 && (
          <>
            <button
              className="icon"
              title={t("Previous footnote")}
              aria-label={t("Previous footnote")}
              onClick={() => go(-1)}
            >
              <ChevronUp />
            </button>
            <button
              className="icon"
              title={t("Next footnote")}
              aria-label={t("Next footnote")}
              onClick={() => go(1)}
            >
              <ChevronDown />
            </button>
          </>
        )}
        <button
          className="icon"
          title={t("Close footnote")}
          aria-label={t("Close footnote")}
          onClick={() => leave(true)}
        >
          <X />
        </button>
      </div>
      <div
        ref={box}
        className={"footnote-text" + (html ? "" : " is-blank")}
        {...own}
        role="textbox"
        aria-multiline="true"
        aria-readonly={!editable}
        aria-label={t("Footnote {n} text", { n: number ?? "" })}
        data-placeholder={t("Write the footnote")}
      />
      {editable && (
        <div className="footnote-foot">
          <button
            className="danger"
            onClick={() => {
              removeNote(editor, note);
              close();
              editor.view.focus();
            }}
          >
            {t("Remove")}
          </button>
          <button className="primary" onClick={() => leave(true)}>
            {t("Done")}
          </button>
        </div>
      )}
    </section>
  );
}
