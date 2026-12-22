import { TableKit } from "@tiptap/extension-table";
import { ask, sceneTitle } from "./ui";
import { CodexLink, CodexPicker } from "./Mentions";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { api, book, type Studio } from "./store";
import { EditorContent, useEditor } from "@tiptap/react";
import Collaboration from "@tiptap/extension-collaboration";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import * as Y from "yjs";
import { safeBody, manuscriptLinks } from "./Writing";
import { outline } from "../shared/model";
type Stamp = { revision: number; version: string; previous?: number };
const encode = (a: Uint8Array) => {
  let b = "";
  for (let i = 0; i < a.length; i += 16000)
    b += String.fromCharCode(...a.subarray(i, i + 16000));
  return btoa(b);
};
const decode = (a: string) => Uint8Array.from(atob(a), (c) => c.charCodeAt(0));
const deleted = "This scene was deleted. Copy your text before closing.";
export function Shared({ s }: { s: Studio }) {
  const [doc] = useState(() => new Y.Doc()),
    [status, set] = useState("Joining…"),
    [ready, allow] = useState(false),
    [busy, wait] = useState(true),
    [author, who] = useState("");
  // The draft belongs to one scene, even if that is deleted meanwhile.
  const [sceneId] = useState(s.row.scene.id);
  const scene = s.rows.find((r) => r.scene.id === sceneId)?.scene,
    path = "room/" + encodeURIComponent(sceneId),
    frozen = useRef(false),
    version = useRef(""),
    base = useRef("");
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
      Collaboration.configure({ document: doc }),
    ],
    editable: false,
    editorProps: {
      attributes: { "aria-label": "Shared scene", role: "textbox" },
    },
  }));
  const editor = useEditor(options);
  const save = useEffectEvent(() => s.save());
  const manuscript = useEffectEvent(() => scene);
  useEffect(() => {
    if (!editor) return;
    const ed = editor;
    let stop = false,
      online = false,
      chain = Promise.resolve(),
      pending = 0,
      revision = 0;
    // Never advance past an unseen peer update just because our own POST returned.
    function advance(stamp: Stamp, snapshot = false) {
      if (stamp.revision <= revision) return true;
      if (!snapshot && stamp.previous !== revision) return false;
      revision = stamp.revision;
      version.current = stamp.version;
      return true;
    }
    const events = new EventSource(
      "/api/changes?book=" + encodeURIComponent(book),
    );
    function freeze(message: string) {
      frozen.current = true;
      online = false;
      ed.setEditable(false);
      allow(false);
      set(message);
    }
    function receive(data: any) {
      if (!online || data.scene !== sceneId) return;
      if (data.closed || String(data.base) !== base.current)
        return freeze("Draft closed or replaced. Reopen to start again.");
      Y.applyUpdate(doc, decode(data.update), "server");
      if (!advance(data))
        void sync().catch(() => freeze("Reconnect to sync the draft."));
      who(data.actor);
    }
    events.addEventListener("room", (e) => receive(JSON.parse(e.data)));
    async function sync() {
      const item = await api(path);
      if (stop) return;
      if (!item || item.base !== base.current)
        return freeze("Draft has closed.");
      Y.applyUpdate(doc, decode(item.state), "server");
      advance(item, true);
    }
    events.onopen = () => {
      if (online) void sync().catch(() => set("Reconnecting…"));
    };
    function publish(data: Uint8Array, origin: unknown) {
      if (origin === "server" || !online) return;
      pending++;
      wait(true);
      set("Syncing…");
      chain = chain
        .then(async () => {
          const reply = await api(path, "POST", {
            base: base.current,
            update: encode(data),
          });
          if (!stop && online && !advance(reply)) await sync();
          if (--pending === 0 && !stop && online) {
            wait(false);
            set("In sync");
          }
        })
        .catch(() => {
          if (!stop) freeze("Sync failed. Copy your text before closing.");
        });
    }
    async function join() {
      const rev = await save();
      const item = await api(path);
      if (stop) return;
      if (item) {
        base.current = item.base;
        Y.applyUpdate(doc, decode(item.state), "server");
      } else {
        const scene = manuscript();
        if (!scene) throw Error(deleted);
        ed.commands.setContent(safeBody(scene));
        doc.getMap("meta").set("original", scene.body);
        base.current = String(rev);
        await api(path, "POST", {
          base: rev,
          init: true,
          update: encode(Y.encodeStateAsUpdate(doc)),
        });
      }
      if (stop) return;
      frozen.current = false;
      online = true;
      doc.on("update", publish);
      await sync();
      if (!stop && online) {
        ed.setEditable(true);
        allow(true);
        wait(false);
        set("In sync");
      }
    }
    join().catch((e) => {
      if (!stop) freeze(e.message);
    });
    return () => {
      stop = true;
      online = false;
      doc.off("update", publish);
      events.close();
    };
  }, [editor, doc, path, sceneId]);
  async function apply() {
    if (!ready || busy || !editor) return;
    if (!scene) return set(deleted);
    if (
      scene.body !== doc.getMap("meta").get("original") &&
      !(await ask({
        title: "Replace the manuscript text?",
        body: "The manuscript changed separately. Its current text will be saved in Drafts and replaced with this version.",
        confirm: "Save to Drafts and replace",
      }))
    )
      return;
    const stamp = version.current,
      html = editor.getHTML();
    wait(true);
    try {
      editor.setEditable(false);
      const rev = await s.save();
      const current = outline(s.latest.current).find(
        (row) => row.scene.id === sceneId,
      )?.scene;
      if (
        !current ||
        current.body !== scene.body ||
        current.html !== scene.html
      )
        throw Error("Manuscript changed. Review before publishing.");
      const published = await api(path, "POST", {
        base: base.current,
        finish: stamp,
        rev,
        html,
      });
      s.acceptRemote(published);
      s.show("");
    } catch (e: any) {
      if (frozen.current) return;
      editor.setEditable(true);
      set(e.message);
      wait(false);
    }
  }
  return (
    <div className="stack">
      <strong>
        {scene && sceneTitle(scene)} · {status}
      </strong>
      <small>
        Editors opening Co-write on this scene share a live draft. Publish to
        change the manuscript. {author && "Last edit by " + author}
      </small>
      <div className="flow">
        {(["bold", "italic", "underline"] as const).map((mark) => (
          <button
            disabled={!ready || !editor?.isEditable}
            key={mark}
            onClick={() => editor?.chain().focus().toggleMark(mark).run()}
          >
            {mark}
          </button>
        ))}
        <button disabled={!ready || busy} className="primary" onClick={apply}>
          Publish draft
        </button>
      </div>
      <EditorContent editor={editor} className="prose shared" />
      <CodexPicker editor={editor} entries={s.p.entries} />
    </div>
  );
}
