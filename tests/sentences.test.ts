import assert from "node:assert/strict";
import test from "node:test";
import { pieces, sentences } from "../src/sentences.ts";
import { chooseVoice } from "../src/speech.ts";

const read = (text: string, language?: string) =>
  sentences(text, language).map(({ from, to }) => text.slice(from, to));

test("a paragraph is read sentence by sentence", () => {
  assert.deepEqual(
    read(
      "  Mr. Smith met Dr. Jones. “Who?” he said. J. R. Hill wrote.  No. ",
      "en",
    ),
    ["Mr. Smith met Dr. Jones.", "“Who?” he said.", "J. R. Hill wrote.", "No."],
  );
  assert.deepEqual(read("他说：“好。”然后走了。真的吗？", "zh"), [
    "他说：“好。”",
    "然后走了。",
    "真的吗？",
  ]);
  assert.deepEqual(read("ذهبت. هل عادت؟ نعم!", "ar"), [
    "ذهبت.",
    "هل عادت؟",
    "نعم!",
  ]);
  // Verses are lines of their own, and signs alone are not read.
  assert.deepEqual(read("One line\nand another"), ["One line", "and another"]);
  assert.deepEqual(read("* * *"), []);
  assert.deepEqual(read(""), []);
  assert.deepEqual(read("Fine. Yes.", "not a language"), ["Fine.", "Yes."]);
});

test("long sentences are cut where a voice can breathe", () => {
  const long =
    "The lamp, which she had carried up the hill, burned on. ".repeat(6);
  const parts = pieces(long);
  assert.ok(parts.length > 2);
  assert.ok(parts.every((x) => x.length <= 150));
  assert.equal(parts.join(" "), long.trim());
  assert.ok(parts.slice(0, -1).every((x) => x.endsWith(",")));
  // Without a comma or space, and never through the middle of a sign.
  const signs = "😀".repeat(200);
  assert.equal(pieces(signs).join(""), signs);
  assert.ok(pieces(signs).every((x) => !/^[\udc00-\udfff]/.test(x)));
  assert.ok(pieces("好".repeat(120)).every((x) => x.length <= 50));
  assert.deepEqual(pieces("Short."), ["Short."]);
  const start = performance.now();
  pieces("a, ".repeat(300_000));
  sentences("Mr. ".repeat(100_000));
  assert.ok(performance.now() - start < 3000);
});

test("a voice fits the language, and none that is online is chosen unasked", () => {
  const voice = (name: string, lang: string, localService = true) =>
    ({ name, voiceURI: name, lang, localService, default: false }) as never;
  const all = [
    voice("Net", "el-GR", false),
    voice("Brit", "en-GB"),
    voice("Yank", "en_US"),
  ];
  const name = (language: string, saved = "") =>
    chooseVoice(all, language, saved).voice?.name;
  assert.equal(name("en"), "Brit");
  assert.equal(name("en-US"), "Yank");
  assert.equal(name("el"), undefined);
  assert.equal(name("el", "Net"), "Net");
  assert.equal(name("fr"), undefined);
  assert.equal(chooseVoice(all, "fr", "").others.length, 3);
});
