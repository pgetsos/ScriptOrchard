import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { pictureOf, readAlt } from "./figure";
import { footnoteOf, isFootnote, noteHtml, noteText } from "./footnote";

// Every text of a scene and where it stands: paragraphs, footnotes and the
// descriptions of pictures. A paragraph reads as if its footnotes were not
// there, so a phrase is found whether or not a number stands in it.

export type TextPlace = {
  text: string;
  /** Where the text starts, or the footnote or picture that holds it. */
  pos: number;
  inside?: "note" | "description";
  /** Where footnotes were left out of the text. */
  gaps: readonly number[];
};
/** A part of a text: in the document, and within a note or description. */
export type Spot = {
  from: number;
  to: number;
  inner?: { kind: "note" | "description"; from: number; to: number };
};

const leaf = (node: PMNode) =>
  isFootnote(node) ? "" : node.type.name === "hardBreak" ? "\n" : "\ufffc";
const read = new WeakMap<PMNode, { text: string; gaps: number[] }>();
/** The text of a paragraph without its footnotes. */
export function paragraphText(node: PMNode) {
  let known = read.get(node);
  if (known) return known;
  const text = node.textBetween(0, node.content.size, undefined, leaf),
    gaps: number[] = [];
  node.forEach((child, offset) => {
    if (isFootnote(child)) gaps.push(offset - gaps.length);
  });
  read.set(node, (known = { text, gaps }));
  return known;
}
export function textPlaces(doc: PMNode) {
  const list: TextPlace[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "figure" && pictureOf(node).alt)
      list.push({
        text: pictureOf(node).alt!,
        pos,
        inside: "description",
        gaps: [],
      });
    if (!node.isTextblock) return;
    if (node.content.size) list.push({ ...paragraphText(node), pos: pos + 1 });
    node.forEach((child, offset) => {
      if (!isFootnote(child)) return;
      const note = noteText(node.type.schema, footnoteOf(child).html);
      list.push({
        ...paragraphText(note),
        pos: pos + 1 + offset,
        inside: "note",
      });
    });
    return false;
  });
  return list;
}
/** Where a match in one of these texts stands. */
export function spotOf(place: TextPlace, at: number, length: number): Spot {
  const { pos, gaps, inside } = place,
    end = at + length;
  if (inside) {
    // A footnote is one sign. A figure has its caption inside.
    return {
      from: pos,
      to: pos + 1,
      inner: { kind: inside, from: at, to: end },
    };
  }
  return {
    from: pos + at + gaps.filter((x) => x <= at).length,
    to: pos + end + gaps.filter((x) => x < end).length,
  };
}

/** The footnotes in a part of the text. */
function notesWithin(doc: PMNode, from: number, to: number) {
  const notes: PMNode[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (isFootnote(node) && pos >= from && pos < to) notes.push(node);
  });
  return notes;
}
/** Replaces words in a paragraph. Footnotes among them move behind the new. */
export function replaceWords(
  tr: Transform,
  from: number,
  to: number,
  text: string,
) {
  const { schema } = tr.doc.type,
    $from = tr.doc.resolve(from);
  const notes = notesWithin(tr.doc, from, to);
  const marks =
    $from.parentOffset < $from.parent.content.size && !$from.textOffset
      ? ($from.nodeAfter?.marks ?? $from.marks())
      : $from.marks();
  const nodes = [...(text ? [schema.text(text, marks)] : []), ...notes];
  if (nodes.length) tr.replaceWith(from, to, nodes);
  else tr.delete(from, to);
}
/** Replaces a match wherever it is. */
export function replaceSpot(tr: Transaction, spot: Spot, text: string) {
  const { from, to, inner } = spot;
  if (!inner) return replaceWords(tr, from, to, text);
  const node = tr.doc.nodeAt(from);
  if (inner.kind === "note") {
    if (!isFootnote(node)) return;
    const { schema } = node!.type,
      old = footnoteOf(node!);
    const change = new Transform(noteText(schema, old.html));
    replaceWords(change, inner.from, inner.to, text);
    const html = noteHtml(schema, change.doc);
    tr.replaceWith(
      from,
      to,
      node!.type.create({ ...old, html }, null, node!.marks),
    );
    return;
  }
  if (node?.type.name !== "figure") return;
  const alt = pictureOf(node).alt ?? "";
  tr.setNodeMarkup(from, null, {
    ...node.attrs,
    alt: readAlt(alt.slice(0, inner.from) + text + alt.slice(inner.to)),
  });
}
