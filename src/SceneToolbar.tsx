import type { Editor } from "@tiptap/core";
import {
  Bold,
  ChevronDown,
  Columns2,
  History,
  Italic,
  List,
  ListOrdered,
  Maximize,
  MessageSquare,
  Minimize,
  Quote,
  Redo2,
  Sparkles,
  Underline,
  Undo2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShortcut } from "./desk";
import { chooseFiles } from "./figurePaste";
import { addFootnote } from "./footnote";
import { ProofreadButton } from "./Proofread";
import type { useSceneComments } from "./SceneComments";
import type { Studio } from "./store";
import { Menu } from "./ui";
import { openSynonyms } from "./wordAt";
import { SidebarToggle } from "./Workspace";
import { t } from "./i18n";

/** Formatting, and everything else someone can do with a scene. */
export function SceneToolbar({
  s,
  editor,
  second,
  inline,
  toggleInline,
  typewriter,
  toggleTypewriter,
  comments,
  find,
  readAloud,
  compose,
}: {
  s: Studio;
  editor: Editor;
  second?: boolean;
  /** Suggestions while typing. */
  inline: boolean;
  toggleInline: () => void;
  typewriter: boolean;
  toggleTypewriter: () => void;
  comments: ReturnType<typeof useSceneComments>;
  find: () => void;
  readAloud: () => void;
  compose: (continuation?: boolean) => void;
}) {
  const { rows, open, focus, setFocus } = s;
  const [tools, showTools] = useState(
    () => localStorage.getItem("writing-tools") === "true",
  );
  useEffect(
    () => localStorage.setItem("writing-tools", String(tools)),
    [tools],
  );
  const replaceKeys = useShortcut("replace"),
    noteKeys = useShortcut("footnote"),
    wordKeys = useShortcut("synonyms"),
    aloudKeys = useShortcut("readAloud");
  // Someone who can only read finds and hears text, and changes nothing.
  const editable = editor.isEditable;
  function format(k: string) {
    // Making the chain already moves the focus to the text a moment later.
    if (k === "find") return find();
    if (k === "aloud") return readAloud();
    if (k === "drafts") return s.open("Drafts");
    if (k === "picture") return chooseFiles(editor.view);
    if (k === "footnote") return addFootnote(editor);
    if (k === "synonyms") return openSynonyms(editor);
    const c = editor.chain().focus();
    if (["left", "center", "right", "justify"].includes(k))
      c.setTextAlign(k).run();
    else if (k === "highlight") c.toggleHighlight().run();
    else if (k === "strike") c.toggleStrike().run();
    else if (k === "super") c.toggleSuperscript().run();
    else if (k === "sub") c.toggleSubscript().run();
    else if (k === "rule") c.setHorizontalRule().run();
    else if (k === "clear") c.unsetAllMarks().clearNodes().run();
    else if (k === "inline") toggleInline();
    else if (k === "continue") compose(true);
    else if (k === "typewriter") toggleTypewriter();
  }
  // i18n: title
  const actions = [
    {
      title: "Bold",
      icon: Bold,
      key: "bold",
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      title: "Italic",
      icon: Italic,
      key: "italic",
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      title: "Underline",
      icon: Underline,
      key: "underline",
      run: () => editor.chain().focus().toggleUnderline().run(),
    },
    {
      title: "Bulleted list",
      icon: List,
      key: "bulletList",
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      title: "Numbered list",
      icon: ListOrdered,
      key: "orderedList",
      run: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      title: "Quote",
      icon: Quote,
      key: "blockquote",
      run: () => editor.chain().focus().toggleBlockquote().run(),
    },
  ];
  return (
    <div className="toolbar" data-expanded={tools}>
      {!focus && (
        <>
          <SidebarToggle s={s} />
          <i />
        </>
      )}
      <button
        className="mobile-format"
        aria-expanded={tools}
        onClick={() => showTools(!tools)}
      >
        {tools ? t("Hide tools") : t("Format", {}, "phone")}
        <ChevronDown />
      </button>
      {s.preset === "screen" && editable && (
        <select
          style={{ maxWidth: "9em" }}
          aria-label={t("Screenplay cue")}
          value=""
          onChange={(e) => {
            editor
              .chain()
              .focus()
              .insertContent([
                {
                  type: "paragraph",
                  content: [{ type: "text", text: e.target.value }],
                },
              ])
              .run();
          }}
        >
          <option value="" disabled>
            {t("Insert cue", {}, "screenplay")}
          </option>
          {/* not translated: they go into the text */}
          {["INT. ", "EXT. ", "CUT TO:", "FADE OUT.", "(beat)"].map((cue) => (
            <option key={cue} value={cue}>
              {cue}
            </option>
          ))}
        </select>
      )}
      {editable && (
        <>
          <button
            className="undo"
            title={t("Undo")}
            disabled={!editor.can().undo()}
            onClick={() => editor.chain().focus().undo().run()}
          >
            <Undo2 className="mirror" />
          </button>
          <button
            className="redo"
            title={t("Redo")}
            disabled={!editor.can().redo()}
            onClick={() => editor.chain().focus().redo().run()}
          >
            <Redo2 className="mirror" />
          </button>
          <i />
          <label className="format">
            <select
              aria-label={t("Block format")}
              value={editor.getAttributes("heading").level || 0}
              onChange={(e) => {
                const v = Number(e.target.value) as 1 | 2 | 3;
                const chain = editor.chain().focus();
                if (v) chain.setHeading({ level: v }).run();
                else chain.setParagraph().run();
              }}
            >
              <option value={0}>{t("Paragraph")}</option>
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {t("Heading {n}", { n })}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
          {actions.map(({ title, icon: Icon, key, run }, i) => (
            <button
              className={i % 3 === 0 ? "sep" : ""}
              key={key}
              aria-pressed={editor.isActive(key)}
              title={t(title)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={run}
            >
              <Icon />
            </button>
          ))}
        </>
      )}
      <div className="grow" />
      <Menu
        className="format-more"
        label={t("More writing tools")}
        text={t("More", {}, "tools")}
      >
        {(close) =>
          Object.entries({
            continue: t("Continue at cursor"),
            find: t("Find and replace") + replaceKeys.hint,
            aloud: t("Read aloud") + aloudKeys.hint,
            drafts: t("Track edits and drafts"),
            inline: inline
              ? t("Disable autocomplete")
              : t("Autocomplete with Ollama"),
            typewriter: typewriter
              ? t("Leave typewriter")
              : t("Typewriter mode"),
            left: t("Align left"),
            center: t("Center"),
            right: t("Align right"),
            justify: t("Justify"),
            highlight: t("Highlight"),
            strike: t("Strikethrough"),
            super: t("Superscript"),
            sub: t("Subscript"),
            rule: t("Scene break"),
            picture: t("Insert picture…"),
            footnote: t("Footnote") + noteKeys.hint,
            synonyms: t("Synonyms") + wordKeys.hint,
            clear: t("Clear formatting"),
          })
            .filter(([k]) => editable || k === "find" || k === "aloud")
            .map(([k, title]) => (
              <button
                key={k}
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  format(k);
                }}
              >
                {title}
              </button>
            ))
        }
      </Menu>
      {/* The server keeps drafts and history from readers. */}
      {editable && (
        <button
          title={t("Writing assistant")}
          className="accent"
          onClick={() => compose()}
        >
          <Sparkles />
        </button>
      )}
      {comments.allowed && (
        <button
          title={t("Scene comments")}
          aria-label={
            comments.open && comments.fresh
              ? t("Scene comments, {open} open, {fresh} new", {
                  open: comments.open,
                  fresh: comments.fresh,
                })
              : comments.open
                ? t("Scene comments, {open} open", { open: comments.open })
                : comments.fresh
                  ? t("Scene comments, {fresh} new", { fresh: comments.fresh })
                  : t("Scene comments")
          }
          aria-pressed={comments.shown}
          data-new={comments.fresh > 0 || undefined}
          onClick={comments.toggle}
        >
          <MessageSquare />
          {comments.open || ""}
        </button>
      )}
      {!second && editable && <ProofreadButton s={s} editor={editor} />}
      {!second && (
        <button
          title={t("Split editor")}
          disabled={rows.length < 2}
          onClick={() =>
            s.splitWith(s.split ? "" : rows.find((r) => r !== s.row)!.scene.id)
          }
        >
          <Columns2 />
        </button>
      )}
      {!second && editable && (
        <button
          className="co-write"
          title={t("Co-write this scene")}
          onClick={() => open("Co-write")}
        >
          {t("Co-write", {}, "button")}
        </button>
      )}
      {editable && (
        <button
          className="revisions"
          title={t("Revision history")}
          onClick={() => open("History")}
        >
          <History />
        </button>
      )}
      <button
        title={focus ? t("Exit focus") : t("Focus mode")}
        onClick={() => setFocus(!focus)}
      >
        {focus ? <Minimize /> : <Maximize />}
      </button>
    </div>
  );
}
