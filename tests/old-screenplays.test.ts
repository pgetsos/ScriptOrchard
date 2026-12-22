import test from "node:test";
import assert from "node:assert/strict";
import { htmlText } from "../shared/text.ts";
import { isScript, scriptHtml } from "../shared/script.ts";
import { sceneElements } from "../shared/scenes.ts";
import { random } from "./random.ts";

// Releases up to 0.12.0 stored imported Fountain scenes as plain lines.
const old =
  "The door opens.\n\nSAM (V.O.)\n(low)\nHello\nthere, *friend*.\n\nMARA ^\nI _said_ no.\n\n> THE END <\n\n!BANG\n\nCUT TO:";

test("a screenplay imported by an earlier release opens line by line", () => {
  const html = scriptHtml(old)!;
  assert.deepEqual(htmlText(html).split(/\n+/).filter(Boolean), [
    "The door opens.",
    "SAM (V.O.)",
    "(low)",
    "Hello",
    "there, friend.",
    "MARA ^",
    "I said no.",
    "THE END",
    "!BANG",
    "CUT TO:",
  ]);
  assert.match(html, /<p>SAM \(V\.O\.\)<\/p><p>\(low\)<\/p>/);
  assert.match(html, /<p style="text-align: center">THE END<\/p>/);
});

test("opening an old screenplay scene keeps what every line is", () => {
  const { pick, below } = random(41);
  const lines = [
    "SAM",
    "MARA (O.S.)",
    "@McCLANE",
    "LEE ^",
    "(beat)",
    "Hello there.",
    "~La la la",
    "BANG!",
    "!SMASH",
    "He waits & <watches>.",
    "CUT TO:",
    "> FADE TO BLACK.",
    "> THE END <",
    ".OPENING TITLES",
    "...and then nothing.",
    "INT. KITCHEN - DAY",
    "I *never* said \\*that\\*.",
    "  ",
    "",
    "",
    "",
  ];
  let scripts = 0;
  for (let n = 0; n < 4000; n++) {
    const body = Array.from({ length: 1 + below(14) }, () => pick(lines)).join(
      "\n",
    );
    const html = scriptHtml(body);
    if (html === undefined) continue;
    scripts++;
    assert.deepEqual(
      sceneElements({ html: true, body: html }),
      sceneElements({ html: false, body }),
      JSON.stringify(body) + "\n" + html,
    );
  }
  assert.ok(scripts > 1000);
});

test("Markdown prose is not taken for a screenplay", () => {
  for (const body of [
    "He read the sign.\n\nKEEP OUT\nTrespassers will be _shot_.\n\nHe went on.\n\nIt rained.\n\nIt poured.",
    "# PART ONE\n\nIt began.",
    "She wrote:\n\n- MILK\n- EGGS",
    "Int. she said. That was all.",
    "EST. 1888\n\nThe _old_ mill stood empty.",
    "**No!** he said.\nAnd left.",
    "",
  ])
    assert.equal(isScript(body), false, body);
});
