import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import DOMPurify from "dompurify";
import { marked, Renderer, type Token } from "marked";
import { decodeEntities } from "../shared/text";
import { scriptHtml } from "../shared/script";
import type { Scene } from "../shared/model";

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
 * A scene as HTML, which still has to be sanitised. Screenplays that earlier
 * releases imported are stored as plain lines. Markdown would run a name and
 * a speech together, so each line becomes a paragraph of its own.
 */
export const sceneHTML = ({ html, body }: Pick<Scene, "body" | "html">) =>
  html ? body : (scriptHtml(body) ?? marked.parse(body, { async: false }));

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
  if (!view.pasteHTML(replyHTML(markdown, true)))
    throw Error("Could not insert the text here. Choose a position again.");
  view.dispatch(closeHistory(view.state.tr));
  editor.commands.focus(undefined, { scrollIntoView: true });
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
    for (const t of tokens) {
      const mark = markOf[t.type];
      const all = mark ? [...marks, mark] : marks;
      const children =
        "tokens" in t ? (t.tokens as Token[] | undefined) : undefined;
      if (children?.length && t.type !== "codespan") {
        walk(children, all);
        continue;
      }
      const text =
        t.type === "codespan"
          ? (t as { text: string }).text
          : t.type === "text" || t.type === "escape"
            ? decodeEntities((t as { text: string }).text)
            : t.type === "br"
              ? " "
              : t.raw;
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
