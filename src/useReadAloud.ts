import type { Editor } from "@tiptap/core";
import { useEffect, useEffectEvent, useState } from "react";
import { pressed } from "./desk";
import { notify } from "./ui";
import { t } from "./i18n";

// Opens the bar that reads a scene aloud. Reading goes on in the next scene of
// the chapter, whose editor is a new one.

let next: { scene: string; focus: boolean } | undefined;
export function readNext(scene: string, focus: boolean) {
  const mine = (next = { scene, focus });
  // A scene that didn't open must not start to speak when it does later.
  setTimeout(() => {
    if (next === mine) next = undefined;
  }, 5000);
}
/** Whether reading goes on in this scene, once. */
export function goesOn(scene: string) {
  const mine = next?.scene === scene ? next : undefined;
  next = undefined;
  return mine;
}

export function useReadAloud(
  editor: Editor | null,
  scene: string,
  second = false,
) {
  // Counts the times someone asked, also while the bar is open.
  const [state, set] = useState({
    open: !second && next?.scene === scene,
    asked: 0,
  });
  const ask = () =>
    import("./ReadAloud").then(
      () => set((old) => ({ open: true, asked: old.asked + 1 })),
      () => notify(t("Read aloud could not be loaded."), { tone: "error" }),
    );
  const press = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || !pressed(e, "readAloud")) return;
    if (!editor || editor.isDestroyed) return;
    // With two scenes side by side, it is about the one with the focus. A
    // dialog keeps the keys for itself, and Co-write has its text in one.
    const around =
      [...document.querySelectorAll("dialog[open]")].at(-1) ??
      document.activeElement?.closest(".paper");
    if (around ? !around.contains(editor.view.dom) : second) return;
    e.preventDefault();
    void ask();
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => press(e);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  function close() {
    set({ ...state, open: false });
    if (editor && !editor.isDestroyed)
      editor.view.dom.focus({ preventScroll: true });
  }
  return { ask: () => void ask(), bar: { ...state, close } };
}
