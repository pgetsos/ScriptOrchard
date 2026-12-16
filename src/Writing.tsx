import { TableKit } from "@tiptap/extension-table";
import { sceneLabel, sceneTitle } from "./ui";
import { openOverview, previewScene } from "./SceneOverview";
import { CodexLink, CodexPicker } from "./Mentions";
import { Inline } from "./Workshop";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import Typography from "@tiptap/extension-typography";
import type { Cursor } from "./store";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import DOMPurify from "dompurify";
import { marked } from "marked";
import {
  Sparkles,
  Columns2,
  MessageSquare,
  Menu,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline,
  List,
  ListOrdered,
  Quote,
  History,
  Maximize,
  Minimize,
  Ellipsis,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  BookOpen,
} from "lucide-react";
import { outline, type Entry } from "../server/model";
import { id, type Scene } from "../server/model";
import { book, api, writer, type Studio } from "./store";

export const manuscriptLinks = {
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  isAllowedUri: (url: string) => /^https?:\/\//i.test(url),
};

export function safeBody(scene: Scene) {
  return DOMPurify.sanitize(
    scene.html ? scene.body : marked.parse(scene.body, { async: false }),
    { FORBID_TAGS: ["img", "style", "svg"] },
  );
}
function presence(get: () => Cursor[]) {
  return Extension.create({
    name: "presence",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const marks: Decoration[] = [];
              for (const c of get()) {
                const pos = Math.min(
                    state.doc.content.size,
                    Math.max(1, c.from),
                  ),
                  end = Math.min(state.doc.content.size, c.to);
                if (end > pos)
                  marks.push(
                    Decoration.inline(pos, end, { class: "peer-range" }),
                  );
                marks.push(
                  Decoration.widget(
                    pos,
                    () => {
                      const el = document.createElement("span");
                      el.className = "peer";
                      el.dataset.name = c.name;
                      return el;
                    },
                    { key: c.id + c.name, side: -1 },
                  ),
                );
              }
              return DecorationSet.create(state.doc, marks);
            },
          },
        }),
      ];
    },
  });
}
function annotations(notes: () => Scene["comments"]) {
  return Extension.create({
    name: "annotations",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const marks: Decoration[] = [];
              for (const n of notes() || []) {
                if (n.resolved || !n.quote) continue;
                let nearest = -1;
                state.doc.descendants((node, pos) => {
                  if (!node.isTextblock) return;
                  const body = node.textContent;
                  for (
                    let at = body.indexOf(n.quote);
                    at >= 0;
                    at = body.indexOf(n.quote, at + 1)
                  ) {
                    const start = pos + 1 + at;
                    if (
                      nearest < 0 ||
                      Math.abs(n.from - start) < Math.abs(n.from - nearest)
                    )
                      nearest = start;
                  }
                });
                if (nearest >= 0)
                  marks.push(
                    Decoration.inline(nearest, nearest + n.quote.length, {
                      class: "annotation",
                      title: n.author + " · " + n.body,
                    }),
                  );
              }
              return DecorationSet.create(state.doc, marks);
            },
          },
        }),
      ];
    },
  });
}
function references(terms: () => Entry[], open: (id: string) => void) {
  return Extension.create({
    name: "references",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const names = new Map<string, Entry>();
              for (const e of terms())
                for (const k of [e.title, ...e.aliases])
                  if (k.trim()) names.set(k.toLowerCase(), e);
              if (!names.size) return;
              const alternatives = [...names.keys()]
                .sort((a, b) => b.length - a.length)
                .map((x) => x.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&"))
                .join("|");
              const re = new RegExp(
                "(?<![\\p{L}\\p{N}])(?:" + alternatives + ")(?![\\p{L}\\p{N}])",
                "giu",
              );
              const marks: Decoration[] = [];
              state.doc.descendants((node, pos) => {
                if (
                  !node.isText ||
                  node.marks.some((mark) => mark.type.name === "codexLink")
                )
                  return;
                for (const m of node.text!.matchAll(re)) {
                  const entry = names.get(m[0].toLowerCase());
                  if (entry)
                    marks.push(
                      Decoration.inline(
                        pos + m.index,
                        pos + m.index + m[0].length,
                        {
                          class: "reference",
                          "data-entry": entry.id,
                          title: entry.title,
                        },
                      ),
                    );
                }
              });
              return DecorationSet.create(state.doc, marks);
            },
            handleClick(_view, _pos, event) {
              const key = (event.target as HTMLElement).closest<HTMLElement>(
                "[data-entry]",
              )?.dataset.entry;
              if (key) {
                open(key);
                return true;
              }
              return false;
            },
          },
        }),
      ];
    },
  });
}
export function Writing({ s }: { s: Studio }) {
  const other = s.rows.find((r) => r.scene.id === s.split && r !== s.row);
  return (
    <div
      className={"papers " + (other ? "split" : "")}
      style={
        {
          "--portion": localStorage.getItem("split-size:" + book) || "50%",
        } as React.CSSProperties
      }
    >
      <SceneEditor key={s.row.scene.id} s={s} />
      {other && (
        <div
          className="splitter"
          role="separator"
          aria-label="Resize split"
          onPointerDown={(e) => {
            const el = e.currentTarget,
              root = el.parentElement!,
              box = root.getBoundingClientRect();
            el.setPointerCapture(e.pointerId);
            el.onpointermove = (ev) => {
              const n =
                innerWidth > 850
                  ? (ev.clientX - box.left) / box.width
                  : (ev.clientY - box.top) / box.height;
              localStorage.setItem(
                "split-size:" + book,
                Math.max(28, Math.min(72, n * 100)) + "%",
              );
              root.style.setProperty(
                "--portion",
                Math.max(28, Math.min(72, n * 100)) + "%",
              );
            };
            el.onlostpointercapture = () => (el.onpointermove = null);
          }}
        />
      )}
      {other && <SceneEditor key={"second" + other.scene.id} s={s} second />}
    </div>
  );
}
function SceneEditor({ s, second }: { s: Studio; second?: boolean }) {
  const {
    rows,

    go,
    update,
    open,
    side,
    toggleSide,
    focus,
    setFocus,
  } = s;
  const index = second
    ? rows.findIndex((r) => r.scene.id === s.split)
    : s.index;
  const { scene, si, chapter, n } = rows[index];
  const [tools, showTools] = useState(
    () => localStorage.getItem("writing-tools") === "true",
  );
  useEffect(
    () => localStorage.setItem("writing-tools", String(tools)),
    [tools],
  );
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const key = "scroll:" + book + ":" + scene.id;
    const timer = requestAnimationFrame(
      () => (el.scrollTop = Number(sessionStorage.getItem(key)) || 0),
    );
    const keep = () => sessionStorage.setItem(key, String(el.scrollTop));
    el.addEventListener("scroll", keep);
    return () => {
      cancelAnimationFrame(timer);
      el.removeEventListener("scroll", keep);
    };
  }, [scene.id]);
  const [automatic, automate] = useState(false),
    [proposal, propose] = useState(""),
    [message, notify] = useState("");
  const dirty = useRef(false);
  const [comments, discuss] = useState(false),
    [note, write] = useState("");
  const notes = useRef(scene.comments);
  notes.current = scene.comments;
  const last = useRef(scene.body);
  const summaryKey = "summary:" + book + ":" + scene.id;
  const [summary, expand] = useState(
    () => localStorage.getItem(summaryKey) === "true",
  );
  useEffect(
    () => localStorage.setItem(summaryKey, String(summary)),
    [summary, summaryKey],
  );
  const entries = useRef(s.p.entries);
  entries.current = s.p.entries;
  const terms = useRef<Entry[]>([]);
  terms.current = s.links
    ? s.p.entries
    : s.p.entries.filter((e) =>
        [e.title, ...e.aliases].some((k) =>
          scene.body.toLowerCase().includes("[[" + k.toLowerCase() + "]]"),
        ),
      );
  const cursors = useRef<Cursor[]>([]);
  cursors.current = s.cursors.filter((c) => c.scene === scene.id);
  const [inline, enableInline] = useState(false);
  const [typewriter, center] = useState(false);
  function trackSelection({
    editor,
  }: {
    editor: import("@tiptap/core").Editor;
  }) {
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
  const editor = useEditor({
    // Create the view after React commits the lazy-loaded screen.
    immediatelyRender: false,
    editable: s.user.role !== "viewer",
    onSelectionUpdate: trackSelection,
    onFocus: trackSelection,
    extensions: [
      StarterKit.configure({
        link: manuscriptLinks,
      }),
      TableKit,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Highlight,
      CodexLink,
      Superscript,
      Subscript,
      Typography,
      presence(() => cursors.current),
      annotations(() => notes.current),
      references(
        () => terms.current,
        (id) => {
          if (entries.current.some((e) => e.id === id)) open("Codex entry", id);
        },
      ),
    ],
    content: safeBody(scene),
    editorProps: {
      attributes: {
        "aria-label": second ? "Second scene text" : "Scene text",
        role: "textbox",
        "aria-multiline": "true",
        spellcheck: "true",
      },
    },
    shouldRerenderOnTransaction: true,
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      last.current = html;
      dirty.current = true;
      update((p) => {
        const r = outline(p).find((r) => r.scene.id === scene.id);
        if (r) Object.assign(r.scene, { html: true, body: html });
      }, scene.id);
    },
  });
  useEffect(() => {
    if (!editor || !editor.isEditable) return;
    if (!second)
      s.setReplyTarget(
        (old) =>
          old ?? {
            editor,
            scene: scene.id,
            replace: !editor.state.selection.empty,
          },
      );
    return () =>
      s.setReplyTarget((old) => (old?.editor === editor ? null : old));
  }, [editor, second, scene.id, s.setReplyTarget]);
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  }, [editor, s.links, s.modal]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const node = editor.view.dom;
    const updateHint = () =>
      node.classList.toggle("is-blank", editor.isEmpty && editor.isEditable);
    node.dataset.placeholder =
      "Start writing, or type @ to link a Codex entry…";
    updateHint();
    editor.on("update", updateHint);
    return () => {
      editor.off("update", updateHint);
    };
  }, [editor, scene.body]);
  useEffect(() => {
    if (editor && !editor.isDestroyed && last.current !== scene.body) {
      last.current = scene.body;
      const pos = editor.state.selection.from;
      editor.commands.setContent(safeBody(scene), { emitUpdate: false });
      editor.commands.setTextSelection(
        Math.min(pos, editor.state.doc.content.size),
      );
    }
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  }, [editor, scene.body, scene.comments, s.cursors]);
  useEffect(() => {
    propose("");
    notify("");
    if (!automatic || !dirty.current || !scene.body) return;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        notify("Drafting a local summary…");
        const rev = await s.save(),
          models = await api<string[]>("models", "GET", undefined, ctl.signal);
        const model = models
          .filter((m) => !/^(ChatGPT|Claude) · /.test(m))
          .sort(
            (a, b) =>
              Number(b === localStorage.getItem("model")) -
              Number(a === localStorage.getItem("model")),
          )[0];
        if (!model) throw Error("Start Ollama to draft summaries locally.");
        const reply = await api(
          "chat",
          "POST",
          {
            rev,
            model,
            scene: scene.id,
            prompt:
              "Summarize this scene in two short sentences, focusing on changes and unresolved stakes. Return only the summary.",
            scope: "Scene",
            chat: "",
            auto: false,
            extra: [],
            lore: false,
            characters: false,
          },
          ctl.signal,
        );
        if (ctl.signal.aborted) return;
        dirty.current = false;
        propose(reply.content);
        notify("");
      } catch (e: any) {
        if (!ctl.signal.aborted) notify(e.message);
      }
    }, 8000);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [scene.body, automatic]);
  useEffect(() => {
    if (!editor || !typewriter || !focus) return;
    function align() {
      if (!editor || editor.isDestroyed || !editor.state.selection.empty)
        return;
      const box = editor.view.dom.closest(".canvas");
      if (!box) return;
      const caret = editor.view.coordsAtPos(editor.state.selection.head);
      box.scrollTop +=
        caret.top - box.getBoundingClientRect().top - box.clientHeight / 2;
    }
    const frame = requestAnimationFrame(align);
    editor.on("selectionUpdate", align);
    editor.on("update", align);
    return () => {
      cancelAnimationFrame(frame);
      editor.off("selectionUpdate", align);
      editor.off("update", align);
    };
  }, [editor, typewriter, focus]);
  if (!editor) return null;
  const { from, to } = editor.state.selection;
  const original = editor.state.doc.textBetween(from, to, "\n");
  function compose(summary = false, continuation = false) {
    const before = editor!.state.doc;
    s.compose({
      title: summary
        ? "Summarize scene"
        : continuation
          ? "Continue at cursor"
          : "Improve dialogue",
      instruction: continuation
        ? "Continue the script immediately after the following cursor context. Write only the next lines without repeating the following material.\n" +
          before.textBetween(Math.max(0, from - 1200), from, "\n")
        : undefined,
      scene: scene.id,
      original: summary ? undefined : original,
      accept:
        summary || continuation || original.trim()
          ? (result) => {
              if (editor!.isDestroyed || !editor!.state.doc.eq(before))
                throw Error("The scene changed. Select the passage again.");
              if (summary) {
                if (
                  s.latest.current.acts
                    .flatMap((a) => a.chapters.flatMap((c) => c.scenes))
                    .find((r) => r.id === scene.id)?.summary !== scene.summary
                )
                  throw Error("Summary changed");
                update(
                  (p) =>
                    (outline(p).find(
                      (r) => r.scene.id === scene.id,
                    )!.scene.summary = result),
                );
                expand(true);
              } else
                editor!
                  .chain()
                  .focus()
                  .insertContentAt(
                    { from, to },
                    result
                      .split(/\r?\n/)
                      .flatMap((text, i) => [
                        ...(i ? [{ type: "hardBreak" }] : []),
                        ...(text ? [{ type: "text", text }] : []),
                      ]),
                  )
                  .run();
            }
          : undefined,
    });
  }
  const words = editor.getText().trim().split(/\s+/).filter(Boolean).length;
  function format(k: string) {
    const c = editor!.chain().focus();
    if (["left", "center", "right", "justify"].includes(k))
      c.setTextAlign(k).run();
    else if (k === "highlight") c.toggleHighlight().run();
    else if (k === "strike") c.toggleStrike().run();
    else if (k === "super") c.toggleSuperscript().run();
    else if (k === "sub") c.toggleSubscript().run();
    else if (k === "rule") c.setHorizontalRule().run();
    else if (k === "clear") c.unsetAllMarks().clearNodes().run();
    else if (k === "drafts") s.open("Drafts");
    else if (k === "inline") enableInline(!inline);
    else if (k === "continue") compose(false, true);
    else if (k === "typewriter") {
      center(!typewriter);
      setFocus(!typewriter);
    }
  }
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
    <div className="paper">
      {inline && <Inline s={s} editor={editor} scene={scene.id} />}
      <div className="toolbar" data-expanded={tools}>
        {!focus && (
          <>
            <button
              title="Toggle sidebar"
              aria-expanded={side}
              aria-controls={side ? "navigation" : undefined}
              onClick={() => toggleSide(!side)}
            >
              <Menu />
            </button>
            <i />
          </>
        )}
        <button
          className="mobile-format"
          aria-expanded={tools}
          onClick={() => showTools(!tools)}
        >
          {tools ? "Hide tools" : "Format"}
          <ChevronDown />
        </button>
        <button
          title="Undo"
          disabled={!editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 />
        </button>
        <button
          title="Redo"
          disabled={!editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 />
        </button>
        <i />
        <label className="format">
          <select
            aria-label="Block format"
            value={editor.getAttributes("heading").level || 0}
            onChange={(e) => {
              const v = Number(e.target.value) as 1 | 2 | 3;
              const chain = editor.chain().focus();
              if (v) chain.setHeading({ level: v }).run();
              else chain.setParagraph().run();
            }}
          >
            <option value={0}>Paragraph</option>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                Heading {n}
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
            title={title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={run}
          >
            <Icon />
          </button>
        ))}
        <div className="grow" />
        <select
          className="format-more"
          aria-label="More writing tools"
          value=""
          onChange={(e) => format(e.target.value)}
        >
          <option value="">More</option>
          {Object.entries({
            continue: "Continue at cursor",
            drafts: "Track edits and drafts",
            inline: inline
              ? "Disable autocomplete"
              : "Autocomplete with Ollama",
            typewriter: typewriter ? "Leave typewriter" : "Typewriter mode",
            left: "Align left",
            center: "Center",
            right: "Align right",
            justify: "Justify",
            highlight: "Highlight",
            strike: "Strikethrough",
            super: "Superscript",
            sub: "Subscript",
            rule: "Scene break",
            clear: "Clear formatting",
          }).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <button
          title="Writing assistant"
          className="accent"
          onClick={() => compose()}
        >
          <Sparkles />
        </button>
        <button
          title="Scene comments"
          aria-pressed={comments}
          onClick={() => discuss(!comments)}
        >
          <MessageSquare />
          {scene.comments?.filter((n) => !n.resolved).length || ""}
        </button>
        {!second && (
          <button
            title="Split editor"
            disabled={rows.length < 2}
            onClick={() =>
              s.splitWith(
                s.split ? "" : rows.find((r) => r !== s.row)!.scene.id,
              )
            }
          >
            <Columns2 />
          </button>
        )}
        {!second && s.user.role !== "viewer" && (
          <button title="Co-write this scene" onClick={() => open("Co-write")}>
            Co-write
          </button>
        )}
        <button title="Revision history" onClick={() => open("History")}>
          <History />
        </button>
        <button
          title={focus ? "Exit focus" : "Focus mode"}
          onClick={() => setFocus(!focus)}
        >
          {focus ? <Minimize /> : <Maximize />}
        </button>
      </div>
      {second && (
        <select
          aria-label="Second scene"
          value={scene.id}
          onChange={(e) => s.splitWith(e.target.value)}
        >
          {rows
            .filter((r) => r !== s.row)
            .map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {sceneLabel(r)}
              </option>
            ))}
        </select>
      )}
      {!second && s.user.role !== "viewer" && <Proof s={s} editor={editor} />}
      {original.trim() && (
        <div className="selection-bar" onMouseDown={(e) => e.preventDefault()}>
          <button onClick={() => compose()}>
            <Sparkles />
            Edit selection
          </button>
          <button onClick={() => discuss(true)}>Comment</button>
        </div>
      )}
      {comments && (
        <div className="annotations stack">
          <small>{original || "Scene note"}</small>
          <div className="flow">
            <input
              placeholder="Add a comment"
              value={note}
              onChange={(e) => write(e.target.value)}
            />
            <button
              disabled={!note.trim()}
              onClick={() => {
                update((p) =>
                  (outline(p)[index].scene.comments ??= []).push({
                    id: id(),
                    author: writer(),
                    body: note,
                    from,
                    quote: original,
                    resolved: false,
                  }),
                );
                write("");
              }}
            >
              Post
            </button>
          </div>
          {scene.comments?.map((n) => (
            <div key={n.id}>
              <small>
                {n.author} · {n.quote}
              </small>
              <p>{n.body}</p>
              <button
                onClick={() =>
                  update(
                    (p) =>
                      (outline(p)[index].scene.comments!.find(
                        (c) => c.id === n.id,
                      )!.resolved = !n.resolved),
                  )
                }
              >
                {n.resolved ? "Reopen" : "Resolve"}
              </button>
            </div>
          ))}
        </div>
      )}
      {proposal && !summary && (
        <button onClick={() => expand(true)}>Review local summary</button>
      )}
      <div
        ref={canvas}
        className={"canvas " + (typewriter && focus ? "typewriter" : "")}
      >
        <article>
          <div className="chapter">Chapter {n}</div>
          <h1>
            <button onClick={() => open("Chapter", chapter.id)}>
              {chapter.title || "Untitled chapter"}
            </button>
          </h1>
          <div className="ornament">
            <b />
          </div>
          <button
            className="scene-title"
            onClick={() => expand(!summary)}
            aria-expanded={summary}
            title="Toggle scene summary"
          >
            {sceneTitle(scene)}
          </button>
          <button
            className="more"
            title="Scene options"
            onClick={() => open("Scene", scene.id)}
          >
            <Ellipsis />
          </button>
          {summary && (
            <div className="summary">
              Scene summary{" "}
              <button type="button" onClick={() => compose(true)}>
                <Sparkles />
                Summarize scene
              </button>
              <textarea
                data-size-key={"summary:" + scene.id}
                value={scene.summary}
                rows={4}
                onChange={(e) =>
                  update(
                    (p) => (outline(p)[index].scene.summary = e.target.value),
                  )
                }
              />
              <label>
                <input
                  type="checkbox"
                  checked={automatic}
                  onChange={(e) => automate(e.target.checked)}
                />
                Draft a local summary after 8 seconds of inactivity while
                editing this scene
              </label>
              {message && <small>{message}</small>}
              {proposal && (
                <div>
                  <p>{proposal}</p>
                  <button
                    onClick={() => {
                      update(
                        (p) => (outline(p)[index].scene.summary = proposal),
                      );
                      propose("");
                    }}
                  >
                    Use summary
                  </button>
                  <button onClick={() => propose("")}>Dismiss</button>
                </div>
              )}
            </div>
          )}
          {!focus && <div className="scene-links">
            <button onClick={()=>openOverview(s,scene.id)}>Scene overview</button>
            {s.p.game?.lines.some(l=>l.scene===scene.id) && <button onClick={()=>{
              const first = s.p.game?.lines.find(l=>l.scene===scene.id);
              if (first) s.showLine(first.id);
            }}>Scene dialogue</button>}
            <button onClick={()=>previewScene(s,scene.id)}>Scene storyboard</button>
          </div>}
          <div className="prose" style={{ fontSize: s.size }}>
            <EditorContent editor={editor} />
            <CodexPicker editor={editor} entries={s.p.entries} />
          </div>
        </article>
      </div>
      {!second && (
        <footer>
          <button
            title="Read full manuscript"
            aria-label={
              words.toLocaleString() +
              (words === 1 ? " word" : " words") +
              " · Read full manuscript"
            }
            onClick={() => open("Full manuscript")}
          >
            <BookOpen />
            {words.toLocaleString()} {words === 1 ? "word" : "words"}{" "}
            <ChevronDown />
          </button>
          <i />
          <span className="read">~{Math.ceil(words / 210)} min read</span>
          <div className="grow" />
          <button
            aria-label="Previous Scene"
            disabled={!index}
            onClick={() => go(rows[index - 1].scene.id)}
          >
            <ChevronLeft />
            <span>Previous Scene</span>
          </button>
          <i />
          <button
            aria-label="Next Scene"
            disabled={index === rows.length - 1}
            onClick={() => go(rows[index + 1].scene.id)}
          >
            <span>Next Scene</span>
            <ChevronRight />
          </button>
        </footer>
      )}
    </div>
  );
}

function Proof({
  s,
  editor,
}: {
  s: Studio;
  editor: import("@tiptap/core").Editor;
}) {
  const [enabled, toggle] = useState(localStorage.getItem("proof") !== "off"),
    [list, show] = useState<{ at: number; word: string; hint: string }[]>([]),
    [error, fail] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const text = editor.getText();
        if (!text.trim()) {
          show([]);
          return;
        }
        const items = await api(
          "proof",
          "POST",
          {
            text: text.slice(0, 60000),
            ignore: s.p.entries.flatMap((x) => [x.title, ...x.aliases]),
          },
          ctl.signal,
        );
        if (!ctl.signal.aborted) {
          show(items);
          fail(false);
        }
      } catch {
        if (!ctl.signal.aborted) fail(true);
      }
    }, 1700);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [s.row.scene.body, enabled, editor]);
  return (
    <details className="proof">
      <summary>
        Proofread · {enabled ? (error ? "offline" : list.length) : "off"}
      </summary>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => {
            toggle(e.target.checked);
            localStorage.setItem("proof", e.target.checked ? "on" : "off");
          }}
        />{" "}
        English spelling and grammar checks
      </label>
      {enabled &&
        list.map((x, i) => (
          <button
            key={i}
            onClick={() => {
              let best = Infinity,
                at = -1;
              editor.state.doc.descendants((node, pos) => {
                if (node.isText) {
                  let k = node.text!.indexOf(x.word);
                  while (k >= 0) {
                    const diff = Math.abs(pos + k - x.at);
                    if (diff < best) {
                      at = pos + k;
                      best = diff;
                    }
                    k = node.text!.indexOf(x.word, k + 1);
                  }
                }
              });
              if (at >= 0)
                editor
                  .chain()
                  .focus()
                  .setTextSelection({ from: at, to: at + x.word.length })
                  .run();
            }}
          >
            {x.word} · {x.hint}
          </button>
        ))}
    </details>
  );
}
