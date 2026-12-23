import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { cloud, streamText } from "./generation";
import { composing } from "./keys";
import { inlineContent } from "./markdown";
import { api, type Studio } from "./store";
import { t } from "./i18n";

// Suggests the next words at the cursor with a local model.

async function localModel() {
  const names = (await api<string[]>("models")).filter((x) => !cloud(x));
  const m = names.find((x) => x === localStorage.getItem("model")) || names[0];
  if (!m) throw Error("Connect local Ollama first.");
  return m;
}
export function Inline({
  editor,
  s,
  scene,
}: {
  editor: Editor;
  s: Studio;
  scene: string;
}) {
  const [hint, set] = useState<{
    text: string;
    x: number;
    y: number;
    at: number;
  }>();
  const latest = useRef(s);
  latest.current = s;
  useEffect(() => {
    let ctl = new AbortController(),
      timer: number;
    let draft: { text: string; at: number } | undefined;
    function clear() {
      ctl.abort();
      clearTimeout(timer);
      set(undefined);
      draft = undefined;
    }
    function key(e: KeyboardEvent) {
      if (!draft || composing(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        clear();
      }
      if (
        e.key === "Tab" &&
        !e.shiftKey &&
        editor.state.selection.from === draft.at
      ) {
        e.preventDefault();
        e.stopPropagation();
        const text = draft.text;
        clear();
        // Keep emphasis from the suggestion as formatting, not asterisks.
        const content = inlineContent(text);
        if (content.length) editor.commands.insertContent(content);
      }
    }
    function update() {
      clear();
      if (
        !editor.isEditable ||
        !editor.isFocused ||
        !editor.state.selection.empty
      )
        return;
      ctl = new AbortController();
      const { signal } = ctl;
      const before = editor.state.doc,
        at = editor.state.selection.from,
        prefix = before.textBetween(Math.max(0, at - 900), at, "\n");
      if (prefix.trim().length < 5) return;
      timer = window.setTimeout(async () => {
        try {
          const model = await localModel();
          const r = await streamText(
            {
              model,
              rev: await latest.current.save(),
              scene,
              chat: "",
              scope: "None",
              auto: false,
              extra: [],
              prompt:
                "Suggest only the next few words, without repeating the prefix. Prefix:\n" +
                prefix,
            },
            signal,
            () => {},
          );
          if (
            signal.aborted ||
            editor.isDestroyed ||
            !editor.isFocused ||
            editor.state.doc !== before ||
            at !== editor.state.selection.from
          )
            return;
          const spot = editor.view.coordsAtPos(at),
            text =
              (/\s$/.test(prefix) ? "" : " ") +
              r.content.trim().split("\n")[0].slice(0, 160);
          draft = { text, at };
          set({
            text,
            at,
            x: Math.max(4, Math.min(spot.left, innerWidth - 345)),
            y: Math.min(innerHeight - 105, spot.bottom + 3),
          });
        } catch (e) {
          if (!signal.aborted)
            set({
              text: t("Autocomplete unavailable. Check local Ollama."),
              at,
              x: 16,
              y: 70,
            });
        }
      }, 1250);
    }
    editor.on("update", update);
    editor.on("blur", clear);
    const dom = editor.view.dom;
    dom.addEventListener("keydown", key, true);
    const cancel = () => {
      if (draft && editor.state.selection.from !== draft.at) clear();
    };
    editor.on("selectionUpdate", cancel);
    return () => {
      clear();
      dom.removeEventListener("keydown", key, true);
      editor.off("update", update);
      editor.off("blur", clear);
      editor.off("selectionUpdate", cancel);
    };
  }, [editor, scene]);
  return hint ? (
    <div className="hint" style={{ left: hint.x, top: hint.y }}>
      {hint.text}
      <small> {t("Tab to insert · Esc to dismiss")}</small>
    </div>
  ) : null;
}
