import { Mark, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Entry } from "../shared/model";
import { composing } from "./keys";
import { categoryName } from "./categoryNames";
import { t } from "./i18n";

// A normal text mark keeps the name editable and the exported prose clean.
export const CodexLink = Mark.create({
  name: "codexLink",
  inclusive: false,
  addAttributes() {
    return {
      entry: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-codex"),
        renderHTML: (attrs) => ({ "data-codex": attrs.entry }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-codex]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      {
        ...HTMLAttributes,
        class: "reference",
        "data-entry": HTMLAttributes["data-codex"],
      },
      0,
    ];
  },
});

function atCaret(editor: Editor) {
  const { empty, $from } = editor.state.selection;
  if (
    !empty ||
    !editor.isEditable ||
    !$from.parent.isTextblock ||
    $from.parent.type.spec.code
  )
    return null;
  const before = $from.parent.textBetween(
    Math.max(0, $from.parentOffset - 100),
    $from.parentOffset,
    "\n",
    "\ufffc",
  );
  const hit = /(?:^|[\s([{“‘"'])@([^@\n\ufffc]{0,80})$/u.exec(before);
  if (!hit) return null;
  return { from: $from.pos - hit[1].length - 1, to: $from.pos, query: hit[1] };
}

function results(entries: Entry[], query: string) {
  const q = query.trim().toLowerCase();
  const matches = entries.flatMap((entry) => {
    if (!entry.title.trim()) return [];
    const names = [entry.title, ...entry.aliases];
    const label =
      names.find((n) => n.toLowerCase().startsWith(q)) ??
      names.find((n) => n.toLowerCase().includes(q));
    if (!label) return [];
    const key = label.toLowerCase();
    return [{ entry, label, rank: key === q ? 0 : key.startsWith(q) ? 1 : 2 }];
  });
  return matches
    .sort(
      (a, b) => a.rank - b.rank || a.entry.title.localeCompare(b.entry.title),
    )
    .slice(0, 30);
}

export function CodexPicker({
  editor,
  entries,
}: {
  editor: Editor | null;
  entries: Entry[];
}) {
  const [match, show] = useState<ReturnType<typeof atCaret>>(null);
  const [index, select] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const dismissed = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!editor) return;
    const dismiss = () => show(null);
    const update = () => {
      select(0);
      const next = editor.view.hasFocus() ? atCaret(editor) : null;
      if (next && next.from === dismissed.current) return show(null);
      dismissed.current = null;
      show(next);
    };
    // Moving the caret should never reopen a dismissed picker.
    editor.on("selectionUpdate", dismiss);
    editor.on("update", update);
    editor.on("blur", dismiss);
    return () => {
      editor.off("selectionUpdate", dismiss);
      editor.off("update", update);
      editor.off("blur", dismiss);
    };
  }, [editor]);

  const items = match ? results(entries, match.query) : [];
  const active = Math.min(index, items.length - 1);
  function insert(entry: Entry) {
    if (!editor || !match || editor.isDestroyed) return;
    const current = atCaret(editor);
    show(null);
    if (
      !current ||
      current.from !== match.from ||
      current.to !== match.to ||
      current.query !== match.query
    )
      return;
    const { state, view } = editor;
    const mark = state.schema.marks.codexLink.create({ entry: entry.id });
    const tr = closeHistory(state.tr).insertText(
      entry.title,
      match.from,
      match.to,
    );
    tr.addMark(
      match.from,
      match.from + entry.title.length,
      mark,
    ).removeStoredMark(mark.type);
    view.dispatch(tr.scrollIntoView());
    view.focus();
    show(null);
  }
  useLayoutEffect(() => {
    const list = menu.current;
    if (!editor || !list || !match || active < 0) return;
    const dom = editor.view.dom;
    const viewport = window.visualViewport;
    function position() {
      if (!editor || !match || !list || editor.isDestroyed) return;
      const caret = editor.view.coordsAtPos(editor.state.selection.from);
      const top = viewport?.offsetTop ?? 0,
        left = viewport?.offsetLeft ?? 0;
      const width = viewport?.width ?? innerWidth,
        height = viewport?.height ?? innerHeight;
      const below = top + height - caret.bottom - 12,
        above = caret.top - top - 12;
      const up = below < 190 && above > below;
      list.style.width = Math.min(340, width - 20) + "px";
      list.style.maxHeight =
        Math.max(0, Math.min(290, up ? above : below)) + "px";
      list.style.left =
        Math.max(
          left + 10,
          Math.min(caret.left, left + width - list.offsetWidth - 10),
        ) + "px";
      list.style.top =
        (up ? caret.top - 6 - list.offsetHeight : caret.bottom + 6) + "px";
    }
    function key(e: KeyboardEvent) {
      if (composing(e) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)
        return;
      if (e.key === "Escape") {
        dismissed.current = match!.from;
        show(null);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp")
        select(
          (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
            items.length,
        );
      else if (e.key === "Enter" || e.key === "Tab")
        insert(items[active].entry);
      else return;
      e.preventDefault();
      e.stopPropagation();
    }
    position();
    const option = list.children[active] as HTMLElement;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (
      option.offsetTop + option.offsetHeight >
      list.scrollTop + list.clientHeight
    )
      list.scrollTop =
        option.offsetTop + option.offsetHeight - list.clientHeight;
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-controls", id);
    dom.setAttribute("aria-activedescendant", option.id);
    dom.addEventListener("keydown", key, true);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    return () => {
      dom.removeAttribute("aria-autocomplete");
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
      dom.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
    };
  });
  if (!editor || editor.isDestroyed || !match || !items.length) return null;
  return createPortal(
    <div
      ref={menu}
      className="codex-picker"
      id={id}
      role="listbox"
      aria-label={t("Codex suggestions")}
    >
      {items.map(({ entry, label }, i) => (
        <div
          key={entry.id}
          id={id + "-" + i}
          role="option"
          aria-selected={i === active}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => insert(entry)}
        >
          <span>
            {entry.title}
            {label !== entry.title && <small> · {label}</small>}
          </span>
          <small>{categoryName(entry.category)}</small>
        </div>
      ))}
    </div>,
    editor.view.dom.closest("dialog") ?? document.body,
  );
}
