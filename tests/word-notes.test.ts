import assert from "node:assert/strict";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { word } from "../server/word.ts";
import { figure } from "./illustrated.ts";
import { written } from "./manuscripts.ts";

test("a comment in a Word file goes around the footnote in its passage", async () => {
  const p = written(
    "Notes",
    '<p>First.</p><p>The lantern<span data-footnote="note-0001">An oil lamp, the lantern went.</span> went out.</p>' +
      figure("not-there", { alt: "A house", caption: "Before the storm" }),
  );
  const note = (quote: string, from: number) => ({
    id: quote,
    quote,
    body: "About it",
    author: "Ann",
    from,
    resolved: false,
  });
  p.acts[0].chapters[0].scenes[0].comments = [
    note("lantern went", 13),
    note("the storm", 40),
  ];
  const parts = unzipSync(new Uint8Array(await word(p, { comments: true })));
  const body = strFromU8(parts["word/document.xml"]);
  const about = (id: number) =>
    body
      .split(`<w:commentRangeStart w:id="${id}"/>`)[1]
      .split(`<w:commentRangeEnd w:id="${id}"/>`)[0];
  const words = (xml: string) =>
    [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).join("");
  assert.equal(words(about(0)), "lantern went");
  assert.match(about(0), /<w:footnoteReference /);
  assert.equal(words(about(1)), "the storm");
  assert.match(strFromU8(parts["word/footnotes.xml"]), /An oil lamp/);
});
