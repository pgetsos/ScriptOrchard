import { test } from "node:test";
import assert from "node:assert/strict";
import { splitBlocks } from "../src/revision.ts";

test("a revision is split into its paragraphs", () => {
  assert.deepEqual(
    splitBlocks(
      '<p></p><p title="a > b">One “two”</p>\n<p></p>loose<hr>' +
        "<ul><li><p>3</p></li></ul>",
    ),
    [
      {
        html: '<p></p><p title="a > b">One “two”</p><p></p>',
        text: 'One "two"',
      },
      { html: "<p>loose</p>", text: "loose" },
      { html: "<hr>", text: "" },
      { html: "<ul><li><p>3</p></li></ul>", text: "3" },
    ],
  );
  assert.deepEqual(splitBlocks("<p></p>"), [{ html: "<p></p>", text: "" }]);
});

test("damaged HTML doesn't hold up the page", () => {
  for (const piece of ["<a", '<a "', "<a x='", "<!--", "<p>", "</p>"]) {
    const start = performance.now();
    splitBlocks(piece.repeat(50_000));
    assert.ok(performance.now() - start < 2000, piece);
  }
});
