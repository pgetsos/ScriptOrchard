import { Extension } from "@tiptap/core";

/**
 * Redo with nothing left to redo does nothing. The editor would try the same
 * key without Shift next, and take the last change back. That happens where
 * Shift leaves the letter small: on a Mac, and with Caps Lock.
 */
export const RedoKeys = Extension.create({
  name: "redoKeys",
  priority: 1000,
  addKeyboardShortcuts() {
    const redo = () => {
      this.editor.commands.redo();
      return true;
    };
    return { "Shift-Mod-z": redo, "Shift-Mod-я": redo };
  },
});
