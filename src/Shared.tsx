import { TableKit } from "@tiptap/extension-table";
import { ask, sceneTitle } from "./ui";
import { CodexLink, CodexPicker } from "./Mentions";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createRoom, type RoomState } from "./room";
import { api, clock, request, rescueText, type Studio } from "./store";
import { roomPath } from "./unsent";
import { useReadAloud } from "./useReadAloud";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import Collaboration, { isChangeOrigin } from "@tiptap/extension-collaboration";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import * as Y from "yjs";
import { Figure, FigureCaption } from "./figure";
import { footnote, FootnoteText } from "./footnote";
import { RedoKeys } from "./redoKeys";
import { notesBefore } from "./sceneText";
import { shareNotes } from "./sharedNotes";
import { wroteWords } from "./sprintState";
import { TextTools } from "./TextTools";
import { editorBody, keepSpaces, manuscriptLinks } from "./manuscript";
import { outline } from "../shared/model";
import { t } from "./i18n";
const ReadAloud = lazy(() =>
  import("./ReadAloud").then((m) => ({ default: m.ReadAloud })),
);
// i18n
const deleted = "This scene was deleted. Copy your text before closing.";
const marks = () =>
  [
    ["bold", t("bold", {}, "button")],
    ["italic", t("italic", {}, "button")],
    ["underline", t("underline", {}, "button")],
  ] as const;
export function Shared({ s }: { s: Studio }) {
  // The draft belongs to one scene, even if that is deleted meanwhile.
  const [sceneId] = useState(s.row.scene.id);
  const [round, again] = useState(0);
  return (
    <SharedDraft
      key={round}
      s={s}
      sceneId={sceneId}
      restart={() => again((n) => n + 1)}
    />
  );
}
function SharedDraft({
  s,
  sceneId,
  restart,
}: {
  s: Studio;
  sceneId: string;
  /** Joins the draft again with an empty document. */
  restart: () => void;
}) {
  const [doc] = useState(() => new Y.Doc()),
    [state, show] = useState<RoomState>(() => ({
      phase: "joining",
      text: t("Joining…"),
      unsent: false,
      author: "",
    })),
    [problem, setProblem] = useState(""),
    [publishing, wait] = useState(false);
  const canWrite = useRef(false);
  /** Someone clicked into the text while the draft was opening. */
  const clicked = useRef(false);
  const room = useRef<ReturnType<typeof createRoom>>(undefined);
  const scene = s.rows.find((r) => r.scene.id === sceneId)?.scene;
  /** Footnotes of earlier scenes, which the numbers go on from. */
  const before = useRef(0);
  useEffect(() => {
    before.current = notesBefore(s.p, sceneId);
  }, [s.p, sceneId]);
  // Kept for every render: new options would put back an earlier selection.
  const [options] = useState(() => ({
    // Create the view after React commits the lazy-loaded screen.
    immediatelyRender: false,
    // The content security policy only takes styles from the build.
    injectCSS: false,
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        link: manuscriptLinks,
      }),
      TableKit,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight,
      CodexLink,
      Superscript,
      Subscript,
      Figure,
      FigureCaption,
      footnote(() => before.current),
      FootnoteText,
      Collaboration.configure({ document: doc }),
      RedoKeys,
    ],
    editable: false,
    onTransaction({ transaction }: { transaction: Transaction }) {
      // Text of others, and the manuscript that a new draft starts with.
      if (
        !transaction.docChanged ||
        isChangeOrigin(transaction) ||
        transaction.getMeta("addToHistory") === false
      )
        return;
      const text = (doc: PMNode) => doc.textBetween(0, doc.content.size, " ");
      wroteWords(
        () => text(transaction.before),
        () => text(transaction.doc),
      );
    },
    editorProps: {
      // Until the draft is open, a screen reader says that it is read-only.
      attributes: () => ({
        "aria-label": t("Shared scene"),
        role: "textbox",
        "aria-readonly": String(!canWrite.current),
      }),
    },
  }));
  const editor = useEditor(options);
  // On its own like a second scene, so reading ends with it.
  const aloud = useReadAloud(editor, sceneId, true);
  function allow(ed: Editor, writing: boolean) {
    const opens = writing && !canWrite.current;
    canWrite.current = writing;
    ed.setEditable(writing);
    // Text that is read-only can't take the focus from a click.
    if (
      opens &&
      clicked.current &&
      document.activeElement?.contains(ed.view.dom)
    )
      ed.view.focus();
  }
  const save = useEffectEvent(() => s.save());
  const manuscript = useEffectEvent(() => scene);
  const start = useEffectEvent(restart);
  const { live, store } = s;
  useEffect(() => {
    if (!editor) return;
    const ed = editor;
    const separate = shareNotes(ed, doc);
    const current = createRoom(sceneId, doc, {
      api: request,
      clock,
      listen: live.join,
      html: () => ed.getHTML(),
      rescue: rescueText,
      restart: start,
    });
    room.current = current;
    const stop = current.state.subscribe(() => {
      const next = current.state.get();
      allow(ed, next.phase === "open" || next.phase === "waiting");
      show(next);
      // The encrypted copy on this device holds what isn't sent yet.
      store.sync.keepCopy();
    });
    void current.join(save, () => {
      const scene = manuscript();
      if (!scene) throw Error(deleted);
      // Nobody typed this here, so Undo doesn't take it away.
      ed.chain()
        .setMeta("addToHistory", false)
        .setContent(editorBody(scene), { parseOptions: keepSpaces })
        .run();
      doc.getMap("meta").set("original", scene.body);
    });
    return () => {
      stop();
      current.leave();
      separate();
    };
  }, [editor, doc, sceneId, live, store]);
  const ready = state.phase === "open" || state.phase === "waiting",
    busy = state.phase !== "open" || state.unsent || publishing;
  async function apply() {
    const current = room.current;
    if (busy || !editor || !current) return;
    if (!scene) return setProblem(t(deleted));
    if (
      scene.body !== doc.getMap("meta").get("original") &&
      !(await ask({
        title: t("Replace the manuscript text?"),
        body: t(
          "The manuscript changed separately. Its current text will be saved in Drafts and replaced with this version.",
        ),
        confirm: t("Save to Drafts and replace"),
      }))
    )
      return;
    const stamp = current.version,
      html = editor.getHTML();
    wait(true);
    setProblem("");
    try {
      allow(editor, false);
      const rev = await s.save();
      const now = outline(s.latest.current).find(
        (row) => row.scene.id === sceneId,
      )?.scene;
      if (!now || now.body !== scene.body || now.html !== scene.html)
        throw Error("Manuscript changed. Review before publishing.");
      const published = await api(roomPath(sceneId), "POST", {
        base: current.base,
        finish: stamp,
        rev,
        html,
      });
      await s.acceptRemote(published);
      s.show("");
    } catch (e: any) {
      wait(false);
      if (current.state.get().phase === "closed") return;
      allow(editor, true);
      if (!(e instanceof TypeError)) return setProblem(t(e));
      setProblem(
        t("The server didn’t answer. Try again when you’re connected."),
      );
      // It may have been published all the same.
      current.resume();
    }
  }
  return (
    <div className="stack">
      <strong>
        {scene && sceneTitle(scene)} ·{" "}
        <span
          // Every pause in typing says "In sync", which nobody wants read out.
          aria-live={state.phase === "open" && !problem ? "off" : "polite"}
        >
          {problem || state.text}
        </span>
      </strong>
      <small>
        {t(
          "Editors opening Co-write on this scene share a live draft. Publish to change the manuscript.",
        )}{" "}
        {state.author && t("Last edit by {name}", { name: state.author })}
      </small>
      <div className="flow">
        {marks().map(([mark, name]) => (
          <button
            disabled={!ready || publishing}
            key={mark}
            onClick={() => editor?.chain().focus().toggleMark(mark).run()}
          >
            {name}
          </button>
        ))}
        <button disabled={!ready} onClick={aloud.ask}>
          {t("Read aloud")}
        </button>
        <button disabled={busy} className="primary" onClick={apply}>
          {t("Publish draft")}
        </button>
        {state.phase === "closed" && scene && (
          <button className="secondary" onClick={restart}>
            {t("Start again")}
          </button>
        )}
      </div>
      {editor && aloud.bar.open && (
        <Suspense fallback={null}>
          <ReadAloud
            s={s}
            editor={editor}
            scene={sceneId}
            second
            asked={aloud.bar.asked}
            close={aloud.bar.close}
          />
        </Suspense>
      )}
      <EditorContent
        editor={editor}
        className="prose shared"
        onPointerDown={() => (clicked.current = true)}
      />
      <CodexPicker editor={editor} entries={s.p.entries} />
      {editor && <TextTools editor={editor} language={s.p.language} />}
    </div>
  );
}
