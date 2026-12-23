import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Selection, TextSelection } from "@tiptap/pm/state";
import DOMPurify from "dompurify";
import { marked, Renderer, type Token } from "marked";
import { scriptHtml } from "../shared/script";
import { decodeEntities } from "../shared/text";
import { notify } from "./Notices";
import { t } from "./i18n";

export { sceneHTML } from "./sceneHtml";

// Generated Markdown becomes sanitised rich text before it reaches the
// manuscript, so paragraphs, emphasis and lists survive an insertion.

const renderer = new Renderer();
// Do not let generated HTML load remote resources or alter the workspace.
export const escapeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
renderer.html = ({ text }) => escapeText(text);
renderer.image = ({ text }) => escapeText(text);

// ProseMirror treats ordinary web HTML as an open slice and may merge the
// first heading or list into the paragraph at the caret. Close whole blocks,
// while allowing a single prose paragraph to fit into the current sentence.
export function clipboardHTML(root: HTMLElement) {
  const first = root.firstElementChild;
  if (
    first &&
    (root.childElementCount > 1 ||
      first.matches("h1,h2,h3,h4,h5,h6,ul,ol,pre,blockquote,table,hr"))
  ) {
    first.setAttribute("data-pm-slice", "0 0 []");
  }
  return root.innerHTML;
}

const replyTags = [
  "p",
  "br",
  "strong",
  "em",
  "del",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "pre",
  "code",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "a",
];

/** Markdown as sanitised HTML for display, copying and insertion. */
export function replyHTML(text: string, clipboard = false) {
  const fragment = DOMPurify.sanitize(
    marked.parse(text, { async: false, breaks: true, renderer }),
    {
      RETURN_DOM_FRAGMENT: true,
      ALLOWED_TAGS: replyTags,
      ALLOWED_ATTR: ["href", "start"],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
    },
  );
  if (!fragment) return escapeText(text);
  for (const a of fragment.querySelectorAll("a")) {
    if (!/^https?:\/\//i.test(a.getAttribute("href") || ""))
      a.removeAttribute("href");
    else {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
  }
  const root = document.createElement("div");
  root.append(fragment);
  return clipboard ? clipboardHTML(root) : root.innerHTML;
}

/**
 * Markdown as HTML the scene editor stores. The editor has three heading
 * levels; deeper headings become level 3.
 */
export function editorHTML(markdown: string) {
  const script = scriptHtml(markdown);
  if (script !== undefined) return script;
  const html = replyHTML(markdown)
    .replace(/<(\/?)h[4-6]\b/gi, "<$1h3")
    .replace(/ target="_blank" rel="noopener noreferrer"/g, "");
  return html;
}

/**
 * Put generated Markdown into the editor at a range, through the same parser
 * as paste. One Undo removes the whole insertion.
 */
export function insertMarkdown(
  editor: Editor,
  range: { from: number; to: number },
  markdown: string,
) {
  const view = editor.view;
  const size = view.state.doc.content.size;
  const from = Math.min(range.from, size),
    to = Math.min(range.to, size);
  view.dispatch(
    closeHistory(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, from, to),
      ),
    ),
  );
  const kept = keepsakes(view.state.doc, from, to);
  const { doc } = view.state;
  if (!view.pasteHTML(replyHTML(markdown, true)))
    throw Error("Could not insert the text here. Choose a position again.");
  if (kept.length)
    putBack(view, kept, to + view.state.doc.content.size - doc.content.size);
  view.dispatch(closeHistory(view.state.tr));
  editor.commands.focus(undefined, { scrollIntoView: true });
}

/** The footnotes and pictures in a passage, which new text can't contain. */
function keepsakes(doc: PMNode, from: number, to: number) {
  const found: PMNode[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    const whole = pos >= from && pos + node.nodeSize <= to;
    if (whole && /^(?:footnote|figure)$/.test(node.type.name)) found.push(node);
    return node.type.name !== "figure";
  });
  return found;
}
/** Puts them after the text that replaced their passage. */
function putBack(view: Editor["view"], kept: PMNode[], end: number) {
  const { tr, doc } = view.state;
  const { $from } = Selection.near(
    doc.resolve(Math.max(0, Math.min(end, doc.content.size))),
    -1,
  );
  const notes = kept.filter((x) => x.isInline),
    pictures = kept.filter((x) => !x.isInline);
  const index = $from.index();
  if (notes.length && !$from.parent.canReplaceWith(index, index, notes[0].type))
    pictures.unshift(doc.type.schema.nodes.paragraph.create(null, notes));
  else tr.insert($from.pos, notes);
  if (pictures.length) {
    // Below the outermost block, where a picture always fits.
    const below = $from.depth ? $from.after(1) : $from.pos;
    tr.insert(tr.mapping.map(below), pictures);
  }
  view.dispatch(tr);
  notify(
    t(
      "The footnotes and pictures of that passage are kept at the end of the new text.",
    ),
  );
}

type Inline = {
  type: "text";
  text: string;
  marks?: { type: string }[];
};
const markOf: Record<string, string> = {
  em: "italic",
  strong: "bold",
  del: "strike",
  codespan: "code",
};
/** Inline Markdown (emphasis, strong, code, strikethrough) as editor text nodes. */
export function inlineContent(markdown: string): Inline[] {
  const out: Inline[] = [];
  const walk = (tokens: Token[], marks: string[]) => {
    for (const token of tokens) {
      const mark = markOf[token.type];
      const all = mark ? [...marks, mark] : marks;
      const children =
        "tokens" in token ? (token.tokens as Token[] | undefined) : undefined;
      if (children?.length && token.type !== "codespan") {
        walk(children, all);
        continue;
      }
      const text =
        token.type === "codespan"
          ? (token as { text: string }).text
          : token.type === "text" || token.type === "escape"
            ? decodeEntities((token as { text: string }).text)
            : token.type === "br"
              ? " "
              : token.raw;
      if (!text) continue;
      out.push({
        type: "text",
        text,
        ...(all.length ? { marks: all.map((type) => ({ type })) } : {}),
      });
    }
  };
  walk(marked.Lexer.lexInline(markdown), []);
  return out;
}
