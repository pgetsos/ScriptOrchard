import { addText, isRun, type Block, type Inline } from "./doc.ts";

// A reader leaves a mark in the text where a note or a comment belongs, and
// puts the thing itself there once the text around it is known. No document
// can hold these marks, as the character is taken out of its text first.

const sign = "\ufdd0";
const pattern = new RegExp(sign + "([A-Za-z0-9-]{1,80})" + sign, "g");
export const markFor = (key: string) => sign + key + sign;
export const withoutMarks = (text: string) => text.replaceAll(sign, "");
/** A title without its marks, and the marks. */
export function splitMarks(text: string) {
  const marks = text.match(pattern) ?? [];
  return { text: text.replace(pattern, ""), marks: marks.join("") };
}

/**
 * Puts something in place of every mark. `put` gets its key and its position
 * as the editor counts, and returns what belongs there, if anything.
 */
export function placeMarks(
  blocks: Block[],
  put: (key: string, at: number) => Inline | undefined,
): Block[] {
  let at = 0;
  function line(inline: Inline[]) {
    const out: Inline[] = [];
    for (const part of inline) {
      if (!isRun(part)) {
        out.push(part);
        at++;
        continue;
      }
      if (!part.text.includes(sign)) {
        out.push(part);
        at += part.text.length;
        continue;
      }
      const { text, ...style } = part;
      let from = 0;
      for (const mark of text.matchAll(pattern)) {
        const before = text.slice(from, mark.index);
        addText(out, before, style);
        at += before.length;
        from = mark.index + mark[0].length;
        const thing = put(mark[1], at);
        if (thing) {
          out.push(thing);
          at++;
        }
      }
      addText(out, withoutMarks(text.slice(from)), style);
      at += text.length - from;
    }
    return out;
  }
  function walk(list: Block[]): Block[] {
    return list.flatMap((block): Block[] => {
      at++;
      let next: Block | undefined = block;
      switch (block.type) {
        case "paragraph":
        case "heading": {
          const inline = line(block.inline);
          // A line that held nothing but marks is gone with them.
          next =
            inline.length || !block.inline.length
              ? { ...block, inline }
              : undefined;
          break;
        }
        case "list":
          next = {
            ...block,
            items: block.items.map((item) => {
              at++;
              const inner = walk(item);
              at++;
              return inner;
            }),
          };
          break;
        case "quote":
          next = { ...block, blocks: walk(block.blocks) };
          break;
        case "table":
          next = {
            ...block,
            rows: block.rows.map((row) => {
              at++;
              const cells = row.map((cell) => {
                at++;
                const inner = walk(cell.blocks);
                at++;
                return { ...cell, blocks: inner };
              });
              at++;
              return cells;
            }),
          };
          break;
        case "code":
          next = { ...block, text: withoutMarks(block.text) };
          at += block.text.length;
          break;
        default:
          return [block];
      }
      if (next) at++;
      else at--;
      return next ? [next] : [];
    });
  }
  return walk(blocks);
}
