import { test } from "node:test";
import assert from "node:assert/strict";
import { changeWords } from "../shared/dictionary.ts";
import { createWords, type WordChange } from "../src/words.ts";

/** A server that answers when the test says so. */
function server(words: string[]) {
  const asked: { change: WordChange; answer: (error?: Error) => void }[] = [];
  const send = (change: WordChange) =>
    new Promise<{ words: string[] }>((resolve, reject) =>
      asked.push({
        change,
        answer(error) {
          if (error) return reject(error);
          words = changeWords(words, change);
          resolve({ words });
        },
      }),
    );
  return { asked, send, words: () => words };
}
const settled = () => new Promise((r) => setTimeout(r));

test("quick dictionary changes arrive in order and all stay visible", async () => {
  const s = server(["Mira"]);
  const { list, change } = createWords(["Mira"], s.send);
  const jobs = [
    change({ add: ["Orrin"] }),
    change({ add: ["Tamsin"] }),
    change({ remove: ["Orrin"] }),
  ];
  assert.deepEqual(list.get(), ["Mira", "Tamsin"]);
  for (let i = 0; i < jobs.length; i++) {
    await settled();
    assert.equal(s.asked.length, i + 1);
    s.asked[i].answer();
    await jobs[i];
    assert.deepEqual(list.get(), ["Mira", "Tamsin"]);
  }
  assert.deepEqual(s.words(), ["Mira", "Tamsin"]);
});

test("a change that fails takes back only itself", async () => {
  const s = server(["Mira"]);
  const { list, change } = createWords(["Mira"], s.send);
  // Already in the dictionary, so failing to add it must not remove it.
  const failing = change({ add: ["Mira", "Orrin"] }),
    next = change({ add: ["Tamsin"] });
  await settled();
  s.asked[0].answer(Error("No connection"));
  await assert.rejects(failing, /No connection/);
  assert.deepEqual(list.get(), ["Mira", "Tamsin"]);
  await settled();
  s.asked[1].answer();
  await next;
  assert.deepEqual(list.get(), ["Mira", "Tamsin"]);
});
