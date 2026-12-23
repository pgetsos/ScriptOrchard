import { diffArrays } from "diff";
import * as Y from "yjs";

/** A tag, an entity or a character is never half written. */
const signs = (html: string): string[] =>
  html.match(/<[^>]*>|&#?\w{1,10};|[\ud800-\udbff][\udc00-\udfff]|[^]/g) ?? [];
/** How many letters the document has for one of them. */
const size = (sign: string) =>
  /^<(?!br)/.test(sign) ? 0 : /^[<&]./.test(sign) ? 1 : sign.length;

/**
 * Holds the place behind so many letters of a shared text. Returns how many
 * stand before it now. What others write there goes behind it.
 */
export function hold(text: Y.Text, letters: number) {
  let index = 0,
    before = 0;
  for (const sign of signs(text.toString())) {
    if (before >= letters) break;
    before += size(sign);
    index += sign.length;
  }
  const place = Y.createRelativePositionFromTypeIndex(text, index, -1);
  return () => {
    const now = Y.createAbsolutePositionFromRelativePosition(place, text.doc!);
    return signs(text.toString().slice(0, now?.index ?? 0)).reduce(
      (sum, sign) => sum + size(sign),
      0,
    );
  };
}

/**
 * Changes a shared text only where it differs. `behind` says how many letters
 * stand behind the caret. A letter can be the same as the next one, which
 * somebody else is writing at, and must not take its place.
 */
export function rewrite(text: Y.Text, html: string, behind = 0) {
  const old = signs(text.toString()),
    next = signs(html);
  while (old.length && next.length && old.at(-1) === next.at(-1)) {
    const letters = size(next.at(-1)!);
    if (letters > behind) break;
    behind -= letters;
    old.pop();
    next.pop();
  }
  const parts = diffArrays(old, next, { timeout: 100 });
  if (!parts) {
    text.delete(0, text.length);
    return text.insert(0, html);
  }
  let at = 0;
  for (const { added, removed, value } of parts) {
    const part = value.join("");
    if (removed) text.delete(at, part.length);
    else {
      if (added) text.insert(at, part);
      at += part.length;
    }
  }
}
