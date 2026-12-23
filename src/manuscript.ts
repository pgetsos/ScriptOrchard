import DOMPurify from "dompurify";
import { cleanHtml } from "../shared/clean";
import type { Scene } from "../shared/model";
import { sceneHTML } from "./sceneHtml";
import { unwrapped } from "./unwrapped";

export const manuscriptLinks = {
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  isAllowedUri: (url: string) => /^https?:\/\//i.test(url),
};

/** A scene as HTML that is safe to show. Older scenes are Markdown. */
export function safeBody(scene: Pick<Scene, "body" | "html">) {
  const html = sceneHTML(scene),
    pictures = /<img/i.test(html);
  // The cleaner keeps only pictures that this workspace stores.
  return DOMPurify.sanitize(pictures ? cleanHtml(html) : html, {
    FORBID_TAGS: ["style", "svg", ...(pictures ? [] : ["img"])],
  });
}
/** The same for an editor, which has to be told to keep every space. */
export const editorBody = (scene: Pick<Scene, "body" | "html">) =>
  unwrapped(safeBody(scene));
export const keepSpaces = { preserveWhitespace: true } as const;
