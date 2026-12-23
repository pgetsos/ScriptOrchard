import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { thesaurus } from "../server/thesaurus.ts";
import { inflect, readings, type Form } from "../server/wordForms.ts";
import { startApp } from "./inProcess.ts";

// Part of the build, without types.
const { makeThesaurus } = await import(String("../server/thesaurus.mjs"));

const dir = mkdtempSync(join(tmpdir(), "script-orchard-words-"));
let words: ReturnType<typeof thesaurus>;
before(() => {
  makeThesaurus("node_modules/wordnet-db/dict", join(dir, "words.sqlite"));
  copyFileSync("node_modules/wordnet-db/LICENSE", join(dir, "license.txt"));
  words = thesaurus(dir);
});
after(() => {
  words.close();
  rmSync(dir, { recursive: true, force: true });
});

test("words are put into the form that the text needs", () => {
  const forms: [string, Form, string][] = [
    ["lantern", "plural", "lanterns"],
    ["city", "plural", "cities"],
    ["day", "plural", "days"],
    ["church", "plural", "churches"],
    ["wife", "plural", "wives"],
    ["street lamp", "plural", "street lamps"],
    ["carry", "third", "carries"],
    ["go", "third", "goes"],
    ["stroll", "past", "strolled"],
    ["stop", "past", "stopped"],
    ["visit", "past", "visited"],
    ["prefer", "past", "preferred"],
    ["play", "past", "played"],
    ["try", "past", "tried"],
    ["withhold", "past", "withheld"],
    ["give up", "past", "gave up"],
    ["give up", "participle", "given up"],
    ["lie", "ing", "lying"],
    ["see", "ing", "seeing"],
    ["make", "ing", "making"],
    ["run", "ing", "running"],
    ["quit", "ing", "quitting"],
    ["show", "ing", "showing"],
    ["happy", "more", "happier"],
    ["big", "most", "biggest"],
    ["nice", "more", "nicer"],
    ["courageous", "more", "more courageous"],
    ["good", "most", "best"],
    ["best", "more", "best"],
  ];
  for (const [base, form, written] of forms) {
    assert.equal(inflect(base, form), written);
    if (written.includes("more ") || written === base) continue;
    assert.ok(
      readings(written).some(
        (x) => x.base === base && (x.form === form || form === "third"),
      ),
      `${written} is a form of ${base}`,
    );
  }
});

const list = (word: string, relation: string) =>
  words
    .find(word)!
    .flatMap((x) => x.lists)
    .filter((x) => x.relation === relation)
    .flatMap((x) => x.words);

test("meanings are found for every form, and answer in it", () => {
  assert.ok(list("happy", "opposite").includes("unhappy"));
  assert.ok(list("Walked", "narrower").includes("strode"));
  assert.ok(list("walking", "narrower").includes("striding"));
  assert.ok(list("lanterns", "broader").includes("lamps"));
  assert.ok(list("gave  up", "synonyms").includes("abandoned"));
  // The past of "leave" is more common than the side.
  const left = words.find("left")!;
  assert.equal(left[0].base, "leave");
  assert.ok(left.some((x) => x.kind === "adjective" && !x.base));
  for (const word of ["walked", "went", "break", "good", "stopping"])
    for (const { about, lists } of words.find(word)!) {
      assert.ok(about);
      for (const { words } of lists) {
        assert.ok(words.length && words.length <= 80);
        assert.ok(!words.includes(word), word);
        assert.equal(new Set(words).size, words.length);
      }
    }
  assert.ok(words.find("break")!.length <= 24);
  assert.deepEqual(words.find("xyzzy"), []);
  assert.deepEqual(words.find("' OR 1=1 --"), []);
  assert.deepEqual(words.find("λύχνος"), []);
  assert.match(words.licence(), /Princeton University/);
});

test("insults are not offered for ordinary words", () => {
  for (const word of ["woman", "man", "person", "foreigner"])
    for (const { about } of words.find(word)!)
      assert.doesNotMatch(about, /offensive|slur|derogatory/i);
  assert.ok(!list("woman", "narrower").includes("bitch"));
});

test("a long or strange word takes no time", () => {
  const start = performance.now();
  for (const word of ["a".repeat(80), "ing".repeat(26), "s ".repeat(40)])
    words.find(word);
  assert.ok(performance.now() - start < 500);
});

test("the server looks words up for everyone who is signed in", async (t) => {
  const app = await startApp();
  t.after(app.stop);
  app.services.thesaurus.find = words.find;
  const reader = await app.person("rea", "viewer");
  const ask = (word: unknown, cookie = reader) =>
    app.call("/api/thesaurus", cookie, { word });
  const { meanings } = await (await ask("lantern")).json();
  assert.equal(meanings[0].lists[0].words[0], "lamp");
  assert.equal((await ask("lantern", "")).status, 401);
  for (const wrong of ["", " ", "x".repeat(81), 5, null, ["a"]])
    assert.equal((await ask(wrong)).status, 400);
  // An installation without the file says so.
  app.services.thesaurus.find = thesaurus(join(dir, "nowhere")).find;
  const none = await ask("lantern");
  assert.equal(none.status, 501);
  assert.match((await none.json()).error, /without the thesaurus/);
});
