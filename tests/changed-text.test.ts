import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema, Slice } from "@tiptap/pm/model";

import { EditorState } from "@tiptap/pm/state";
import { movesOf } from "../src/changedText.ts";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "text*" },
    text: {},
  },
});
const text = (...lines: string[]) =>
  schema.node(
    "doc",
    null,
    lines.map((x) => schema.node("paragraph", null, x ? [schema.text(x)] : [])),
  );
/** The change of somebody else, as a shared draft gets it. */
function whole(before: string[], after: string[]) {
  const { tr } = EditorState.create({ doc: text(...before) });
  return tr.replace(
    0,
    tr.doc.content.size,
    new Slice(text(...after).content, 0, 0),
  );
}

test("places stay with their words when a whole text is put in again", () => {
  const before = ["First one.", "The lantern went out.", "Last one."],
    from = 13 + "The ".length;
  const now = (after: string[]) => {
    const tr = whole(before, after),
      moves = movesOf(tr);
    const at = moves.map(from, 1),
      to = moves.map(from + "lantern".length, -1);
    return to > at ? tr.doc.textBetween(at, to) : "";
  };
  assert.equal(now(before), "lantern");
  assert.equal(now(["Before.", ...before]), "lantern");
  assert.equal(now(["First one, two.", before[1], before[2]]), "lantern");
  assert.equal(
    now([before[0], "The old lantern went out.", before[2]]),
    "lantern",
  );
  assert.equal(now([before[0], "The lantern went out!", before[2]]), "lantern");
  assert.equal(
    now([before[0], "The laantern went out.", before[2]]),
    "laantern",
  );
  // It is gone when it was really deleted.
  assert.equal(now([before[0], "The went out.", before[2]]), "");
  assert.equal(now([""]), "");
});

test("letters that are alike don't confuse the places", () => {
  const tr = whole(["aaa", "bbb"], ["aaaa", "bbb"]),
    moves = movesOf(tr);
  assert.equal(moves.map(6), 7);
  assert.equal(moves.map(1), 1);
  const less = movesOf(whole(["aaaa", "bbb"], ["aaa", "bbb"]));
  assert.equal(less.map(7), 6);
  assert.equal(less.map(1), 1);
});

test("other changes move places as always", () => {
  const { tr } = EditorState.create({ doc: text("One two.", "Three.") });
  tr.insertText("a", 1).insertText("b", 12);
  assert.equal(movesOf(tr), tr.mapping);
});
