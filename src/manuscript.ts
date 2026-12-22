import DOMPurify from "dompurify";
import { marked } from "marked";
import type { Scene } from "../shared/model";

export const manuscriptLinks = {
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  isAllowedUri: (url: string) => /^https?:\/\//i.test(url),
};

/** A scene as the editor opens it. Older scenes are Markdown. */
export function safeBody(scene: Pick<Scene, "body" | "html">) {
  return DOMPurify.sanitize(
    scene.html ? scene.body : marked.parse(scene.body, { async: false }),
    { FORBID_TAGS: ["img", "style", "svg"] },
  );
}
