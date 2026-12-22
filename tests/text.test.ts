import { test } from "node:test";
import assert from "node:assert/strict";
import { countWords, htmlText, stripTags } from "../shared/text.ts";
import { freePorts } from "./ports.ts";

test("editor HTML becomes plain text without splitting words", () => {
  assert.equal(
    htmlText("<p>O<em>n</em>e &amp; two<br>three</p>"),
    "\nOne & two\nthree\n",
  );
  assert.equal(htmlText('<p title="a > b">x</p>'), "\nx\n");
  assert.equal(htmlText("<style>p{}</style>a<script>b()</script>c"), "ac");
  assert.equal(htmlText("a<!-- <p>hidden</p> -->b"), "ab");
  assert.equal(htmlText("5 < 6 and 7 > 2"), "5 < 6 and 7 > 2");
  assert.equal(stripTags("<b>a</b><i>b</i>"), "ab");
  assert.equal(stripTags("a<br>b", " "), "a b");
});

test("unusual markup takes time in proportion to its length", () => {
  const time = (text: string) => {
    const start = process.cpuUsage().user;
    htmlText(text);
    return (process.cpuUsage().user - start) / 1000;
  };
  for (const part of ["<", "<a", '<a "', "<!--", "<script>", "<a \"'>", "&"])
    // The old patterns needed minutes for these.
    assert.ok(time(part.repeat(100000) + ">") < 4000, part);
});

test("words are counted in scripts with and without spaces", () => {
  assert.equal(countWords("  one two\nthree "), 3);
  assert.equal(countWords("Καλημέρα κόσμε"), 2);
  assert.equal(countWords("我喜欢写小说。你呢"), 6);
  assert.ok(countWords("ฉันรักการเขียน") > 1);
  assert.ok(countWords("私は小説を書く and more") >= 7);
});

test("free ports are different from each other", async () => {
  const ports = await freePorts(3);
  assert.equal(new Set(ports).size, 3);
});
