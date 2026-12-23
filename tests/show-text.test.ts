import { test } from "node:test";
import assert from "node:assert/strict";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Node as PMNode, type Mark } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { changeTo } from "../src/showText.ts";

const schema = getSchema([StarterKit]);
const { nodes, marks } = schema;
const p = (...text: (string | PMNode)[]) =>
  nodes.paragraph!.create(
    null,
    text
      .filter((x) => x !== "")
      .map((x) => (typeof x === "string" ? schema.text(x) : x)),
  );
const doc = (...content: PMNode[]) => nodes.doc!.create(null, content);
/** The state with the caret at "|", which is taken out. */
function at(...content: PMNode[]) {
  const whole = doc(...content);
  let caret = -1;
  whole.descendants((node, pos) => {
    if (node.isText && node.text!.includes("|"))
      caret = pos + node.text!.indexOf("|");
  });
  const state = EditorState.create({ doc: whole });
  const tr = state.tr.delete(caret, caret + 1);
  return state.apply(tr.setSelection(TextSelection.create(tr.doc, caret)));
}
const around = (state: EditorState) => {
  const { $head } = state.selection;
  const text = $head.parent.textBetween(0, $head.parent.content.size);
  return (
    text.slice(0, $head.parentOffset) + "|" + text.slice($head.parentOffset)
  );
};

test("the caret stays at its words while others write around it", () => {
  const before = at(
    p("The tide turned."),
    p("Anna| slept."),
    p("Morning came."),
  );
  for (const [next, caret] of [
    [
      doc(
        p("Rain fell."),
        p("The tide turned slowly."),
        p("Then Anna slept badly."),
        p("Morning came late."),
      ),
      "Then Anna| slept badly.",
    ],
    [
      doc(p("The tide turned."), p("Dear Anna slept."), p("Morning broke.")),
      "Dear Anna| slept.",
    ],
    [doc(p("Anna slept.")), "Anna| slept."],
    [
      doc(
        nodes.blockquote!.create(null, p("New.")),
        p("The tide turned."),
        p("Anna slept."),
      ),
      "Anna| slept.",
    ],
  ] as const) {
    const after = before.apply(changeTo(before, next));
    assert.ok(after.doc.eq(next));
    assert.equal(around(after), caret);
  }
});

test("the caret stays in a word that others change", () => {
  const bold = marks.bold!.create();
  for (const [before, next, caret] of [
    // A word that is only half written is taken out again, or gets an end.
    [p("Rain|The tide turned."), p("The tide turned."), "|The tide turned."],
    [p("The ti|de turned."), p("The tides turned."), "The ti|des turned."],
    [p("The un|tide turned."), p("The untidy turned."), "The un|tidy turned."],
    [p("Go 🚀|🌊 now."), p("Go 🚀🌕 now."), "Go 🚀|🌕 now."],
    [p("Go 🌊|🚀 now."), p("Go 🌕🚀 now."), "Go 🌕|🚀 now."],
    // The same letters with another formatting are another text.
    [p("A ti|de."), p("A ", schema.text("tides", [bold]), "."), undefined],
  ] as const) {
    const state = at(before);
    const after = state.apply(changeTo(state, doc(next)));
    assert.ok(after.doc.eq(doc(next)));
    if (caret) assert.equal(around(after), caret);
  }
});

test("any version can follow any other", () => {
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const words = "tide moon Anna the, slept. 日本 שלום 👩‍🚀 a a b".split(" ");
  const kinds: (Mark | undefined)[] = [
    undefined,
    undefined,
    marks.bold!.create(),
    marks.italic!.create(),
  ];
  const line = () =>
    Array.from({ length: random(5) }, () => {
      const mark = kinds[random(4)];
      return random(12)
        ? schema.text(
            words[random(words.length)]! + " ",
            mark ? [mark] : undefined,
          )
        : nodes.hardBreak!.create();
    });
  const block = (depth = 0): PMNode => {
    const kind = random(depth > 1 ? 5 : 9);
    if (kind < 4) return p(...line());
    if (kind === 4)
      return nodes.heading!.create({ level: 1 + random(3) }, line());
    if (kind === 5) return nodes.horizontalRule!.create();
    if (kind === 6)
      return nodes.blockquote!.create(
        null,
        Array.from({ length: 1 + random(2) }, () => block(depth + 1)),
      );
    return nodes[kind === 7 ? "bulletList" : "orderedList"]!.create(
      null,
      Array.from({ length: 1 + random(3) }, () =>
        nodes.listItem!.create(null, [p(...line())]),
      ),
    );
  };
  const change = (list: readonly PMNode[]) =>
    list.flatMap((node) => {
      const kind = random(8);
      return kind === 0
        ? []
        : kind === 1
          ? [node, block()]
          : kind === 2
            ? [block()]
            : [node];
    });
  for (let i = 0; i < 1500; i++) {
    const old = Array.from({ length: 1 + random(6) }, () => block());
    let next = random(3) ? change(old) : old.map(() => block());
    if (!next.length) next = [p()];
    const state = EditorState.create({ doc: doc(...old) }),
      goal = doc(...next);
    const tr = changeTo(state, goal);
    assert.ok(tr.doc.eq(goal), `${state.doc} became ${tr.doc}, not ${goal}`);
    tr.doc.check();
  }
});
