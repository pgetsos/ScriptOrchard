import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, parseCsv, plainCell, toCsv } from "../shared/csv.ts";
import { choice, dialogueCsv, freshGame, line } from "../shared/game.ts";
import {
  applyTranslations,
  languageTag,
  planTranslations,
} from "../shared/localization.ts";
import { random } from "./random.ts";

const back = (text: string) => plainCell(parseCsv(toCsv([["x", text]]))[0][1]);

test("Language codes accept both separators and keep one spelling", () => {
  assert.equal(languageTag("pt_BR"), "pt-BR");
  assert.equal(languageTag(" PT-br "), "pt-BR");
  assert.equal(languageTag("zh_hans_cn"), "zh-Hans-CN");
  assert.equal(languageTag("es-419"), "es-419");
  assert.equal(languageTag("el"), "el");
  assert.equal(languageTag("pt-BR", ["pt_BR"]), "pt_BR");
  // A project that has both keeps them apart.
  assert.equal(languageTag("pt-BR", ["pt_BR", "pt-BR"]), "pt-BR");
  for (const bad of ["", "f", "english", "fr fr", "pt__BR", "-fr", "a:b"])
    assert.equal(languageTag(bad), "", bad);
});
test("A project with pt_BR imports its own export", () => {
  const g = freshGame();
  const l = { ...line(""), id: "a", text: "Hello" };
  l.choices = [{ ...choice(), id: "c", text: "Bye" }];
  l.translations = { pt_BR: "Olá", "zh-Hans": "你好" };
  l.choices[0].translations = { pt_BR: "- Tchau" };
  g.lines = [l];
  const own = planTranslations(g, dialogueCsv(g));
  assert.deepEqual(own.ignored, []);
  assert.deepEqual(own.changes, []);
  assert.equal(own.unchanged, 3);
  // The translator's tool may write the code its own way.
  const other = dialogueCsv(g).replace("pt_BR", "pt-br").replace("Olá", "Oi");
  assert.equal(applyTranslations(g, planTranslations(g, other)), 1);
  assert.deepEqual(l.translations, { pt_BR: "Oi", "zh-Hans": "你好" });
  Object.assign(l.translations, { "pt-BR": "Oi oi" });
  assert.deepEqual(planTranslations(g, dialogueCsv(g)).changes, []);
  assert.throws(
    () => planTranslations(freshGame(), "id,pt_BR,pt-BR\na,b,c"),
    /two columns/,
  );
});
test("Nothing in an exported cell can start a formula", () => {
  for (const text of [
    "=1+1",
    "+1",
    "-1",
    "@x",
    "\t=1",
    "\rx",
    "＝1",
    "＋1",
    "－1",
    "＠x",
    "Hello;=1+1",
    "Hello; =1+1",
    "Hello\n=1+1",
    "Hello\t@x",
    "'=1",
  ]) {
    const cell = csvCell(text);
    // Any program that splits at one of these sees a harmless start.
    for (const part of cell.slice(1, -1).split(/[;\t\r\n]/))
      assert.doesNotMatch(part, /^\s*[=+\-@＝＋－＠]/, JSON.stringify(text));
    assert.equal(back(text), text);
  }
  for (const text of ["Wait - no", "a=b", "'Tis; 'twas", "Rock 'n' roll"])
    assert.equal(csvCell(text), '"' + text + '"');
});
test("Every text survives an export and an import", () => {
  const signs = ["'", "=", "-", "＝", ";", "\t", "\n", " ", "a", '"', ","];
  for (let seed = 1; seed <= 20000; seed++) {
    const r = random(seed);
    const text = Array.from({ length: r.below(8) }, () => r.pick(signs)).join(
      "",
    );
    assert.equal(back(text), text, JSON.stringify(text));
  }
  // Long runs of line breaks take no longer than other text.
  const long = "'\n".repeat(200_000) + "=";
  const from = performance.now();
  assert.equal(plainCell(csvCell(long).slice(1, -1)), long);
  assert.ok(performance.now() - from < 2000);
});
