import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import {
  blocksText,
  cleanText,
  escapeXml,
  fromHtml,
  inlineHtml,
  inlineText,
  isDivider,
  isRun,
  safeLink,
  toHtml,
  type Block,
  type Inline,
} from "../shared/doc.ts";
import { fromMarkdown } from "../shared/fromMarkdown.ts";
import {
  bookTitle,
  sceneBlocks,
  sceneElements,
  structure,
} from "../shared/scenes.ts";
import { blank, newAct, newChapter } from "../shared/model.ts";
import { toMarkdown } from "../shared/toMarkdown.ts";
import { random, type Random } from "./random.ts";

const line = (html: string) => {
  const [block] = fromHtml(html);
  assert.equal(block.type, "paragraph");
  return (block as { inline: Inline[] }).inline;
};
/** Throws unless the text is well-formed XML. */
function wellFormed(xhtml: string) {
  const fail = (_level: string, message: string) => {
    throw Error(message + " in " + xhtml.slice(0, 300));
  };
  new DOMParser({ onError: fail }).parseFromString(
    "<div>" + xhtml + "</div>",
    "text/xml",
  );
}

test("formatting in a paragraph becomes runs", () => {
  assert.deepEqual(
    line("<p>She was <em>very</em> <strong><em>furious</em></strong> [ok]</p>"),
    [
      { text: "She was " },
      { text: "very", italic: true },
      { text: " " },
      { text: "furious", bold: true, italic: true },
      { text: " [ok]" },
    ],
  );
  assert.deepEqual(
    line("<p><u>a</u><s>b</s>H<sub>2</sub>O<sup>3</sup><mark>c</mark></p>"),
    [
      { text: "a", underline: true },
      { text: "b", strike: true },
      { text: "H" },
      { text: "2", sub: true },
      { text: "O" },
      { text: "3", sup: true },
      { text: "c", highlight: true },
    ],
  );
  assert.deepEqual(line('<p><a href="https://example.com/a?b=1">x</a></p>'), [
    { text: "x", link: "https://example.com/a?b=1" },
  ]);
  assert.deepEqual(line('<p><a href="javascript:alert(1)">x</a></p>'), [
    { text: "x" },
  ]);
  assert.deepEqual(line("<p>a<br>b</p>"), [
    { text: "a" },
    { br: true },
    { text: "b" },
  ]);
});

test("a long row of spaces is written at once", () => {
  const gap = "\u00a0".repeat(200_000);
  const start = performance.now();
  const text = toMarkdown([
    { type: "paragraph", inline: [{ text: `  one${gap}two  `, bold: true }] },
  ]);
  assert.ok(performance.now() - start < 2000);
  assert.equal(text.trim(), `**one${gap}two**`);
});

test("alignment, language and headings are kept", () => {
  assert.deepEqual(
    fromHtml(
      '<h2 style="text-align: center">One</h2><p lang="el" style="text-align: justify">Φως</p>',
    ),
    [
      {
        type: "heading",
        level: 2,
        align: "center",
        inline: [{ text: "One" }],
      },
      {
        type: "paragraph",
        align: "justify",
        lang: "el",
        inline: [{ text: "Φως" }],
      },
    ],
  );
});

test("lists, quotes, tables, code and breaks become blocks", () => {
  const blocks = fromHtml(
    '<ol start="3"><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ol>' +
      "<blockquote><p>q</p></blockquote><hr><pre><code>x\n  y</code></pre>" +
      '<table><tbody><tr><th colspan="2"><p>h</p></th></tr><tr><td>1</td><td>2</td></tr></tbody></table>',
  );
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["list", "quote", "break", "code", "table"],
  );
  const [list, , , code, table] = blocks;
  assert.ok(list.type === "list" && list.ordered && list.start === 3);
  assert.deepEqual(
    list.items.map((item) => item.map((b) => b.type)),
    [["paragraph", "list"], ["paragraph"]],
  );
  assert.ok(code.type === "code" && code.text === "x\n  y");
  assert.ok(table.type === "table");
  assert.equal(table.rows[0][0].colspan, 2);
  assert.equal(table.rows[0][0].header, true);
  assert.equal(blocksText(blocks), "a\nb\nc\nq\n\nx\n  y\nh\n1\t2");
});

test("comments, tracked deletions and hidden text never reach a document", () => {
  const html =
    '<p>one<del data-author="A" data-date="1"> gone</del><ins data-author="A"> kept</ins>' +
    '<span hidden> secret</span><!-- note --><span style="display:none"> x</span></p>' +
    '<script>alert("no")</script><style>p{}</style><p>two <del>struck</del></p>';
  assert.equal(blocksText(fromHtml(html)), "one kept\ntwo struck");
  assert.ok(!JSON.stringify(fromHtml(html)).includes("gone"));
});

test("typed scene breaks and empty paragraphs are recognised", () => {
  for (const text of ["***", "* * *", "#", "⁂", "---", "~ ~ ~", "• • •"])
    assert.ok(isDivider(text), text);
  for (const text of ["", "- a", "*", "# One", "...", "-".repeat(80)])
    assert.ok(!isDivider(text), text);
  assert.deepEqual(
    fromHtml("<p>a</p><p></p><p><br></p><p>* * *</p><hr><p>b</p>").map(
      (b) => b.type,
    ),
    ["paragraph", "break", "paragraph"],
  );
  // Screenplays keep each line and each empty paragraph.
  assert.equal(fromHtml("<p>a</p><p></p><p>#</p>", { exact: true }).length, 3);
});

test("characters XML forbids are removed", () => {
  const bad = "a\x00b\x0bc\ufffed\uffffe\ud800f\udc00g😀";
  assert.equal(cleanText(bad), "abcdefg😀");
  assert.equal(escapeXml('<a b="c">&'), "&lt;a b=&quot;c&quot;&gt;&amp;");
  assert.equal(inlineText(line("<p>a&#1;&#x2;&#xFFFE;b</p>")), "ab");
  wellFormed(inlineHtml(line("<p>" + bad + " &lt;b&gt; &amp;amp;</p>")));
});

test("only web and mail addresses are links", () => {
  assert.equal(safeLink(" https://a.example/x "), "https://a.example/x");
  assert.equal(safeLink("mailto:a@example.com"), "mailto:a@example.com");
  for (const url of ["javascript:x", "data:text/html,x", "//a.b", 'http://a"b'])
    assert.equal(safeLink(url), undefined);
});

const words = [
  "one",
  "two & three",
  "<four>",
  "Φως",
  "雪",
  "سلام",
  "a_b*c",
  " ",
];
/** Editor HTML with random, badly nested formatting. */
function messy(r: Random) {
  const tags =
    "p strong em u s sub sup mark code a span ul ol li blockquote table tr td th h1 h3 br hr pre div del ins x".split(
      " ",
    );
  let html = "";
  for (let i = 0; i < 40; i++) {
    const tag = r.pick(tags);
    html += r.chance(0.4)
      ? r.pick(words).replace("&", "&amp;").replace("<", "&lt;")
      : r.chance(0.5)
        ? "<" +
          tag +
          (tag === "a" ? ' href="https://e.example/?a=1&b=2"' : "") +
          ">"
        : "</" + tag + ">";
  }
  return html;
}
test("any markup becomes well-formed XHTML that reads back the same", () => {
  for (let seed = 1; seed <= 800; seed++) {
    const blocks = fromHtml(messy(random(seed)));
    const visit = (list: Block[]) => {
      for (const b of list) {
        if (b.type === "paragraph" || b.type === "heading") {
          wellFormed(inlineHtml(b.inline));
          // Neighbours with the same style are one run.
          for (const part of b.inline) if (isRun(part)) assert.ok(part.text);
        } else if (b.type === "list") b.items.forEach(visit);
        else if (b.type === "quote") visit(b.blocks);
        else if (b.type === "table")
          for (const row of b.rows) for (const cell of row) visit(cell.blocks);
      }
    };
    visit(blocks);
    wellFormed(
      toHtml(blocks).replaceAll("<br>", "<br/>").replaceAll("<hr>", "<hr/>"),
    );
    const again = fromHtml(toHtml(blocks));
    assert.equal(
      blocksText(again).replace(/\s+/g, " ").trim(),
      blocksText(blocks).replace(/\s+/g, " ").trim(),
      "seed " + seed,
    );
  }
});

test("Markdown scenes become the same blocks as the editor shows", () => {
  const blocks = fromMarkdown(
    "Some *soft* and **loud** and ***both*** [ok]\n\n1. a\n2. b\n\n> q\n\n* * *\n\nEnd",
  );
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["paragraph", "list", "quote", "break", "paragraph"],
  );
  assert.deepEqual((blocks[0] as { inline: Inline[] }).inline, [
    { text: "Some " },
    { text: "soft", italic: true },
    { text: " and " },
    { text: "loud", bold: true },
    { text: " and " },
    { text: "both", bold: true, italic: true },
    { text: " [ok]" },
  ]);
  assert.equal(
    toMarkdown(fromHtml("<p>[ok] a_b <em>x</em> 2 * 3</p>")),
    "[ok] a_b _x_ 2 * 3",
  );
});

test("screenplay scenes keep one line for each cue", () => {
  const body = "INT. HOUSE - NIGHT\n\nSAM\n(low)\nHello\nthere.\n\nHe waits.";
  assert.deepEqual(
    sceneElements({ body, html: false }).map((e) => e.kind),
    ["heading", "character", "aside", "dialogue", "action"],
  );
  assert.equal(sceneBlocks({ body, html: false }).length, 5);
});

test("acts and chapters have one name in every format", () => {
  const p = blank();
  p.acts[0].chapters.push({ ...newChapter(), title: "The gate" });
  assert.deepEqual(
    structure(p).map((a) => [a.name, a.chapters.map((c) => c.name)]),
    [[undefined, ["Chapter 1", "The gate"]]],
  );
  p.acts.push(newAct());
  assert.deepEqual(
    structure(p).map((a) => [a.name, a.chapters.map((c) => c.name)]),
    [
      ["Act 1", ["Chapter 1", "The gate"]],
      // Chapters are counted through the whole book.
      ["Act 2", ["Chapter 3"]],
    ],
  );
  assert.equal(bookTitle({ title: " \n " }), "Untitled");
});

test("hostile markup takes time in proportion to its length", () => {
  const time = (run: () => unknown) => {
    const start = process.cpuUsage().user;
    run();
    return (process.cpuUsage().user - start) / 1000;
  };
  // Markdown with thousands of marks in one paragraph counts as plain words.
  for (const part of ["*a_", "**a", "[[a]", "a|\n-|", "> ", "\n \n"])
    assert.ok(time(() => fromMarkdown(part.repeat(20_000))) < 4000, part);
  assert.equal(blocksText(fromMarkdown("*a_".repeat(500))).length, 1500);
  const style = (value: string) =>
    '<p style="' + value.repeat(1200) + '">x</p>';
  const parts = [
    "<",
    "<p",
    '<p a="',
    "<!--",
    "<b>",
    "</b>",
    "<b><i>",
    "<ul><li>",
    "<li>",
    "<td>",
    "<table><tr><td>",
    "<blockquote>",
    "<br>",
    "<p><br><br>",
    "<del a>",
    "<pre>",
    "<p>a </p>",
    " ",
    "&amp;",
    "&#x1F600;",
    "<a href=x>",
    "<span lang=en>a",
    "* ",
    "<hr>",
    "<p>***</p>",
    "<img alt=a>",
  ];
  for (const part of parts) {
    const html = part.repeat(Math.ceil(400_000 / part.length)) + ">";
    assert.ok(time(() => toHtml(fromHtml(html))) < 4000, part);
    assert.ok(time(() => fromHtml(html, { exact: true })) < 4000, part);
  }
  for (const value of [
    "text-decoration",
    "display ",
    "text-align ",
    "font-weight:",
  ])
    assert.ok(time(() => fromHtml(style(value).repeat(40))) < 4000, value);
});
