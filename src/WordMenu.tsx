import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { isMac } from "./keys";
import { MenuPanel, notify } from "./ui";
import type { WordAt } from "./wordAt";
import { t } from "./i18n";

const sayKeys = () =>
  notify(
    t("Press {keys} to paste here.", {
      // not translated: keys
      keys: isMac ? "⌘V" : "Ctrl+V",
    }),
  );
async function paste(editor: Editor) {
  let html = "",
    text = "";
  try {
    for (const item of await navigator.clipboard.read()) {
      const read = async (type: string) =>
        item.types.includes(type) ? (await item.getType(type)).text() : "";
      html ||= await read("text/html");
      text ||= await read("text/plain");
    }
  } catch {
    // Refused, or not possible in this browser.
    return sayKeys();
  }
  if (editor.isDestroyed) return;
  if (html) editor.view.pasteHTML(html);
  else if (text) editor.view.pasteText(text);
  else sayKeys();
}

/** What can be done with a word, for a right click or the menu key. */
export function WordMenu({
  editor,
  word,
  synonyms,
  close,
}: {
  editor: Editor;
  word: WordAt;
  synonyms: () => void;
  close: () => void;
}) {
  const leave = (back = true) => {
    close();
    if (back) editor.view.focus();
  };
  return (
    <div className="menu">
      <MenuPanel
        label={t("“{title}”", { title: word.text })}
        anchor={() => {
          const from = editor.view.coordsAtPos(word.from, 1),
            to = editor.view.coordsAtPos(word.to, -1);
          return { ...from, right: to.right, bottom: to.bottom };
        }}
        start
        close={leave}
      >
        <button
          role="menuitem"
          onClick={() => {
            close();
            synonyms();
          }}
        >
          {t("Synonyms")}
        </button>
        <button
          role="menuitem"
          onClick={() => {
            const { tr } = editor.state;
            const at = Math.min(word.to, tr.doc.content.size);
            // As with the menu of the browser, the caret stays where it is
            // unless it was far from the word.
            const { from } = editor.state.selection;
            if (from < word.from || from > word.to)
              editor.view.dispatch(
                tr.setSelection(TextSelection.create(tr.doc, at)),
              );
            leave();
            void paste(editor);
          }}
        >
          {t("Paste")}
        </button>
        <small>{t("Shift and right click: menu of the browser")}</small>
      </MenuPanel>
    </div>
  );
}
