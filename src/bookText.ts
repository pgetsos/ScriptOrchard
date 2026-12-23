import DOMPurify from "dompurify";
import { cleanHtml } from "../shared/clean";
import type { ReadingScene } from "../shared/reading";
import { t } from "./i18n";
import { sceneHTML } from "./sceneHtml";

/** Footnotes of a chapter, with the number that stands in the text. */
export type ShownNote = { id: string; n: number; html: string };

/**
 * The text of a scene for the reading page. `pass` is what the address of a
 * picture needs, because the browser asks for it without our headers. `first`
 * is the number of the first footnote: they go on through a chapter.
 */
export function bookText(
  scene: Pick<ReadingScene, "body" | "html">,
  pass: string,
  first: number,
) {
  // The cleaner lets only pictures through that this workspace stores.
  const text =
    DOMPurify.sanitize(cleanHtml(sceneHTML(scene)), {
      FORBID_TAGS: ["style", "svg"],
      RETURN_DOM_FRAGMENT: true,
    }) ?? document.createDocumentFragment();
  for (const picture of text.querySelectorAll("img")) {
    const src = picture.getAttribute("src") ?? "";
    picture.loading = "lazy";
    picture.decoding = "async";
    picture.src = src + "?" + pass;
  }
  for (const figure of text.querySelectorAll<HTMLElement>("figure[data-width]"))
    figure.style.setProperty("--picture-width", figure.dataset.width + "%");
  const notes: ShownNote[] = [];
  for (const note of text.querySelectorAll<HTMLElement>(
    "span[data-footnote]",
  )) {
    const id = note.dataset.footnote!,
      n = first + notes.length;
    notes.push({ id, n, html: note.innerHTML });
    const number = document.createElement("button");
    number.type = "button";
    number.id = "mention-" + id;
    number.dataset.note = id;
    number.textContent = String(n);
    number.setAttribute("aria-label", t("Footnote {n}", { n: String(n) }));
    const raised = document.createElement("sup");
    raised.append(number);
    note.replaceWith(raised);
  }
  return { text, notes };
}
