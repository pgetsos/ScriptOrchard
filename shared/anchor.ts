// Finds the passages that comments are about, in the editor, on the reading
// page and wherever else text comes in blocks.

/** The text of one paragraph and the position of its first character. */
export type Block = { text: string; at: number };
export type Place = { from: number; to: number };

const space = /\s/;
/**
 * Gives a function that finds a passage near a position. Spaces and the edges
 * of paragraphs don't count, so a passage over two paragraphs is found too.
 */
export function locator(blocks: Iterable<Block>) {
  let text = "";
  const places: number[] = [];
  for (const block of blocks)
    for (let i = 0; i < block.text.length; i++)
      if (!space.test(block.text[i])) {
        text += block.text[i];
        places.push(block.at + i);
      }
  return (quote: string, near: number): Place | undefined => {
    const wanted = quote.replace(/\s+/g, "");
    if (!wanted) return undefined;
    // The first character at or after the position.
    let low = 0,
      high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (places[middle] < near) low = middle + 1;
      else high = middle;
    }
    const after = text.indexOf(wanted, low),
      before = text.lastIndexOf(wanted, low);
    const far = (i: number) => (i < 0 ? Infinity : Math.abs(places[i] - near));
    const start = far(before) <= far(after) ? before : after;
    return start < 0
      ? undefined
      : { from: places[start], to: places[start + wanted.length - 1] + 1 };
  };
}
