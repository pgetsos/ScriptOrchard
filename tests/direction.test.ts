import { test } from "node:test";
import assert from "node:assert/strict";
import {
  languageDirection,
  textDirection,
  textLanguage,
} from "../src/direction.ts";

test("text follows its first letter", () => {
  for (const [text, direction] of [
    ["Good morning", "ltr"],
    ["שלום", "rtl"],
    ["مرحبا", "rtl"],
    ["ܫܠܡܐ", "rtl"],
    ["ދިވެހި", "rtl"],
    ["ߒߞߏ", "rtl"],
    ["𞤀𞤣𞤤𞤢𞤥", "rtl"],
    ["“12. שלום” said Dana", "rtl"],
    ["“12. Dana” אמרה", "ltr"],
    ["Καλημέρα", "ltr"],
    ["おはよう", "ltr"],
    // An invisible mark decides for text that starts with a foreign name.
    ["\u200fDana אמרה", "rtl"],
    ["\u200eשלום", "ltr"],
    ["* * *", ""],
    ["1984", ""],
    ["", ""],
  ])
    assert.equal(textDirection(text!), direction, text);
});

test("languages know their direction", () => {
  for (const tag of ["ar", "ar-EG", "he", "fa-IR", "ur", "yi", "ks-Arab"])
    assert.equal(languageDirection(tag), "rtl", tag);
  for (const tag of ["en-GB", "el", "ur-Latn", "az", "arn", "zh-Hant", ""])
    assert.equal(languageDirection(tag), "ltr", tag);
  assert.deepEqual(textLanguage({ language: "he" }), {
    lang: "he",
    dir: "rtl",
  });
  assert.deepEqual(textLanguage({}), { lang: undefined, dir: "ltr" });
});
