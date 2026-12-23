import { diffArrays, diffWordsWithSpace } from "diff";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

// Shows a newer version of the text by changing only the places that differ,
// so the caret and the selection stay at their words.

type Edit = { from: number; to: number; slice: Slice };
type Hunk = { from: number; to: number; newFrom: number; newTo: number };

/** Turns the parts of a comparison into the ranges that differ. */
function hunks(
  parts: { added?: boolean; removed?: boolean; count?: number }[],
  length: (part: any) => number,
) {
  const list: Hunk[] = [];
  let at = 0,
    newAt = 0,
    open: Hunk | undefined;
  for (const part of parts) {
    const size = length(part);
    if (!part.added && !part.removed) {
      at += size;
      newAt += size;
      open = undefined;
      continue;
    }
    if (!open)
      list.push((open = { from: at, to: at, newFrom: newAt, newTo: newAt }));
    if (part.removed) open.to = at += size;
    else open.newTo = newAt += size;
  }
  return list;
}
const known = new Map<string, string>();
/** Each footnote as a sign of its own, so that one with new text differs. */
function sign(leaf: PMNode) {
  if (leaf.type.name !== "footnote") return "\ufffc";
  const key = JSON.stringify(leaf.attrs);
  if (!known.has(key)) {
    if (known.size >= 6000) known.clear();
    known.set(key, String.fromCharCode(0xe000 + known.size));
  }
  return known.get(key)!;
}
const text = (node: PMNode) =>
  node.textBetween(0, node.content.size, undefined, sign);

/**
 * Leaves out the letters that a changed word keeps, or a caret between them
 * would move to the end of the word.
 */
function trimmed(h: Hunk, old: PMNode, next: PMNode): Hunk {
  const a = text(old).slice(h.from, h.to),
    b = text(next).slice(h.newFrom, h.newTo);
  const most = Math.min(a.length, b.length);
  let start = 0,
    end = 0;
  while (start < most && a[start] === b[start]) start++;
  // Never between the two halves of one character.
  if (/[\ud800-\udbff]/.test(a[start - 1] ?? "")) start--;
  while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  if (/[\udc00-\udfff]/.test(a.at(-end) ?? "") && end) end--;
  const kept = (from: number, newFrom: number, size: number) =>
    old.slice(from, from + size).eq(next.slice(newFrom, newFrom + size));
  // The same letters can have another formatting.
  if (!kept(h.from, h.newFrom, start)) start = 0;
  if (!kept(h.to - end, h.newTo - end, end)) end = 0;
  return {
    from: h.from + start,
    to: h.to - end,
    newFrom: h.newFrom + start,
    newTo: h.newTo - end,
  };
}

const vocabulary = (node: PMNode) =>
  new Set(text(node).match(/[\p{L}\p{N}]+/gu));
/** Whether two blocks are versions of the same one: they share most words. */
function versions() {
  const known = new Map<PMNode, Set<string>>();
  const words = (node: PMNode) => {
    let set = known.get(node);
    if (!set) known.set(node, (set = vocabulary(node)));
    return set;
  };
  return (a: PMNode, b: PMNode) => {
    if (a === b) return true;
    if (a.type !== b.type || a.isLeaf) return false;
    const [few, many] = [words(a), words(b)].sort((x, y) => x.size - y.size);
    let shared = 0;
    for (const word of few) if (many.has(word)) shared++;
    return shared > 0 && shared * 2 >= few.size;
  };
}

/** Compares what is in two nodes. `start` is where the content begins. */
function compare(
  old: PMNode,
  next: PMNode,
  start: number,
  edits: Edit[],
): boolean {
  if (old.isTextblock && next.isTextblock) {
    const parts = diffWordsWithSpace(text(old), text(next), { timeout: 60 });
    if (!parts) return false;
    for (const hunk of hunks(parts, (p: { value: string }) => p.value.length)) {
      const h = trimmed(hunk, old, next);
      edits.push({
        from: start + h.from,
        to: start + h.to,
        slice: next.slice(h.newFrom, h.newTo),
      });
    }
    return true;
  }
  const a = [...old.children],
    b = [...next.children];
  const starts = [start];
  for (const node of a) starts.push(starts.at(-1)! + node.nodeSize);
  const count = (part: { count: number }) => part.count;
  /** Goes into blocks that belong together, one by one. */
  const pairs = (from: number, newFrom: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const x = a[from + i],
        y = b[newFrom + i];
      if (!x.sameMarkup(y) || x.isLeaf)
        edits.push({
          from: starts[from + i],
          to: starts[from + i + 1],
          slice: new Slice(Fragment.from(y), 0, 0),
        });
      else if (!compare(x, y, starts[from + i] + 1, edits)) return false;
    }
    return true;
  };
  const parts = diffArrays(a, b, {
    comparator: (x, y) => x === y || x.eq(y),
    timeout: 60,
  });
  if (!parts) return false;
  for (const h of hunks(parts, count)) {
    const inner = diffArrays(
      a.slice(h.from, h.to),
      b.slice(h.newFrom, h.newTo),
      { comparator: versions(), timeout: 60 },
    );
    if (!inner) return false;
    let at = h.from,
      newAt = h.newFrom;
    const rest = hunks(inner, count);
    // The blocks between two differences are versions of each other.
    for (const r of [...rest, undefined]) {
      const until = r ? h.from + r.from : h.to;
      if (!pairs(at, newAt, until - at)) return false;
      if (!r) break;
      const removed = r.to - r.from,
        added = r.newTo - r.newFrom;
      newAt = h.newFrom + r.newFrom;
      if (removed === added) {
        if (!pairs(until, newAt, removed)) return false;
      } else
        edits.push({
          from: starts[until],
          to: starts[until + removed],
          slice: new Slice(Fragment.from(b.slice(newAt, newAt + added)), 0, 0),
        });
      at = h.from + r.to;
      newAt += added;
    }
  }
  return true;
}

/** A transaction that turns the document into `next`. */
export function changeTo(state: EditorState, next: PMNode): Transaction {
  const { doc } = state;
  const edits: Edit[] = [];
  try {
    if (compare(doc, next, 0, edits)) {
      const tr = state.tr;
      // From the end, so the places of the earlier ones stay right.
      for (const { from, to, slice } of edits.reverse())
        tr.step(new ReplaceStep(from, to, slice));
      // Words can be the same and their formatting not.
      if (tr.doc.eq(next)) return tr;
    }
  } catch {
    // The two are nested too differently.
  }
  const start = doc.content.findDiffStart(next.content),
    end = doc.content.findDiffEnd(next.content);
  if (start === null || !end) return state.tr;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  try {
    const tr = state.tr.replace(
      start,
      end.a + overlap,
      next.slice(start, end.b + overlap),
    );
    if (tr.doc.eq(next)) return tr;
  } catch {}
  return state.tr.replaceWith(0, doc.content.size, next.content);
}
