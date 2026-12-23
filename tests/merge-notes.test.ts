import assert from "node:assert/strict";
import test from "node:test";
import { decide } from "../shared/conflicts.ts";
import { describe } from "../shared/questions.ts";
import { merge3 } from "../shared/merge.ts";
import { blank, newScene, type Project } from "../shared/model.ts";
import { noteParts, wordsWithNotes } from "../shared/noteParts.ts";

const project = blank();
function book(...bodies: string[]): Project {
  const p = structuredClone(project);
  p.acts[0].chapters[0].scenes = bodies.map((body, i) => ({
    ...newScene(),
    id: "scene-" + i,
    html: true,
    body,
  }));
  return p;
}
const scenes = (p: Project) => p.acts[0].chapters[0].scenes.map((s) => s.body);
const ids = (p: Project) =>
  scenes(p).flatMap((x) => noteParts(x).map((note) => note.id));
const noted = (words: string, text = "A note.") =>
  `<p>The lantern<span data-footnote="note-0001">${text}</span> ${words}.</p>`;
const rain = "<p>Rain fell on the roof.</p>",
  anna = "<p>Anna slept.</p>";

test("a footnote that a merge puts in two places gets a second id", () => {
  const base = book(noted("went out") + rain, anna),
    edited = book(noted("burned") + rain, anna);
  for (const moved of [
    book(rain + noted("went out"), anna),
    book(rain, noted("went out") + anna),
  ]) {
    const merged = merge3(base, moved, edited);
    assert.deepEqual(ids(merged.project), ["note-0001", "note-0001-2"]);
    // Another page that merges the same versions gets the same text.
    assert.deepEqual(
      scenes(merge3(base, moved, edited).project),
      scenes(merged.project),
    );
    const other = merge3(base, edited, moved).project;
    assert.equal(new Set(ids(other)).size, ids(other).length);
  }
});

test("versions of a footnote can be told apart and both be kept", () => {
  const base = book(noted("went out") + rain);
  const { project: merged } = merge3(
    base,
    book(noted("went out", "Mine &amp; new.") + rain),
    book(noted("went out", "Theirs.") + rain),
  );
  const question = describe(merged, merged.conflicts![0]);
  assert.equal(question.mine, "The lantern [Mine & new.] went out.");
  assert.equal(question.theirs, "The lantern [Theirs.] went out.");
  assert.equal(question.formatting, false);
  assert.equal(question.editable, false);
  assert.equal(decide(merged, question.id, "both"), undefined);
  assert.deepEqual(ids(merged), ["note-0001", "note-0001-2"]);
  assert.equal(
    scenes(merged)[0],
    noted("went out", "Theirs.") +
      noted("went out", "Mine &amp; new.").replace("0001", "0001-2") +
      rain,
  );
});

test("a passage reads with its notes and pictures", () => {
  const read = (html: string) =>
    wordsWithNotes(html).trim().replace(/\n+/g, "\n");
  assert.equal(
    read(
      noted("burned") +
        '<figure><img src="/api/media/12345678" alt="A &quot;lamp&quot;"><figcaption>Lit</figcaption></figure>',
    ),
    'The lantern [A note.] burned.\n[Picture: A "lamp"]\nLit',
  );
  assert.equal(read("<p>Plain.</p>"), "Plain.");
});
