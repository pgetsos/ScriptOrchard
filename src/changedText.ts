import type { Transaction } from "@tiptap/pm/state";
import { Mapping, StepMap } from "@tiptap/pm/transform";

/**
 * How places in the text move with a change. When somebody else writes in a
 * shared draft, the editor puts in the whole text again, and by that every
 * place would be gone. What is the same before and after tells the real change.
 */
export function movesOf(tr: Transaction): Mapping {
  const { before, doc, mapping } = tr;
  let whole = false;
  if (mapping.maps.length === 1)
    mapping.maps[0].forEach((from, to) => {
      whole = from === 0 && to === before.content.size;
    });
  if (!whole) return mapping;
  const start = before.content.findDiffStart(doc.content),
    end = before.content.findDiffEnd(doc.content);
  if (start === null || !end) return new Mapping();
  // Of two letters that are alike, both searches find the same one.
  const both = Math.max(0, start - Math.min(end.a, end.b));
  return new Mapping([
    new StepMap([start, end.a + both - start, end.b + both - start]),
  ]);
}
