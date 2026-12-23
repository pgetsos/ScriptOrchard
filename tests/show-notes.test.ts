import assert from "node:assert/strict";
import { test } from "node:test";
import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { changeTo } from "../src/showText.ts";

const schema = getSchema([
  StarterKit,
  Node.create({
    name: "footnote",
    group: "inline",
    inline: true,
    atom: true,
    addAttributes: () => ({ id: {}, html: {} }),
  }),
]);
/** A paragraph, in which "1" and "2" stand for footnotes. */
const line = (text: string, notes: string[] = ["One.", "Two."]) =>
  schema.nodes.doc!.create(null, [
    schema.nodes.paragraph!.create(
      null,
      (text.match(/[12]|[^12]+/g) ?? []).map((part) =>
        /[12]/.test(part)
          ? schema.nodes.footnote!.create({
              id: "note-000" + part,
              html: notes[Number(part) - 1],
            })
          : schema.text(part),
      ),
    ),
  ]);
const noteAt = (doc: PMNode, id: string) => {
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.attrs.id === id) at = pos;
  });
  return at;
};

test("a word that others change right beside a footnote leaves the note alone", () => {
  for (const [before, after] of [
    ["The lantern1 burned.", "The lanterns1 burned."],
    ["The lantern1 burned.", "The lamp1 burned."],
    ["The1 lantern burned.", "The1 old lantern burned."],
    ["Lit1by night.", "Lit1at night."],
    ["Lit12 by night.", "List12 by night."],
    ["1Lit.", "1Unlit."],
    ["Unlit1", "Lit1"],
  ]) {
    const next = line(after);
    let state = EditorState.create({ doc: line(before) });
    // The caret stands right behind the note.
    const note = noteAt(state.doc, "note-0001");
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, note + 1)),
    );
    const tr = changeTo(state, next);
    assert.ok(state.apply(tr).doc.eq(next), after);
    assert.equal(tr.mapping.mapResult(note).deleted, false, after);
    assert.equal(tr.mapping.map(note), noteAt(next, "note-0001"), after);
    assert.equal(
      state.apply(tr).selection.head,
      noteAt(next, "note-0001") + 1,
      after,
    );
  }
});

test("a footnote that others edit, move or remove is shown as they left it", () => {
  for (const [before, after, notes] of [
    ["The lantern1 burned.", "The lantern1 burned.", ["Another text.", ""]],
    ["The lantern1 burned.", "The lanterns1 burned.", ["Another text.", ""]],
    ["The lantern1 burned.", "The lanterns burned.", undefined],
    ["The lantern burned.", "The lanterns1 burned.", undefined],
    ["A1 and b2.", "A2 and b1.", undefined],
    ["A12.", "A21.", undefined],
  ] as const) {
    const next = line(after, notes && [...notes]),
      state = EditorState.create({ doc: line(before) });
    assert.ok(state.apply(changeTo(state, next)).doc.eq(next), after);
  }
});
