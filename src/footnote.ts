import { Node, type Editor } from "@tiptap/core";
import {
  DOMParser,
  DOMSerializer,
  Fragment,
  Slice,
  type Mark,
  type Node as PMNode,
  type Schema,
} from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { id } from "../shared/model";
import { noteId } from "../shared/text";
import { notify } from "./ui";
import { t } from "./i18n";

// A footnote stands in the text as one sign that carries its own text. So the
// caret, counts, search and everything else that looks at a paragraph see the
// sentence around it as one piece. Its number is only drawn, never stored.

export type Footnote = { id: string; html: string };
export const footnoteOf = (node: PMNode) => node.attrs as Footnote;
export const isFootnote = (node?: PMNode | null) =>
  node?.type.name === "footnote";

/** A page that loads nothing, to read HTML in. */
let quiet: Document | undefined;
const inert = () => (quiet ??= document.implementation.createHTMLDocument());

const readNotes = new WeakMap<Schema, Map<string, PMNode>>();
/** The text of a note as a document of its own. */
export function noteText(schema: Schema, source: string | Element): PMNode {
  const known = readNotes.get(schema) ?? new Map<string, PMNode>();
  readNotes.set(schema, known);
  const html = typeof source === "string" ? source : source.innerHTML;
  const old = known.get(html);
  if (old) return old;
  const box = inert().createElement("div");
  box.innerHTML = html;
  for (const inner of box.querySelectorAll("[data-footnote]"))
    inner.removeAttribute("data-footnote");
  const node = DOMParser.fromSchema(schema).parse(box, {
    topNode: schema.nodes.footnoteText.create(),
    preserveWhitespace: true,
  });
  if (known.size > 3000) known.clear();
  known.set(html, node);
  return node;
}
const noteDom = (schema: Schema, note: PMNode) =>
  DOMSerializer.fromSchema(schema).serializeFragment(note.content, {
    document: inert(),
  });
export function noteHtml(schema: Schema, note: PMNode) {
  const box = inert().createElement("div");
  box.append(noteDom(schema, note));
  return box.innerHTML;
}
/** The words of a note without formatting. */
export const noteWords = (schema: Schema, html: string) => {
  const note = noteText(schema, html);
  return note.textBetween(0, note.content.size, "\n", "\n");
};

/** The text of a footnote, which only its card shows as a document. */
export const FootnoteText = Node.create({
  name: "footnoteText",
  content: "(text | hardBreak)*",
  renderHTML: () => ["div", 0],
});

export type NotePlace = { pos: number; node: PMNode };
const holds = new WeakMap<PMNode, boolean>();
/** Every footnote of a document in reading order. */
export function notesOf(doc: PMNode) {
  const found: NotePlace[] = [];
  doc.descendants((node, pos) => {
    if (isFootnote(node)) found.push({ pos, node });
    if (!node.isTextblock) return !node.isLeaf;
    let some = holds.get(node);
    if (some === undefined)
      holds.set(node, (some = node.children.some(isFootnote)));
    return some;
  });
  return found;
}
export const findNote = (doc: PMNode, note: string) =>
  notesOf(doc).find(({ node }) => footnoteOf(node).id === note);

/** Asks for the card of the note with this id. */
export const askNote = "orchard:note";
/** What someone typed before the card was there. */
const early = new WeakMap<EditorView, string>();
export function earlyText(view: EditorView) {
  const text = early.get(view) ?? "";
  early.delete(view);
  return text;
}
export function openNote(view: EditorView, note: string) {
  if (view.editable) early.set(view, "");
  view.dom.dispatchEvent(new CustomEvent(askNote, { detail: note }));
}

/** A note can hold links, and HTML has no link within a link. */
const loose = (marks: readonly Mark[]) =>
  marks.filter((x) => x.type.name !== "link");

/** Puts a new footnote after the caret or the selection, and opens it. */
export function insertFootnote(editor: Editor) {
  const { selection, schema, tr } = editor.state;
  if (selection instanceof NodeSelection && isFootnote(selection.node)) {
    openNote(editor.view, footnoteOf(selection.node).id);
    return true;
  }
  const { $to } = selection,
    type = schema.nodes.footnote;
  const index = $to.index();
  if (!$to.parent.isTextblock || !$to.parent.canReplaceWith(index, index, type))
    return false;
  const note = type.create({ id: id(), html: "" }, null, loose($to.marks()));
  tr.insert($to.pos, note);
  tr.setSelection(NodeSelection.create(tr.doc, $to.pos));
  editor.view.dispatch(tr.scrollIntoView());
  openNote(editor.view, footnoteOf(note).id);
  return true;
}
/** The card in which someone writes a note of this editor. */
export const noteBeingWritten = new WeakMap<Editor, EditorView>();
/**
 * What a note of a shared draft says when everyone's letters are in it. The
 * text in the document can be the one of a single writer for a moment.
 */
export const sharedNotes = new WeakMap<
  Editor,
  {
    html: (note: string) => string | undefined;
    /** Holds a place in a note while others write. */
    hold: (note: string, pos: number) => () => number;
  }
>();
/** Whether an input method has a word open, in the text or in a note. */
export const isComposing = (editor: Editor) =>
  editor.view.composing || !!noteBeingWritten.get(editor)?.composing;

/** The command behind the menu and the shortcut. */
export function addFootnote(editor: Editor) {
  if (editor.isEditable && !insertFootnote(editor))
    notify(t("A footnote needs a line of text. Put the caret in one first."));
}
/**
 * Stores the text of a note. Returns whether the note is still there. `others`
 * says that nobody wrote it here, so Undo leaves it alone.
 */
export function writeNote(
  editor: Editor,
  note: string,
  html: string,
  others = false,
) {
  const { state, view } = editor;
  const found = findNote(state.doc, note);
  if (!found) return false;
  if (footnoteOf(found.node).html === html) return true;
  const { selection, tr } = state;
  tr.replaceWith(
    found.pos,
    found.pos + 1,
    found.node.type.create({ id: note, html }, null, found.node.marks),
  );
  // Replacing the sign moves whatever stood next to it.
  tr.setSelection(
    selection instanceof NodeSelection && selection.from === found.pos
      ? NodeSelection.create(tr.doc, found.pos)
      : selection instanceof TextSelection
        ? TextSelection.create(tr.doc, selection.anchor, selection.head)
        : selection.map(tr.doc, tr.mapping),
  );
  view.dispatch(others ? tr.setMeta("addToHistory", false) : tr);
  return true;
}
export function removeNote(editor: Editor, note: string) {
  const found = findNote(editor.state.doc, note);
  if (!found) return;
  const { tr } = editor.state;
  tr.delete(found.pos, found.pos + 1);
  tr.setSelection(TextSelection.create(tr.doc, found.pos));
  editor.view.dispatch(tr);
}

/** The same content with footnotes changed or left out. */
function mapNotes(
  content: Fragment,
  change: (note: PMNode) => PMNode,
): Fragment {
  const nodes: PMNode[] = [];
  let changed = false;
  content.forEach((node) => {
    const next = isFootnote(node)
      ? change(node)
      : node.childCount
        ? node.copy(mapNotes(node.content, change))
        : node;
    const same = next === node || (!!node.childCount && next.eq(node));
    if (!same) changed = true;
    nodes.push(same ? node : next);
  });
  return changed ? Fragment.fromArray(nodes) : content;
}
/** A copied note is a note of its own, so it gets an id of its own. */
export const freshNotes = (slice: Slice) => {
  const content = mapNotes(slice.content, (note) =>
    note.type.create({ ...note.attrs, id: id() }, null, loose(note.marks)),
  );
  return content === slice.content
    ? slice
    : new Slice(content, slice.openStart, slice.openEnd);
};
/** Repairs what an edit left behind: two notes with one id, or a linked note. */
function repaired(state: EditorState): Transaction | null {
  const seen = new Set<string>();
  let tr: Transaction | null = null;
  for (const { pos, node } of notesOf(state.doc)) {
    const note = footnoteOf(node);
    const known = seen.has(note.id) || !noteId.test(note.id);
    const marks = loose(node.marks);
    const own = known ? id() : note.id;
    seen.add(own);
    if (!known && marks.length === node.marks.length) continue;
    tr ??= state.tr;
    tr.replaceWith(
      pos,
      pos + 1,
      node.type.create({ ...note, id: own }, null, marks),
    );
  }
  if (tr)
    tr.setSelection(
      state.selection instanceof NodeSelection
        ? NodeSelection.create(tr.doc, state.selection.from)
        : TextSelection.create(
            tr.doc,
            state.selection.anchor,
            state.selection.head,
          ),
    );
  return tr;
}

/** Text for programs that only take plain text, with the notes below it. */
function plainText(slice: Slice, view: EditorView) {
  const texts: string[] = [];
  const body = slice.content.textBetween(
    0,
    slice.content.size,
    "\n\n",
    (leaf) => {
      if (leaf.type.name === "hardBreak") return "\n";
      if (!isFootnote(leaf)) return "";
      texts.push(noteWords(view.state.schema, footnoteOf(leaf).html));
      return "[" + texts.length + "]";
    },
  );
  // Nothing hands it on to the usual way.
  if (!texts.length) return "";
  return body + "\n\n" + texts.map((x, i) => `[${i + 1}] ${x}`).join("\n");
}

/** Takes letters typed while a note is selected. Returns whether it did. */
function typedAtNote(view: EditorView, text: string) {
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !isFootnote(selection.node))
    return false;
  if (early.has(view)) early.set(view, early.get(view) + text);
  else {
    behindNote(view);
    view.dispatch(view.state.tr.insertText(text).scrollIntoView());
  }
  return true;
}
/** Moves the caret behind a selected note, so that typing can't replace it. */
function behindNote(view: EditorView) {
  const { selection, doc, tr } = view.state;
  if (!(selection instanceof NodeSelection) || !isFootnote(selection.node))
    return false;
  view.dispatch(tr.setSelection(TextSelection.create(doc, selection.to)));
  return true;
}

/** Opens the note whose number someone clicked. */
function clickedNote(
  view: EditorView,
  _pos: number,
  node: PMNode,
  nodePos: number,
  event: MouseEvent,
) {
  if (!isFootnote(node) || event.button) return false;
  const { tr } = view.state;
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, nodePos)));
  openNote(view, footnoteOf(node).id);
  return true;
}

/** `before` says how many notes the chapter has in earlier scenes. */
export const footnote = (before: () => number) =>
  Node.create({
    name: "footnote",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    // Rules that replace typed signs count one character for it.
    renderText: () => "\ufffc",
    addAttributes: () => ({
      id: { default: "", rendered: false },
      html: { default: "", rendered: false },
    }),
    parseHTML() {
      return [
        {
          tag: "span[data-footnote]",
          priority: 60,
          getAttrs: (el) => {
            const { schema } = this.editor ?? {};
            const note = el.getAttribute("data-footnote") ?? "";
            if (!noteId.test(note)) return false;
            return {
              id: note,
              html: schema ? noteHtml(schema, noteText(schema, el)) : "",
            };
          },
        },
      ];
    },
    renderHTML({ node }) {
      const { id, html } = footnoteOf(node),
        { schema } = node.type;
      const dom = document.createElement("span");
      dom.setAttribute("data-footnote", id);
      dom.append(
        document.importNode(noteDom(schema, noteText(schema, html)), true),
      );
      return { dom };
    },
    addNodeView() {
      return ({ node, decorations, editor }) => {
        let note = node;
        const dom = document.createElement("span");
        const draw = (list: typeof decorations) => {
          const number = list.find((x) => x.spec.footnote)?.spec.footnote ?? "";
          dom.textContent = String(number);
          dom.setAttribute(
            "aria-label",
            t("Footnote {n}", { n: String(number) }),
          );
        };
        dom.className = "footnote-number";
        dom.setAttribute("role", "doc-noteref");
        // The caret reaches it while writing, the Tab key while reading.
        if (!editor.isEditable) dom.tabIndex = 0;
        dom.onkeydown = (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          openNote(editor.view, footnoteOf(note).id);
        };
        draw(decorations);
        return {
          dom,
          update(node, list) {
            if (!isFootnote(node)) return false;
            note = node;
            draw(list);
            return true;
          },
          stopEvent: () => false,
          ignoreMutation: () => true,
        };
      };
    },
    addKeyboardShortcuts() {
      const step =
        (dir: -1 | 1) =>
        ({ editor }: { editor: Editor }) => {
          const { selection, doc, tr } = editor.state;
          if (!selection.empty) return false;
          const { $from } = selection;
          const node = dir < 0 ? $from.nodeBefore : $from.nodeAfter;
          if (!node || !isFootnote(node) || !footnoteOf(node).html)
            return false;
          // One press selects a note, the next removes it with its text.
          const pos = dir < 0 ? $from.pos - 1 : $from.pos;
          editor.view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)));
          return true;
        };
      return {
        Enter: ({ editor }) => {
          const { selection } = editor.state;
          if (
            !(selection instanceof NodeSelection) ||
            !isFootnote(selection.node)
          )
            return false;
          openNote(editor.view, footnoteOf(selection.node).id);
          return true;
        },
        Backspace: step(-1),
        Delete: step(1),
      };
    },
    addProseMirrorPlugins() {
      let last: { doc?: PMNode; before?: number; set?: DecorationSet } = {};
      return [
        new Plugin({
          appendTransaction(changes, _old, state) {
            // Text of the project is shown as it is, whatever it holds.
            if (
              !changes.some((x) => x.docChanged) ||
              changes.some((x) => x.getMeta("preventUpdate"))
            )
              return null;
            return repaired(state);
          },
          props: {
            decorations({ doc }) {
              const start = before();
              if (last.doc === doc && last.before === start) return last.set;
              const set = DecorationSet.create(
                doc,
                notesOf(doc).map(({ pos }, i) =>
                  Decoration.node(
                    pos,
                    pos + 1,
                    {},
                    { footnote: start + i + 1 },
                  ),
                ),
              );
              last = { doc, before: start, set };
              return set;
            },
            transformPasted: freshNotes,
            clipboardTextSerializer: plainText,
            handleClickOn: clickedNote,
            // The second click closes the card, so it opens it again.
            handleDoubleClickOn: clickedNote,
            handleTripleClickOn: clickedNote,
            handleTextInput: (view, _from, _to, text) =>
              typedAtNote(view, text),
            handleDOMEvents: {
              // Phones and some keyboards send no key for a letter.
              beforeinput(view, event) {
                const { inputType, data } = event as InputEvent;
                if (inputType !== "insertText" || !data) return false;
                if (!typedAtNote(view, data)) return false;
                event.preventDefault();
                return true;
              },
              compositionstart(view) {
                behindNote(view);
                return false;
              },
            },
          },
        }),
      ];
    },
  });
