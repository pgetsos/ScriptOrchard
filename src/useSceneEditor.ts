import { createDocument, getHTMLFromFragment, type Editor } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import Typography from "@tiptap/extension-typography";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { outline, type Entry, type Scene } from "../shared/model";
import { htmlText } from "../shared/text";
import {
  annotations,
  directions,
  presence,
  references,
  writingGuides,
} from "./decorations";
import { languageDirection } from "./direction";
import { Figure, FigureCaption } from "./figure";
import { footnote, FootnoteText, isComposing } from "./footnote";
import { editorBody, keepSpaces, manuscriptLinks } from "./manuscript";
import { CodexLink } from "./Mentions";
import { wikiLinked } from "./names";
import { acceptedWords, ownWords, type Accepted } from "./ownWords";
import { byOthers, OthersWords } from "./othersWords";
import { RedoKeys } from "./redoKeys";
import { keepPictures } from "./pictureSource";
import { nativeSpelling } from "./proofMarks";
import { findScene, notesBefore, writeScene } from "./sceneText";
import { changeTo } from "./showText";
import { wroteWords } from "./sprintState";
import { useCursors, type Cursor, type Studio } from "./store";
import { notify } from "./ui";
import { t } from "./i18n";

/** What the editor draws, read through refs because its options never change. */
type Live = {
  screenplay: boolean;
  rtl: boolean;
  cursors: Cursor[];
  notes: Scene["comments"];
  accepted: Accepted;
  terms: Entry[];
  entries: Entry[];
  /** Footnotes in earlier scenes of the chapter. */
  footnotes: number;
};
/** The kinds of text and tools a scene can have. */
const extensions = (live: { current: Live }, open: (entry: string) => void) => [
  StarterKit.configure({ link: manuscriptLinks }),
  RedoKeys,
  OthersWords,
  TableKit,
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Highlight,
  CodexLink,
  Superscript,
  Subscript,
  Typography,
  Figure,
  FigureCaption,
  footnote(() => live.current.footnotes),
  FootnoteText,
  directions(() => (live.current.rtl ? "rtl" : "ltr")),
  writingGuides(() => live.current.screenplay),
  presence(() => live.current.cursors),
  annotations(() => live.current.notes),
  ownWords(() => live.current.accepted),
  references(
    () => live.current.terms,
    (entry) => {
      if (live.current.entries.some((e) => e.id === entry)) open(entry);
    },
  ),
];

/** Draws highlights, comments and cursors again after their data changed. */
function redraw(editor: Editor) {
  const view = editor.view as Editor["view"] & {
    domObserver?: { flush(): void };
  };
  // Browsers report a new selection a moment late. Read it first, or drawing
  // puts the previous one back and the next typed text lands there.
  view.domObserver?.flush();
  view.dispatch(view.state.tr);
}
/**
 * Shows another version of the text. `others` says that it came from the
 * server. Undo in this editor must not take that back.
 */
function showText(editor: Editor, html: string, others: boolean) {
  const { state, view } = editor;
  const tr = changeTo(state, createDocument(html, state.schema, keepSpaces));
  if (!tr.docChanged) return;
  closeHistory(tr).setMeta("preventUpdate", true);
  view.dispatch(others ? byOthers(tr).setMeta("addToHistory", false) : tr);
}

/** The editor of one scene, kept in step with the project both ways. */
export function useSceneEditor(s: Studio, scene: Scene, second = false) {
  const { p, update, open } = s;
  const viewer = s.user.role === "viewer";
  const linked = useMemo(
    () => (s.links ? p.entries : wikiLinked(p.entries, scene.body)),
    [s.links, p.entries, scene.body],
  );
  const vocabulary = JSON.stringify([
    [...s.dictionary, ...(p.dictionary ?? [])],
    p.entries.map(({ title, aliases }) => ({ title, aliases })),
  ]);
  const accepted = useMemo(() => {
    const [words, names] = JSON.parse(vocabulary);
    return acceptedWords(words, names);
  }, [vocabulary]);
  const peers = useCursors(s);
  const screenplay = s.preset === "screen",
    rtl = languageDirection(p.language) === "rtl";
  const footnotes = useMemo(() => notesBefore(p, scene.id), [p, scene.id]);
  const live = useRef<Live>(null!);
  live.current = {
    screenplay: live.current?.screenplay ?? screenplay,
    rtl,
    cursors: peers.filter((c) => c.scene === scene.id),
    notes: scene.comments,
    accepted,
    terms: linked,
    entries: p.entries,
    footnotes,
  };
  useLayoutEffect(() => {
    live.current.screenplay = screenplay;
  }, [screenplay]);

  /** Something was written here since the last summary. */
  const dirty = useRef(false);
  /** The text of the project that the editor shows, and the document then. */
  const shown = useRef<{ body: string; doc?: PMNode }>({ body: scene.body });
  /** What `arrivals` said then. */
  const arrived = useRef(s.arrivals(scene.id));
  // Commit typing to the project after a short pause (and at least every two
  // seconds while typing continues). See defer() in store.ts.
  const commitTimer = useRef(0),
    typingSince = useRef(0);
  const flush = useEffectEvent(() => s.flushEdits());
  useEffect(
    () => () => {
      clearTimeout(commitTimer.current);
      flush();
    },
    [scene.id],
  );
  function trackSelection({ editor }: { editor: Editor }) {
    const { from, to, empty } = editor.state.selection;
    s.cursor.current = { from, to, scene: scene.id };
    if (editor.isEditable && editor.isFocused) {
      s.setReplyTarget((old) =>
        old?.editor === editor && old.replace === !empty
          ? old
          : { editor, scene: scene.id, replace: !empty },
      );
    }
  }
  function written({
    editor,
    transaction,
  }: {
    editor: Editor;
    transaction: Transaction;
  }) {
    // The editor adds an empty paragraph after a list at the end by itself.
    // Opening a scene must not count as writing in it.
    if (!transaction.docChanged) return;
    dirty.current = true;
    // ProseMirror documents are immutable, so the commit can serialise this
    // exact state later, even after the editor is gone.
    const doc = editor.state.doc,
      schema = editor.schema,
      key = scene.id;
    const html = (doc: PMNode) => getHTMLFromFragment(doc.content, schema);
    s.defer(key, () => {
      clearTimeout(commitTimer.current);
      typingSince.current = 0;
      const { body: from, doc: before } = shown.current,
        body = html(doc);
      shown.current = { body, doc };
      wroteWords(
        () => htmlText(from),
        () => htmlText(body),
      );
      let fits = true;
      update((p) => {
        fits = writeScene(p, key, {
          from,
          fromHtml: () => (before ? html(before) : from),
          html: body,
          open: editorBody,
        });
      });
      if (!fits)
        notify(
          t(
            "Someone changed the same words. Yours stayed, and the other version is in the drafts of this scene.",
          ),
        );
    });
    const now = Date.now();
    typingSince.current ||= now;
    clearTimeout(commitTimer.current);
    if (now - typingSince.current > 2000) s.flushEdits();
    else commitTimer.current = window.setTimeout(s.flushEdits, 400);
  }
  // Options that differ make the editor apply them all again, which also puts
  // back its last known selection. Keep the same ones for every render; what
  // changes is read through refs.
  const [options] = useState(() => ({
    extensions: extensions(live, (entry) => open("Codex entry", entry)),
    content: editorBody(scene),
    parseOptions: keepSpaces,
    editorProps: {
      attributes: (state: EditorState) => ({
        "aria-label": second ? t("Second scene text") : t("Scene text"),
        role: "textbox",
        "aria-multiline": "true",
        // Text that can only be read is still reached with the keyboard.
        ...(viewer ? { tabindex: "0", "aria-readonly": "true" } : {}),
        // Proofreading has its own marks, so one mistake is not marked twice.
        spellcheck: String(nativeSpelling(state)),
      }),
    },
  }));
  const editor = useEditor({
    ...options,
    // Create the view after React commits the lazy-loaded screen.
    immediatelyRender: false,
    // The content security policy only takes styles from the build.
    injectCSS: false,
    editable: !viewer,
    onSelectionUpdate: trackSelection,
    onFocus: trackSelection,
    shouldRerenderOnTransaction: true,
    onUpdate: written,
  });

  const [settled, settle] = useState(0);
  const refresh = useEffectEvent((editor: Editor) => {
    shown.current.doc ??= editor.state.doc;
    if (shown.current.body !== scene.body) {
      // Text typed since the other version arrived goes in first.
      s.flushEdits();
      const now = findScene(s.latest.current, scene.id);
      const count = s.arrivals(scene.id);
      if (now && now.body !== shown.current.body) {
        showText(editor, editorBody(now), count !== arrived.current);
        shown.current = { body: now.body, doc: editor.state.doc };
      }
      arrived.current = count;
    }
    redraw(editor);
  });
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!isComposing(editor)) return refresh(editor);
    // Changing the text under an input method breaks off the word someone is
    // choosing. What they write meanwhile is merged, see writeScene().
    const timer = setInterval(() => {
      if (editor.isDestroyed || !isComposing(editor)) settle((n) => n + 1);
    }, 80);
    return () => clearInterval(timer);
  }, [
    editor,
    scene.body,
    scene.comments,
    peers,
    linked,
    vocabulary,
    rtl,
    footnotes,
    s.modal,
    settled,
  ]);

  useEffect(() => {
    const timer = setTimeout(
      () => keepPictures(outline(p).map((r) => r.scene)),
      3000,
    );
    return () => clearTimeout(timer);
  }, [p]);

  const { setReplyTarget } = s;
  useEffect(() => {
    if (!editor || !editor.isEditable) return;
    if (!second)
      setReplyTarget(
        (old) =>
          old ?? {
            editor,
            scene: scene.id,
            replace: !editor.state.selection.empty,
          },
      );
    return () => setReplyTarget((old) => (old?.editor === editor ? null : old));
  }, [editor, second, scene.id, setReplyTarget]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const node = editor.view.dom;
    const updateHint = () =>
      node.classList.toggle("is-blank", editor.isEmpty && editor.isEditable);
    node.dataset.placeholder = t(
      "Start writing, or type @ to link a Codex entry…",
    );
    updateHint();
    editor.on("update", updateHint);
    return () => {
      editor.off("update", updateHint);
    };
  }, [editor, scene.body]);
  return { editor, dirty };
}
