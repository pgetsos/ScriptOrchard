import { test } from "node:test";
import assert from "node:assert/strict";
import {
  audit,
  open,
  passages,
  type Passage,
  type Results,
} from "../src/audit.ts";

const part = (key: string, text: string): Passage => ({
  key,
  scene: key,
  name: "Scene " + key,
  label: { text: "Scene " + key, values: {} },
  text,
});
/** Runs a check, with scripted answers that may change the manuscript. */
async function check(
  parts: Passage[],
  results: Results,
  answer: (
    p: Passage,
  ) => { content: string; stopped?: string; truncated?: boolean } | void,
) {
  const state = {
    parts,
    results,
    asked: [] as string[],
    prompts: [] as string[],
  };
  let error = "";
  await audit({
    read: () => state.parts,
    results: () => state.results,
    record: (next) => (state.results = next),
    async send(p, prompt) {
      state.asked.push(p.key);
      state.prompts.push(prompt);
      return answer.call(state, p) ?? { content: "Fine " + p.key };
    },
    progress: () => {},
  }).catch((e) => (error = e.message));
  return { ...state, error };
}

test("editing during a check neither stops it nor repeats it forever", async () => {
  const parts = [part("a", "One"), part("b", "Two"), part("c", "Three")];
  let edits = 0;
  const run = await check(parts, {}, function (this: any) {
    // Someone types in the first scene all the time.
    this.parts = [part("a", "One " + ++edits), ...this.parts.slice(1)];
  } as any);
  assert.deepEqual(run.asked, ["a", "b", "c"]);
  assert.deepEqual(
    run.parts.filter((p) => open(p, run.results)).map((p) => p.key),
    ["a"],
  );
  // The next run looks at that one only, and knows the others.
  const next = await check(run.parts, run.results, () => {});
  assert.deepEqual(next.asked, ["a"]);
  const again = await check(next.parts, next.results, () => {});
  assert.deepEqual(again.asked, []);
});

test("later passages see what was found in earlier ones", async () => {
  const run = await check([part("a", "One"), part("b", "Two")], {}, () => {});
  assert.doesNotMatch(run.prompts[0], /Fine/);
  assert.match(run.prompts[1], /Scene a Fine a\nScene b\nTwo$/);
});

test("what was found stays when a check ends early", async () => {
  const parts = [part("a", "One"), part("b", "Two"), part("c", "Three")];
  const run = await check(parts, {}, (p) =>
    p.key === "b" ? { content: "Half", stopped: "Interrupted" } : undefined,
  );
  assert.equal(run.error, "Interrupted");
  assert.equal(run.results.a.answer, "Fine a");
  assert.equal(run.results.b.answer, "Half");
  const rest = await check(parts, run.results, () => {});
  assert.deepEqual(rest.asked, ["b", "c"]);
  assert.equal(rest.results.b.stopped, undefined);
  // An answer that reached the limit would do so again.
  const full = await check(parts.slice(0, 1), {}, () => ({
    content: "Long",
    stopped: "Limit",
    truncated: true,
  }));
  assert.equal(full.error, "");
  assert.equal(open(parts[0], full.results), false);
});

test("scenes that are gone leave the results", async () => {
  const run = await check(
    [part("b", "Two")],
    { a: { text: "One", answer: "Old" } },
    () => {},
  );
  assert.deepEqual(Object.keys(run.results), ["b"]);
});

test("long scenes are read in parts", () => {
  const scene = {
    id: "s",
    title: "Storm",
    body: "<p>" + "word ".repeat(4000) + "</p>",
    html: true,
    summary: "Rain",
    threads: "",
    beats: "",
  };
  const rows = [{ scene, n: 2, si: 0 }] as any;
  const parts = passages(rows);
  assert.deepEqual(
    parts.map((p) => p.name),
    [1, 2, 3].map((n) => "Chapter 2, scene 1 Storm · " + n),
  );
  assert.match(parts[0].text, /^Rain\n+word/);
  assert.ok(parts.every((p) => p.text.length <= 9500));
});
