import test from "node:test";
import assert from "node:assert/strict";
import { draftScript } from "../shared/drafting.ts";
import { parseScript, speakerLine } from "../shared/screenplay.ts";
import { toHtml } from "../shared/doc.ts";
import { random } from "./random.ts";

const beats = (text: string, names: string[] = []) =>
  parseScript(text, new Set(names)).beats.map((b) => [
    b.speaker,
    b.emotion,
    b.text,
  ]);
const cues = (text: string) =>
  parseScript(text).beats.flatMap((b) => b.cues.map((c) => [c.kind, c.value]));

test("a sentence with a colon names no speaker", () => {
  for (const text of [
    "He knew one thing: the door was open.",
    "He knew one thing:",
    "At 10:30 he left.",
    "See https://example.org for more.",
    "The sign read “Stop: danger”.",
  ]) {
    assert.deepEqual(beats(text), [["", "", text]]);
    assert.deepEqual(parseScript(text).issues, []);
    assert.equal(parseScript(text).warnings.length, 1);
  }
  assert.deepEqual(beats("Old man in the corner: Hi\nHe [sad]: No"), [
    ["Old man in the corner", "", "Hi"],
    ["He", "sad", "No"],
  ]);
  // A character of the project can be called anything.
  assert.deepEqual(beats("He who waits: Yes", ["He who waits"]), [
    ["He who waits", "", "Yes"],
  ]);
});

test("scene headings and transitions of a screenplay become cues", () => {
  assert.deepEqual(
    cues(
      "INT./EXT. CAR - DAY\nINT. MILL #12A#\nI/E VAN\nEST. PARIS\nCUT TO:\nFADE OUT.\nFADE IN: slowly\nSCENE — Attic\nx",
    ),
    [
      ["Location", "CAR - DAY"],
      ["Location", "MILL"],
      ["Location", "VAN"],
      ["Location", "PARIS"],
      ["Transition", "CUT TO"],
      ["Transition", "FADE OUT"],
      ["Transition", "FADE IN slowly"],
      ["Location", "Attic"],
    ],
  );
  assert.deepEqual(beats("Int. she said."), [["", "", "Int. she said."]]);
});

test("a chapter drafts as narration, except where a name speaks", () => {
  const body =
    "<h2>Dawn</h2><p>He knew one thing: it was open.</p><p>Nell: Hi.<br>One more thing: go.</p><p>KEEP OUT</p><p>He went in.</p><ul><li><p>Note this: [a] b</p></li></ul>";
  const text = draftScript({ html: true, body }, ["Nell"]);
  assert.deepEqual(beats(text), [
    ["", "", "Dawn"],
    ["", "", "He knew one thing: it was open."],
    ["Nell", "", "Hi."],
    ["", "", "One more thing: go."],
    ["", "", "KEEP OUT"],
    ["", "", "He went in."],
    ["", "", "Note this: [a] b"],
  ]);
  assert.deepEqual(parseScript(text).issues, []);
});

test("a screenplay scene drafts with its speakers", () => {
  const expected =
    "SCENE: INT./EXT. CAR - DAY\nRain falls.\nNell [low, to Tom]: Hi. There: you.\nNell [beat]: Bye.\nTRANSITION: CUT TO\nTOM: What?";
  const rows =
    "INT./EXT. CAR - DAY #3#|Rain falls.|NELL (V.O.)|(low, to [Tom])|Hi. There: you.|(beat)|Bye.|CUT TO:|TOM|What?".split(
      "|",
    );
  const html = rows.map((row) => "<p>" + row + "</p>").join("");
  assert.equal(draftScript({ html: true, body: html }, ["Nell"]), expected);
  // The same scene as an earlier release imported it.
  assert.equal(
    draftScript(
      {
        html: false,
        body: "INT./EXT. CAR - DAY #3#\n\nRain falls.\n\nNELL (V.O.)\n(low, to [Tom])\nHi. There: you.\n(beat)\nBye.\n\nCUT TO:\n\nTOM\nWhat?",
      },
      ["Nell"],
    ),
    expected,
  );
});

test("any prose drafts without errors, and no word is lost", () => {
  const r = random(23);
  const parts =
    "He|Nell|:|: |[|]|WAIT: -1|KEY: x|NARRATE:|enters|INT. |12:30|“so”|one thing|SFX:|(low)|.|!|TOM|@me|> a|~|=|&|<b>".split(
      "|",
    );
  for (let n = 0; n < 3000; n++) {
    const inline = Array.from({ length: 1 + r.below(5) }, () => ({
      text: r.pick(parts) + " ",
    }));
    // The first paragraphs keep the scene from being taken for a screenplay.
    const plain = Array.from({ length: 6 }, () => ({
      type: "paragraph" as const,
      inline: [{ text: "It rained." }],
    }));
    const body = toHtml([...plain, { type: "paragraph", inline }]);
    const text = draftScript({ html: true, body });
    if (/^SCENE: |TRANSITION: /m.test(text)) continue;
    const typed = inline.map((x) => x.text).join("");
    // Directions the writer typed are checked, as they are in the draft.
    if (/^\s*(?:WAIT|KEY|SFX|NARRATE):/.test(typed)) continue;
    assert.deepEqual(parseScript(text).issues, [], typed);
    const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, "");
    assert.ok(
      letters(text.replaceAll("NARRATE:", "")).endsWith(
        letters(typed.replaceAll("NARRATE:", "")),
      ),
      typed + "\n" + text,
    );
  }
});

test("the speaker tool offers only what the draft reads back", () => {
  assert.equal(speakerLine(" Nell ", " sad "), "Nell [sad]: ");
  for (const name of ["", "SCENE", "a:b", "a [b]", "Key", "x\ny", "He is"])
    assert.equal(speakerLine(name), undefined, name);
  assert.equal(speakerLine("N".repeat(101)), undefined);
});

test("a long hostile draft is read quickly", () => {
  const start = performance.now();
  for (const part of [":", "a:", "[", "x enters ", "a: [", " ", "INT. ", "\n:"])
    parseScript(part.repeat(200_000));
  assert.ok(performance.now() - start < 8000);
});
