import { test } from "node:test";
import assert from "node:assert/strict";
import { unwrapped } from "../src/unwrapped.ts";

test("line feeds of a file are no line breaks, and typed spaces stay", () => {
  for (const [html, shown] of [
    [
      "<p>two  spaces and </p><p> x\ty</p>",
      "<p>two  spaces and </p><p> x\ty</p>",
    ],
    ["<p>line\nbreak</p>", "<p>line break</p>"],
    ["<p>\r\n  One  two \r\n  three\r\n</p>\n", "<p>One  two three</p>"],
    [
      "<ul>\n  <li>\n    <p>one</p>\n  </li>\n</ul>",
      "<ul><li><p>one</p></li></ul>",
    ],
    [
      "<p>a\n<em>b</em>\n<strong>\nc</strong></p>",
      "<p>a <em>b</em> <strong>c</strong></p>",
    ],
    ["<p>a <em>\nb</em>\n</p>", "<p>a <em>b</em></p>"],
    ["<p>a\n<br>\nb\n</p>", "<p>a<br>b</p>"],
    ['<p title="x\ny">a &lt;\n b</p>', '<p title="x\ny">a &lt; b</p>'],
    [
      "<pre><code>a\n  b\n</code></pre>\n<p>c\nd</p>",
      "<pre><code>a\n  b\n</code></pre><p>c d</p>",
    ],
    ["one\ntwo", "one two"],
  ])
    assert.equal(unwrapped(html), shown);
});
