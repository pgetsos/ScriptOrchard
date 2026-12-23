import { mergeAttributes, Node, type Editor } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
} from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { pictureId } from "../shared/doc";
import { figurePaste } from "./figurePaste";
import { language, t } from "./i18n";
import { pictureSource } from "./pictureSource";

// A picture in the text of a scene: a block of its own with a caption. Its
// HTML is described in shared/clean.ts, and every export reads the same.

export type Align = "left" | "center" | "right";
export type Picture = {
  src: string;
  /** Empty for decoration, null while nobody has described the picture. */
  alt: string | null;
  /** Its own size in pixels. */
  width: number | null;
  height: number | null;
  /** Its width on the page in percent of the text. Null means all of it. */
  percent: number | null;
  /** Null means centred. */
  align: Align | null;
};
const none: Picture = {
  src: "",
  alt: null,
  width: null,
  height: null,
  percent: null,
  align: null,
};
export const pictureOf = (node: PMNode) => node.attrs as Picture;

/** The address of a picture as scenes keep it, or "" for one from elsewhere. */
function ownAddress(src: string) {
  let path = src;
  // Copied from a page of this workspace, it names the server and the project.
  if (src.startsWith(location.origin + "/"))
    path = src.slice(location.origin.length);
  path = path.replace(/\?book=[^?#]*$/, "");
  return pictureId(path) ? path : "";
}
const pixels = (value: string | null) =>
  /^[1-9]\d{0,5}$/.test(value ?? "") ? Number(value) : null;

/** A description as the cleaner on the server takes it, without < and >. */
export const readAlt = (text: string) =>
  text.replaceAll("<", "‹").replaceAll(">", "›").slice(0, 2000);

/** What an <img> says, or false for a picture this workspace doesn't have. */
function readImage(img: Element | null) {
  const src = ownAddress(img?.getAttribute("src") ?? "");
  if (!img || !src) return false;
  return {
    ...none,
    src,
    alt: img.hasAttribute("alt") ? readAlt(img.getAttribute("alt")!) : null,
    width: pixels(img.getAttribute("width")),
    height: pixels(img.getAttribute("height")),
  };
}
/** Reads a figure with one picture. Any other is read as the text in it. */
function readFigure(figure: HTMLElement) {
  const images = figure.querySelectorAll("img"),
    captions = figure.querySelectorAll("figcaption");
  const picture = images.length === 1 && readImage(images[0]);
  if (!picture || captions.length > 1) return false;
  const loose = [...figure.childNodes].some(
    (x) => x !== captions[0] && !!x.textContent?.trim(),
  );
  if (loose || figure.querySelector("table,figure figure")) return false;
  const width = figure.dataset.width ?? "",
    align = figure.dataset.align ?? "";
  return {
    ...picture,
    percent: /^(?:[1-9]\d|100)$/.test(width) ? Number(width) : null,
    align: /^(?:left|center|right)$/.test(align) ? (align as Align) : null,
  };
}

/** Attributes that TipTap must not write by itself. */
const silent = (value: unknown) => ({ default: value, rendered: false });

export const FigureCaption = Node.create({
  name: "figureCaption",
  content: "(text | hardBreak)*",
  // Commands that change the kind of a block leave the caption alone.
  isolating: true,
  defining: true,
  parseHTML: () => [{ tag: "figcaption", context: "figure/" }],
  renderHTML: () => ["figcaption", 0],
});

export const Figure = Node.create({
  name: "figure",
  group: "block",
  content: "figureCaption",
  isolating: true,
  defining: true,
  draggable: true,
  // Nothing goes between a picture and its caption.
  allowGapCursor: false,
  addAttributes: () =>
    Object.fromEntries(
      Object.entries(none).map(([key, value]) => [key, silent(value)]),
    ),
  parseHTML: () => [
    { tag: "img", context: "figure/", ignore: true },
    { tag: "figure", getAttrs: readFigure },
    { tag: "img", getAttrs: readImage },
  ],
  renderHTML({ node, HTMLAttributes }) {
    const { src, alt, width, height, percent, align } = pictureOf(node);
    const figure = document.createElement("figure");
    for (const [key, value] of Object.entries(
      mergeAttributes(HTMLAttributes, {
        "data-width": percent,
        "data-align": align,
      }),
    ))
      if (value != null) figure.setAttribute(key, String(value));
    const img = document.createElement("img");
    for (const [key, value] of Object.entries({ src, alt, width, height }))
      if (value != null) img.setAttribute(key, String(value));
    figure.append(img);
    // An empty caption is not written down.
    const written = !!node.firstChild?.childCount;
    return {
      dom: figure,
      contentDOM: written ? figure : document.createElement("figure"),
    };
  },
  addNodeView() {
    return ({ node, editor, getPos }) =>
      new FigureView(node, editor, getPos as () => number | undefined);
  },
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => leaveCaption(editor),
      Backspace: ({ editor }) => selectFromCaption(editor),
      Delete: ({ editor }) => keepNeighbours(editor),
    };
  },
  addProseMirrorPlugins() {
    return [figureKeys(), figurePaste(this.editor.schema)];
  },
});

/** The figure around a place in the text. */
function around($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--)
    if ($pos.node(depth).type.name === "figure")
      return { node: $pos.node(depth), pos: $pos.before(depth) };
}
/** The picture that is selected, or whose caption someone is in. */
export function activeFigure({ selection }: EditorState) {
  if (selection instanceof NodeSelection)
    return selection.node.type.name === "figure"
      ? { node: selection.node, pos: selection.from }
      : undefined;
  const found = around(selection.$from);
  return found && found.pos === around(selection.$to)?.pos ? found : undefined;
}

/** Changes what is known about a picture and keeps the selection. */
export function changePicture(
  editor: Editor,
  pos: number,
  change: Partial<Picture>,
) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "figure") return false;
  const { tr, selection } = editor.state;
  tr.setNodeMarkup(pos, null, { ...node.attrs, ...change });
  if (selection instanceof NodeSelection && selection.from === pos)
    tr.setSelection(NodeSelection.create(tr.doc, pos));
  editor.view.dispatch(tr);
  return true;
}
export function removePicture(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "figure") return;
  const { tr } = editor.state;
  tr.delete(pos, pos + node.nodeSize);
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos), -1));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

/** Return in a caption starts a paragraph below the picture. */
function leaveCaption(editor: Editor) {
  const { selection, schema } = editor.state;
  const figure = activeFigure(editor.state);
  if (!figure) return false;
  if (selection instanceof NodeSelection) {
    openPicture(editor.view, figure.pos);
    return true;
  }
  const after = figure.pos + figure.node.nodeSize,
    { tr } = editor.state;
  tr.insert(after, schema.nodes.paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, after + 1));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}
/** Backspace at the start of a caption selects the picture first. */
function selectFromCaption(editor: Editor) {
  const { selection, doc, tr } = editor.state;
  if (!selection.empty || selection.$from.parentOffset) return false;
  const inside = around(selection.$from);
  const $before = doc.resolve(
    selection.$from.depth ? selection.$from.before() : 0,
  );
  const pos =
    inside?.pos ??
    ($before.nodeBefore?.type.name === "figure"
      ? $before.pos - $before.nodeBefore.nodeSize
      : undefined);
  if (pos === undefined) return false;
  const { parent } = selection.$from;
  // An empty line below a picture goes away, as it does below text.
  if (!inside && !parent.childCount && parent.type.name === "paragraph")
    tr.delete($before.pos, $before.pos + parent.nodeSize);
  editor.view.dispatch(
    tr.setSelection(NodeSelection.create(tr.doc, pos)).scrollIntoView(),
  );
  return true;
}
/** Delete at the end of a caption doesn't pull the next paragraph into it. */
function keepNeighbours(editor: Editor) {
  const { selection } = editor.state;
  return (
    selection.empty &&
    !!around(selection.$from) &&
    selection.$from.parentOffset === selection.$from.parent.content.size
  );
}

/** Puts the caret at the end of the caption when a picture is selected. */
export function intoCaption(view: EditorView) {
  const { selection, doc, tr } = view.state;
  if (
    !(selection instanceof NodeSelection) ||
    selection.node.type.name !== "figure"
  )
    return false;
  view.dispatch(tr.setSelection(TextSelection.create(doc, selection.to - 2)));
  return true;
}
function typedAtPicture(view: EditorView, text: string) {
  if (!intoCaption(view)) return false;
  view.dispatch(view.state.tr.insertText(text).scrollIntoView());
  return true;
}
/** Typing while a picture is selected writes its caption, and never over it. */
const figureKeys = () =>
  new Plugin({
    props: {
      handleClickOn(view, _pos, node, nodePos, event) {
        if (
          node.type.name !== "figure" ||
          !(event.target instanceof HTMLImageElement)
        )
          return false;
        const { tr } = view.state;
        view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, nodePos)));
        return true;
      },
      handleDoubleClickOn(view, _pos, node, nodePos, event) {
        if (
          node.type.name !== "figure" ||
          !view.editable ||
          !(event.target instanceof HTMLImageElement)
        )
          return false;
        openPicture(view, nodePos);
        return true;
      },
      handleTextInput: (view, _from, _to, text) => typedAtPicture(view, text),
      handleDOMEvents: {
        // Phones and some keyboards send no key for a letter.
        beforeinput(view, event) {
          const { inputType, data } = event as InputEvent;
          if (inputType !== "insertText" || !data) return false;
          if (!typedAtPicture(view, data)) return false;
          event.preventDefault();
          return true;
        },
        compositionstart(view) {
          intoCaption(view);
          return false;
        },
      },
    },
  });

/** The event that asks for the details of the picture at a place. */
export const askPicture = "orchard:picture";
export function openPicture(view: EditorView, pos: number) {
  view.dom.dispatchEvent(new CustomEvent(askPicture, { detail: pos }));
}

/** Draws a picture with its caption in the editor. */
class FigureView {
  dom = document.createElement("figure");
  contentDOM = document.createElement("div");
  private img = document.createElement("img");
  private hint = document.createElement("button");
  private gone = document.createElement("span");
  private node: PMNode;
  private shown = "";
  constructor(node: PMNode, editor: Editor, getPos: () => number | undefined) {
    this.node = node;
    this.contentDOM.className = "picture-caption";
    this.img.draggable = false;
    this.img.decoding = "async";
    this.gone.className = "picture-gone";
    this.gone.contentEditable = "false";
    this.gone.hidden = true;
    this.hint.type = "button";
    this.hint.className = "picture-hint";
    this.hint.contentEditable = "false";
    this.hint.textContent = t("Describe this picture");
    this.contentDOM.dataset.placeholder = t("Write a caption");
    // The words around it can be in another language and direction.
    this.hint.lang = this.gone.lang = language;
    this.hint.dir = this.gone.dir = document.documentElement.dir || "ltr";
    this.hint.onclick = () => {
      const pos = getPos();
      if (pos !== undefined) openPicture(editor.view, pos);
    };
    this.img.onerror = () => this.missing(true);
    this.img.onload = () => this.missing(false);
    // A copy of it reached this project after the text did.
    this.dom.addEventListener("orchard:arrived", () => {
      this.shown = "";
      this.draw();
    });
    this.dom.append(this.img, this.gone, this.hint, this.contentDOM);
    this.draw();
  }
  private missing(gone: boolean) {
    this.img.hidden = gone;
    this.gone.hidden = !gone;
    const { alt } = pictureOf(this.node);
    this.gone.textContent =
      (navigator.onLine
        ? t("This picture is missing.")
        : t("This picture shows when you are online.")) +
      (alt ? " " + alt : "");
  }
  private draw() {
    const { src, alt, width, height, percent, align } = pictureOf(this.node);
    if (src !== this.shown) {
      this.shown = src;
      void pictureSource(src).then((address) => {
        if (this.shown === src) this.img.src = address;
      });
    }
    this.img.alt = alt ?? "";
    for (const [key, value] of Object.entries({ width, height }))
      if (value) this.img.setAttribute(key, String(value));
      else this.img.removeAttribute(key);
    this.dom.dataset.align = align ?? "center";
    this.dom.style.setProperty("--picture-width", (percent ?? 100) + "%");
    // Where nobody can write, the style sheet hides it.
    this.hint.hidden = alt !== null;
    this.contentDOM.classList.toggle(
      "is-blank",
      !this.node.firstChild?.childCount,
    );
  }
  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.draw();
    return true;
  }
  // The buttons and the picture belong to this view, the caption does not.
  ignoreMutation(change: { type: string; target: globalThis.Node }) {
    return (
      change.type !== "selection" && !this.contentDOM.contains(change.target)
    );
  }
  stopEvent(event: Event) {
    return this.hint.contains(event.target as globalThis.Node);
  }
}
