import { test } from "node:test";
import assert from "node:assert/strict";
import { goOnFrom, work, type Plan } from "../src/drafting.ts";

type Reply = { content: string; stopped?: string; truncated?: boolean };
const plan = (steps = 1, backup = ""): Plan => ({
  steps,
  backup,
  material: {},
  prompt: (step, previous) => "Step " + step + " after [" + previous + "]",
});
/** Runs a plan against scripted replies and records what was asked. */
async function run(
  options: Partial<Parameters<typeof work>[0]>,
  ...replies: (Reply | Error)[]
) {
  const asked: string[] = [],
    notes: string[] = [];
  const drafts = await work({
    plan: plan(),
    model: "one",
    aborted: () => false,
    progress: () => {},
    notify: (message) => notes.push(message),
    ...options,
    async send(model, prompt) {
      asked.push(model + ": " + prompt);
      const reply = replies.shift()!;
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  return {
    asked,
    notes,
    drafts,
    texts: drafts.map((d) => [d.model, d.text, d.stopped, d.step]),
  };
}

test("steps build on each other", async () => {
  const { texts, asked } = await run(
    { plan: plan(2) },
    { content: "A" },
    { content: "B" },
  );
  assert.deepEqual(texts, [["one", "B", undefined, 1]]);
  assert.deepEqual(asked, ["one: Step 0 after []", "one: Step 1 after [A]"]);
});

test("a step that ends early waits, and goes on to the steps after it", async () => {
  const first = await run(
    { plan: plan(3) },
    { content: "A" },
    { content: "The tide", stopped: "Stopped" },
  );
  assert.deepEqual(first.texts, [["one", "The tide", "Stopped", 1]]);
  const from = goOnFrom(first.drafts[0]);
  const { texts, asked } = await run(
    { plan: plan(3), from },
    { content: "turned." },
    { content: "C" },
  );
  assert.match(
    asked[0],
    /^one: Step 1 after \[A\]\n\nYour last reply, which ended early:\nThe tide\n\nContinue/,
  );
  assert.equal(asked[1], "one: Step 2 after [The tide turned.]");
  assert.deepEqual(texts, [["one", "C", undefined, 2]]);
});

test("a finished step is kept when the next one brings nothing", async () => {
  const { drafts, texts } = await run(
    { plan: plan(2) },
    { content: "A" },
    Error("Offline"),
  );
  assert.deepEqual(texts, [["one", "A", "Offline", 1]]);
  assert.equal(drafts[0].waiting, true);
  assert.deepEqual(goOnFrom(drafts[0]), { step: 1, previous: "A", begun: "" });
  await assert.rejects(run({ plan: plan(2) }, Error("Offline")), /Offline/);
});

test("the backup starts over, and what the first model wrote stays", async () => {
  const { texts, notes, asked } = await run(
    { plan: plan(1, "two") },
    { content: "Half", stopped: "Interrupted" },
    { content: "Whole" },
  );
  assert.deepEqual(texts, [
    ["one", "Half", "Interrupted", 0],
    ["two", "Whole", undefined, 0],
  ]);
  assert.deepEqual(notes, ["Primary model failed. Using two"]);
  assert.equal(asked[1], "two: Step 0 after []");
  // It stays when the backup fails as well.
  const both = await run(
    { plan: plan(1, "two") },
    { content: "Half", stopped: "Interrupted" },
    Error("Offline"),
  );
  assert.deepEqual(both.texts, [["one", "Half", "Interrupted", 0]]);
  // Someone who chose Stop does not want another model to go on.
  const stopped = await run(
    { plan: plan(1, "two"), aborted: () => true },
    { content: "Half", stopped: "Stopped" },
  );
  assert.deepEqual(stopped.texts, [["one", "Half", "Stopped", 0]]);
  assert.equal(stopped.asked.length, 1);
});

test("an output limit ends the last step only", async () => {
  const cut = { stopped: "The reply reached the output limit." };
  const { texts, notes } = await run(
    { plan: plan(2, "two") },
    { content: "A", truncated: true, ...cut },
    { content: "B", truncated: true, ...cut },
  );
  assert.deepEqual(texts, [["one", "B", cut.stopped, 1]]);
  assert.deepEqual(notes, ["Step 1 reached the output limit."]);
});
