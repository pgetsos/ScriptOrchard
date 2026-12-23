import assert from "node:assert/strict";
import { test } from "node:test";
import { english } from "../shared/message.ts";
import { recognise } from "../shared/recognise.ts";

const patterns = [
  "No answer from {host}. Check it.",
  "It returned {status}: {detail}. Check the key.",
  "It returned {status}: {detail}.",
  "It returned {status}.",
  "It stopped: {detail}",
];

test("a sentence saved in English gives its pattern and values back", () => {
  for (const [text, values] of [
    [patterns[0], { host: "127.0.0.1:80" }],
    [patterns[1], { status: "401", detail: "No: bad key. Ask {host}" }],
    [patterns[2], { status: "500", detail: "Out of memory. Later: more" }],
    [patterns[3], { status: "503" }],
    [patterns[4], { detail: "It returned 5." }],
  ] as const) {
    const said = english({ text, values });
    assert.deepEqual(recognise(said, patterns), { text, values });
  }
});

test("any other sentence stays unknown", () => {
  for (const said of [
    "",
    "It stopped: ",
    "It returned .",
    "No answer from . Check it.",
    "No answer from a. Check it. Now.",
    "Something else.",
  ])
    assert.equal(recognise(said, patterns), undefined, said);
  assert.equal(recognise("Saved.", ["Saved."]), undefined);
});
