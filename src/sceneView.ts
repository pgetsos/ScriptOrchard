import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useEffect } from "react";
import { countWords } from "../shared/text";
import { book } from "./store";

// Where someone is in a scene, and how much they wrote.

const canvasOf = (editor: Editor) => editor.view.dom.closest(".canvas");

/** Opens a scene at the place where this person left it. */
export function useSavedPlace(
  editor: Editor | null,
  scene: string,
  user: string,
) {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const box = canvasOf(editor);
    if (!box) return;
    const key = "position:" + book + ":" + user + ":" + scene;
    const saved = localStorage.getItem(key)?.split(",").map(Number);
    if (saved?.length === 2 && saved.every(Number.isFinite)) {
      editor.commands.setTextSelection(
        Math.max(1, Math.min(saved[0], editor.state.doc.content.size - 1)),
      );
      box.scrollTop = saved[1];
    }
    let timer: number;
    function persist() {
      if (editor && !editor.isDestroyed && box)
        try {
          localStorage.setItem(
            key,
            editor.state.selection.head + "," + box.scrollTop,
          );
        } catch {}
    }
    function remember() {
      clearTimeout(timer);
      timer = window.setTimeout(persist, 180);
    }
    editor.on("selectionUpdate", remember);
    box.addEventListener("scroll", remember);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(timer);
      persist();
      box.removeEventListener("scroll", remember);
      editor.off("selectionUpdate", remember);
      window.removeEventListener("pagehide", persist);
    };
  }, [editor, scene, user]);
}

/** Keeps the line being written in the middle of the page. */
export function useTypewriter(editor: Editor | null, on: boolean) {
  useEffect(() => {
    if (!editor || !on) return;
    function align() {
      if (!editor || editor.isDestroyed || !editor.state.selection.empty)
        return;
      const box = canvasOf(editor);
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
  }, [editor, on]);
}

// The footer count runs on every transaction; count each document once.
const counted = new WeakMap<object, number>();
export function docWords(doc: PMNode) {
  let n = counted.get(doc);
  if (n === undefined) {
    // A footnote doesn't end the word it follows, and has no words that count.
    const leaf = (node: PMNode) => (node.type.name === "footnote" ? "" : " ");
    n = countWords(doc.textBetween(0, doc.content.size, "\n", leaf));
    counted.set(doc, n);
  }
  return n;
}
