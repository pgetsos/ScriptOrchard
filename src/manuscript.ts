import DOMPurify from "dompurify";
import { cleanHtml } from "../shared/clean";
import type { Scene } from "../shared/model";
import { sceneHTML } from "./sceneHtml";

export const manuscriptLinks = {
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  isAllowedUri: (url: string) => /^https?:\/\//i.test(url),
};

/** A scene as the editor opens it. Older scenes are Markdown. */
export function safeBody(scene: Pick<Scene, "body" | "html">) {
  const html = sceneHTML(scene),
    pictures = /<img/i.test(html);
  // The cleaner keeps only pictures that this workspace stores.
  return DOMPurify.sanitize(pictures ? cleanHtml(html) : html, {
    FORBID_TAGS: ["style", "svg", ...(pictures ? [] : ["img"])],
  });
}
