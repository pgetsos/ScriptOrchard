import { locator, type Place } from "../shared/anchor";

// Places in a scene that is only shown, counted the way the editor does: every
// character is one, and so is each beginning and end of a block.
const blocks = new Set(
  "P,H1,H2,H3,H4,H5,H6,UL,OL,LI,BLOCKQUOTE,PRE,TABLE,TR,TD,TH,FIGURE,FIGCAPTION".split(
    ",",
  ),
);
const single = new Set(["BR", "HR", "IMG"]);
type Run = { node: Text; at: number; block: number };
export type Passage = { quote: string; from: number };

export function shownText(root: Element) {
  const runs: Run[] = [];
  let at = 0,
    block = 0;
  function walk(parent: Node) {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        // Line breaks between the tags are not part of the text.
        if (!node.data.trim() && node.data.includes("\n")) continue;
        runs.push({ node, at, block });
        at += node.length;
      } else if (node instanceof HTMLElement && node.dataset.note) {
        // The number of a footnote is no part of the sentence around it.
        at++;
      } else if (node instanceof Element) {
        const own = blocks.has(node.tagName);
        // To the editor, a picture is its figure, which always has a caption.
        const picture = node.tagName === "IMG" && !!node.closest("figure");
        if (node.tagName === "FIGURE" && !node.querySelector("figcaption"))
          at += 2;
        if (own || (single.has(node.tagName) && !picture)) {
          at++;
          block++;
        }
        walk(node);
        if (own) {
          at++;
          block++;
        }
      }
    }
  }
  walk(root);
  const locate = locator(runs.map(({ node, at }) => ({ text: node.data, at })));
  const holding = (at: number) =>
    runs.findLast((run) => run.at <= at && at <= run.at + run.node.length);
  function range({ from, to }: Place) {
    const first = holding(from),
      last = holding(to - 1);
    if (!first || !last) return undefined;
    const found = document.createRange();
    found.setStart(first.node, from - first.at);
    found.setEnd(last.node, to - last.at);
    return found;
  }
  return {
    /** The part of the page that a comment is about. */
    find({ quote, from }: Passage) {
      const place = locate(quote, from);
      return place && range(place);
    },
    /** The passage that somebody selected, or nothing. */
    selected(selection: Range): Passage | undefined {
      let quote = "",
        from = -1,
        last = -1;
      for (const { node, at, block } of runs) {
        if (!selection.intersectsNode(node)) continue;
        const start =
            node === selection.startContainer ? selection.startOffset : 0,
          end =
            node === selection.endContainer ? selection.endOffset : node.length;
        let text = node.data.slice(start, end);
        if (from < 0) {
          const rest = text.trimStart();
          if (!rest) continue;
          from = at + start + text.length - rest.length;
          text = rest;
        } else if (block !== last) quote += " ";
        quote += text;
        last = block;
      }
      quote = quote.trimEnd();
      return quote ? { quote, from } : undefined;
    },
  };
}
