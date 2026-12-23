import "./figures.css";
import type { Editor } from "@tiptap/core";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useState,
  type MouseEvent,
} from "react";
import { flushSync } from "react-dom";
import type { FootnoteCard as Card } from "./FootnoteCard";
import { activeFigure, askPicture, removePicture } from "./figure";
import { askFiles, type Files } from "./figurePaste";
import { pressed } from "./desk";
import { ownText } from "./direction";
import { addFootnote, askNote, earlyText, isComposing } from "./footnote";
import { nativeSpelling } from "./proofMarks";
import { notify } from "./ui";
import { askSynonyms, openSynonyms, wordAt, type WordAt } from "./wordAt";
import { t } from "./i18n";

// Tools for pictures, footnotes and words. Each is loaded when someone needs it.

const dialog = () =>
  import("./PictureDialog").then((m) => ({ default: m.PictureDialog }));
const PictureDialog = lazy(dialog);
const thesaurus = () =>
  import("./Thesaurus").then((m) => ({ default: m.Thesaurus }));
const Thesaurus = lazy(thesaurus);
const wordMenu = () =>
  import("./WordMenu").then((m) => ({ default: m.WordMenu }));
const WordMenu = lazy(wordMenu);
let FootnoteCard: typeof Card | undefined;
const loadCard = () =>
  import("./FootnoteCard").then((m) => void (FootnoteCard = m.FootnoteCard));
const unavailable = () =>
  notify(t("This part of the workspace could not be loaded. Try again."), {
    tone: "error",
  });

export function TextTools({
  editor,
  language = "",
}: {
  editor: Editor;
  /** Of the text, as a BCP 47 tag. */
  language?: string;
}) {
  const [picture, showPicture] = useState<number>(),
    [note, showNote] = useState(""),
    [word, lookUp] = useState<WordAt>(),
    [menu, showMenu] = useState<WordAt>();
  const own = ownText({ language });
  const english = !language || /^en\b/i.test(language);
  /** The word that a right click or the menu key is about, if it is ours. */
  const clicked = useEffectEvent((e: PointerEvent | globalThis.MouseEvent) => {
    const { state, view } = editor,
      { empty, from, to } = state.selection;
    // The browser's own menu has its corrections, and Copy for a selection. A
    // finding of the proofreader has a menu already.
    if (
      e.defaultPrevented ||
      e.shiftKey ||
      !english ||
      !editor.isEditable ||
      ("pointerType" in e && e.pointerType === "touch") ||
      nativeSpelling(state)
    )
      return;
    const pos =
      e.button === 2
        ? view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos
        : state.selection.head;
    if (pos === undefined || (!empty && pos >= from && pos <= to)) return;
    return wordAt(state, pos);
  });
  const add = useEffectEvent(({ files, at }: Files) => {
    import("./pictures").then(
      (m) => m.addPictures(editor, files, at),
      unavailable,
    );
  });
  useEffect(() => {
    if (editor.isDestroyed) return;
    const { dom } = editor.view;
    const on = {
      [askFiles]: (e: Event) => add((e as CustomEvent<Files>).detail),
      [askPicture]: (e: Event) => {
        const { detail } = e as CustomEvent<number>;
        dialog().then(() => showPicture(detail), unavailable);
      },
      [askNote]: (e: Event) => {
        const { detail } = e as CustomEvent<string>;
        // At once, so that the next key already belongs to the note.
        if (FootnoteCard) return flushSync(() => showNote(detail));
        loadCard().then(
          () => showNote(detail),
          () => {
            // Without the card, what was typed for it goes into the text.
            const text = earlyText(editor.view);
            const { tr, selection } = editor.state;
            if (text) editor.view.dispatch(tr.insertText(text, selection.to));
            unavailable();
          },
        );
      },
      [askSynonyms]: (e: Event) => {
        const { detail } = e as CustomEvent<WordAt>;
        thesaurus().then(() => lookUp(detail), unavailable);
      },
      contextmenu: (e: Event) => {
        const word = clicked(e as PointerEvent);
        if (!word) return;
        e.preventDefault();
        wordMenu().then(() => showMenu(word), unavailable);
      },
    };
    const key = (e: KeyboardEvent) => {
      const note = pressed(e, "footnote");
      if (!note && !pressed(e, "synonyms")) return;
      e.preventDefault();
      e.stopPropagation();
      if (note) addFootnote(editor);
      else if (!isComposing(editor)) openSynonyms(editor);
    };
    for (const [name, run] of Object.entries(on))
      dom.addEventListener(name, run);
    // Whoever writes may want a note, and shouldn't wait for the card then.
    const ahead = () => void loadCard().catch(() => {});
    dom.addEventListener("focus", ahead, { once: true });
    dom.addEventListener("keydown", key, true);
    return () => {
      dom.removeEventListener("keydown", key, true);
      for (const [name, run] of Object.entries(on))
        dom.removeEventListener(name, run);
    };
  }, [editor]);
  const figure = editor.isEditable ? activeFigure(editor.state) : undefined;
  return (
    <>
      {figure && editor.state.selection.$from.depth < 3 && (
        <PictureBar editor={editor} pos={figure.pos} open={showPicture} />
      )}
      <Suspense fallback={null}>
        {picture !== undefined && (
          <PictureDialog
            editor={editor}
            at={picture}
            own={own}
            close={() => showPicture(undefined)}
          />
        )}
        {note && FootnoteCard && (
          <FootnoteCard
            key={note}
            editor={editor}
            note={note}
            open={showNote}
            own={own}
            close={() => showNote("")}
          />
        )}
        {menu && (
          <WordMenu
            editor={editor}
            word={menu}
            synonyms={() => lookUp(menu)}
            close={() => showMenu(undefined)}
          />
        )}
        {word && (
          <Thesaurus
            key={word.from + word.text}
            editor={editor}
            word={word}
            foreign={!english}
            close={() => lookUp(undefined)}
          />
        )}
      </Suspense>
    </>
  );
}

function PictureBar({
  editor,
  pos,
  open,
}: {
  editor: Editor;
  pos: number;
  open: (pos: number) => void;
}) {
  // Pressing a button leaves the caret where it is.
  const press = (run: () => void) => ({
    onMouseDown: (e: MouseEvent) => e.preventDefault(),
    onClick: run,
  });
  return (
    <div className="selection-bar" role="group" aria-label={t("Picture")}>
      <button {...press(() => open(pos))}>{t("Picture options")}</button>
      <button {...press(() => removePicture(editor, pos))}>
        {t("Remove picture")}
      </button>
    </div>
  );
}
