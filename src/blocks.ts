import { scanHtml } from "../shared/text.ts";

// Editor HTML as a list of blocks that keep every character of the original,
// so putting the blocks back together always gives the same HTML.

export const voidTags = new Set(["br", "hr", "img", "wbr", "col", "input"]);
export type Block = {
  /** Tag name, or "" for text outside any element. */
  name: string;
  /** The opening tag as written, without spaces around it. */
  tag: string;
  open: string;
  inner: string;
  close: string;
  /** open + inner + close */
  raw: string;
};

/** Split HTML into its outermost elements. Damaged HTML gives fewer blocks. */
export function blocksOf(html: string): Block[] {
  const blocks: Block[] = [];
  let lead = "",
    depth = 0,
    start = 0,
    inside = 0,
    name = "",
    tag = "";
  function push(block: Omit<Block, "raw">) {
    const open = lead + block.open;
    lead = "";
    blocks.push({ ...block, open, raw: open + block.inner + block.close });
  }
  /** Text between blocks. Space alone stays with the block before it. */
  function loose(to: number) {
    const text = html.slice(start, to);
    start = to;
    if (!text) return;
    const last = blocks.at(-1);
    if (text.trim())
      push({ name: "", tag: "", open: "", inner: text, close: "" });
    else if (last) {
      last.close += text;
      last.raw += text;
    } else lead += text;
  }
  scanHtml(
    html,
    () => {},
    (found, closing, source, at) => {
      const end = at + source.length;
      const alone = voidTags.has(found) || source.endsWith("/>");
      if (!depth) {
        if (closing) return;
        loose(at);
        if (alone) {
          push({
            name: found,
            tag: source,
            open: source,
            inner: "",
            close: "",
          });
          start = end;
        } else {
          depth = 1;
          name = found;
          tag = source;
          inside = end;
        }
        return;
      }
      if (alone) return;
      depth += closing ? -1 : 1;
      if (depth) return;
      push({
        name,
        tag,
        open: tag,
        inner: html.slice(inside, at),
        close: source,
      });
      start = end;
    },
  );
  loose(html.length);
  if (lead) push({ name: "", tag: "", open: "", inner: "", close: "" });
  return blocks;
}
