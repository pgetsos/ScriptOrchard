import test from "node:test";
import assert from "node:assert/strict";
import { locator } from "../shared/anchor.ts";

test("a passage is found where it is nearest, also across paragraphs", () => {
  const blocks = [
    { text: "The lamp. The lamp again.", at: 1 },
    { text: "", at: 28 },
    { text: "And the lamp.", at: 30 },
  ];
  const find = locator(blocks);
  const read = (quote: string, near: number) => {
    const place = find(quote, near);
    if (!place) return;
    return blocks
      .map(({ text, at }) =>
        text.slice(Math.max(0, place.from - at), Math.max(0, place.to - at)),
      )
      .filter(Boolean)
      .join("|");
  };
  assert.deepEqual(find("The lamp", 0), { from: 1, to: 9 });
  assert.deepEqual(find("The lamp", 9), { from: 11, to: 19 });
  assert.deepEqual(find("The lamp", 1e9), { from: 11, to: 19 });
  assert.deepEqual(find("lamp", 33), { from: 38, to: 42 });
  assert.equal(read("again.\nAnd the", 12), "again.|And the");
  assert.equal(find("lantern", 3), undefined);
  assert.equal(find(" \n", 3), undefined);
  assert.equal(locator([])("a", 0), undefined);
});

test("long and repetitive text takes no time", () => {
  const start = performance.now();
  const find = locator([{ text: "a".repeat(300_000), at: 1 }]);
  for (let i = 0; i < 300; i++)
    assert.ok(find("a".repeat(2000), i * 1000) !== undefined);
  assert.equal(find("a".repeat(1999) + "b", 150_000), undefined);
  assert.ok(performance.now() - start < 5000);
});
