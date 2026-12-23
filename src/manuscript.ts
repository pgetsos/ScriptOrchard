import DOMPurify from "dompurify";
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
  return DOMPurify.sanitize(sceneHTML(scene), {
    FORBID_TAGS: ["img", "style", "svg"],
  });
}
