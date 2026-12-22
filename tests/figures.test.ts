import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHtml } from "../shared/clean.ts";
import {
  blocksText,
  fromHtml,
  isNote,
  toHtml,
  type Block,
  type Image,
  type Inline,
} from "../shared/doc.ts";
import { fountain } from "../shared/fountain.ts";
import { fromMarkdown } from "../shared/fromMarkdown.ts";
import { sceneBlocks } from "../shared/scenes.ts";
import {
  countWords,
  htmlNotes,
  htmlText,
  sceneNotes,
  wordCount,
} from "../shared/text.ts";
import { toMarkdown } from "../shared/toMarkdown.ts";
import { formatted, written } from "./manuscripts.ts";
import { random, type Random } from "./random.ts";

// Pictures and footnotes in the HTML of scenes: what is stored, what counts as
// text, and the way through the document model.

const src = "/api/media/0b5e9a52-7c1f-4c33-9d68-1f1c2a3b4c5d";
const figure = `<figure data-width="60" data-align="left"><img src="${src}" alt="A lantern" width="1200" height="800"><figcaption>Caption with <em>marks</em></figcaption></figure>`;
const noted =
  '<p>He saw the lantern<span data-footnote="note-0001">Text of the <em>note</em> and <a href="https://example.com/a?b=1&amp;c=2">a link</a>.<br>More.</span> went out.</p>';
const notesOf = (blocks: Block[]) => {
  const out: Inline[][] = [];
  const line = (inline: Inline[]) => {
    for (const part of inline)
      if (isNote(part)) {
        out.push(part.note);
        line(part.note);
      }
  };
  const visit = (list: Block[]) => {
    for (const b of list)
      if ("inline" in b) line(b.inline);
      else if (b.type === "image") line(b.caption ?? []);
      else if (b.type === "list") b.items.forEach(visit);
      else if (b.type === "quote") visit(b.blocks);
      else if (b.type === "table")
        for (const row of b.rows) for (const cell of row) visit(cell.blocks);
  };
  visit(blocks);
  return out;
};

test("the cleaner returns pictures and footnotes unchanged", () => {
  for (const html of [
    formatted.replaceAll(' data-author="A" data-date="1"', ""),
    figure,
    noted,
    figure + noted,
    `<figure><img src="${src}" alt=""></figure><p></p>`,
    `<figure data-width="100"><img src="${src}"></figure>`,
    '<h2>Dawn<span data-footnote="ABCDEFGH"></span></h2>',
    '<ul><li><p>One<span data-footnote="12345678">a <strong>b</strong> <span lang="el">Φως</span> c</span>.</p></li></ul>',
    '<p>a<del cite="Ann" datetime="2026">b<span data-footnote="deleted-1">c</span></del></p>',
    '<p>a<span data-footnote="aaaaaaaa">b</span><span data-footnote="bbbbbbbb">c</span></p>',
  ])
    assert.equal(cleanHtml(html), html);
});

test("wrong values of pictures and footnotes are removed", () => {
  for (const [from, to] of [
    ['<figure data-width="9" data-align="justify" onclick="x()">', "<figure>"],
    ['<figure data-width="101"></figure>', "<figure></figure>"],
    ['<figure data-width="60%"></figure>', "<figure></figure>"],
    [
      '<figure data-width="60"><img src="https://example.com/a.png" alt="x"></figure>',
      '<figure data-width="60"></figure>',
    ],
    [`<img src="/api/media/../admin">`, ""],
    // Text that is no usable note stays, like all text.
    ['<p>a<span data-footnote="x">b</span></p>', "<p>a<span>b</span></p>"],
    [
      '<p>a<span data-footnote="a&quot;b&lt;cdefg">b</span></p>',
      "<p>a<span>b</span></p>",
    ],
    // One line of text: no picture, no block, no other note.
    [
      `<p>a<span data-footnote="aaaaaaaa">b<img src="${src}">c</span></p>`,
      '<p>a<span data-footnote="aaaaaaaa">bc</span></p>',
    ],
    [
      '<p>a<span data-footnote="aaaaaaaa">b<span data-footnote="bbbbbbbb">c</span>d</span>e</p>',
      '<p>a<span data-footnote="aaaaaaaa">b<span>c</span>d</span>e</p>',
    ],
    // A note nobody closed ends with its paragraph.
    [
      '<p>a<span data-footnote="aaaaaaaa">b<em>c</p><p>d</p>',
      '<p>a<span data-footnote="aaaaaaaa">b<em>c</span></p><p>d</p>',
    ],
    [
      '<p>a<span data-footnote="aaaaaaaa">b<span lang="el">c',
      '<p>a<span data-footnote="aaaaaaaa">b<span lang="el">c</span></span>',
    ],
    [
      '<p>a<span data-footnote="aaaaaaaa">b<svg></span><p>x</p></svg>c</span>d</p>',
      '<p>a<span data-footnote="aaaaaaaa">bc</span>d</p>',
    ],
  ]) {
    assert.equal(cleanHtml(from), to);
    assert.equal(cleanHtml(to), to);
  }
});

test("notes are no part of the running text or the word count", () => {
  assert.equal(htmlText(noted), "\nHe saw the lantern went out.\n");
  assert.equal(countWords(htmlText(noted)), 6);
  assert.equal(wordCount({ body: noted, html: true }), 6);
  assert.deepEqual(htmlNotes(noted), [
    { id: "note-0001", text: "Text of the note and a link.\nMore." },
  ]);
  assert.deepEqual(sceneNotes({ body: noted, html: true }), htmlNotes(noted));
  assert.deepEqual(sceneNotes({ body: noted, html: false }), []);
  // The text after a note that was never closed still counts.
  const open = '<p>One<span data-footnote="aaaaaaaa">lost<p>Two</p>';
  assert.equal(htmlText(open).trim(), "One\nTwo");
  assert.deepEqual(htmlNotes(open), [{ id: "aaaaaaaa", text: "lost" }]);
  // Captions are read like other lines.
  assert.equal(htmlText(figure).trim(), "Caption with marks");
  const fake = "<p title=\" data-footnote='aaaaaaaa'\">Text</p>";
  assert.equal(htmlText(fake), "\nText\n");
});

test("a picture becomes a block with its size, place and caption", () => {
  const image: Image = {
    type: "image",
    src,
    alt: "A lantern",
    width: 1200,
    height: 800,
    percent: 60,
    align: "left",
    caption: [{ text: "Caption with " }, { text: "marks", italic: true }],
  };
  assert.deepEqual(fromHtml(figure), [image]);
  assert.equal(blocksText([image]), "Caption with marks");
  assert.deepEqual(fromHtml(`<figure><img src="${src}"></figure>`), [
    { type: "image", src },
  ]);
  assert.deepEqual(
    fromHtml(
      `<figure data-width="100" data-align="center"><img src="${src}" alt=""></figure>`,
    ),
    [{ type: "image", src, alt: "" }],
  );
  // What a figure should not hold is kept beside it.
  assert.deepEqual(
    fromHtml(
      `<figure><p>Before</p><img src="${src}"><figcaption><p>One</p><p>Two</p></figcaption></figure><p>After</p>`,
    ).map((b) => (b.type === "image" ? b.caption : blocksText([b]))),
    ["Before", [{ text: "One" }], "Two", "After"],
  );
  assert.equal(
    blocksText(fromHtml("<figure><figcaption>Alone</figcaption></figure>x")),
    "Alone\nx",
  );
  // Its settings end with the figure.
  const [, next] = fromHtml(`${figure}<img src="${src}">`);
  assert.deepEqual(next, { type: "image", src });
});

test("a note stands in its line and keeps its own formatting", () => {
  const [line] = fromHtml(noted) as { inline: Inline[] }[];
  assert.deepEqual(line.inline, [
    { text: "He saw the lantern" },
    {
      id: "note-0001",
      note: [
        { text: "Text of the " },
        { text: "note", italic: true },
        { text: " and " },
        { text: "a link", link: "https://example.com/a?b=1&c=2" },
        { text: "." },
        { br: true },
        { text: "More." },
      ],
    },
    { text: " went out." },
  ]);
  // Marks around a note don't reach into it, and go on after it.
  const [bold] = fromHtml(
    '<p><strong>a<span data-footnote="aaaaaaaa"> b <em>c </span>d</strong>e</p>',
  ) as { inline: Inline[] }[];
  assert.deepEqual(bold.inline, [
    { text: "a", bold: true },
    { id: "aaaaaaaa", note: [{ text: "b " }, { text: "c", italic: true }] },
    { text: "d", bold: true },
    { text: "e" },
  ]);
  // A paragraph of nothing but a note is not empty.
  assert.equal(
    notesOf(fromHtml('<p><span data-footnote="aaaaaaaa">b</span></p>')).length,
    1,
  );
});

test("the document model writes what it has read", () => {
  for (const html of [
    figure,
    noted,
    `<figure><img src="${src}" alt=""></figure>`,
    `<figure data-align="right"><img src="${src}"></figure>`,
    '<ol><li><p>One<span data-footnote="12345678">a <strong>b</strong></span></p></li></ol>',
    `<blockquote><p>a</p>${figure}</blockquote>`,
  ]) {
    assert.equal(toHtml(fromHtml(html)), html);
    assert.equal(cleanHtml(toHtml(fromHtml(html))), html);
  }
  assert.equal(
    toHtml(
      fromHtml(
        '<p><a href="https://a.example/">a<span data-footnote="aaaaaaaa">b</span>c</a></p>',
      ),
    ),
    '<p><a href="https://a.example/">a</a><span data-footnote="aaaaaaaa">b</span><a href="https://a.example/">c</a></p>',
  );
  // A picture from somewhere else can't be stored. Its caption can.
  assert.equal(
    toHtml(
      fromHtml(
        '<figure><img src="https://a.example/x.png"><figcaption>Words</figcaption></figure>',
      ),
    ),
    "<p>Words</p>",
  );
});

test("Markdown has notes with labels and pictures with descriptions", () => {
  assert.equal(
    toMarkdown(fromHtml(noted + "<p>End [^1]</p>")),
    "He saw the lantern[^1] went out.\n\nEnd \\[^1]\n\n[^1]: Text of the _note_ and [a link](https://example.com/a?b=1&c=2).  \n    More.",
  );
  assert.equal(
    toMarkdown(
      fromHtml(
        '<p><strong>a<span data-footnote="aaaaaaaa">x</span>b</strong><span data-footnote="bbbbbbbb"></span></p>',
      ),
    ),
    "**a**[^1]**b**\n\n[^1]: x",
  );
  // One list for a whole book, so that every label is used once.
  const notes = ["[^1]: Before"];
  const blocks = fromHtml(`<blockquote>${noted}</blockquote>`);
  assert.equal(
    toMarkdown(blocks, { notes }),
    "> He saw the lantern[^2] went out.",
  );
  assert.equal(notes.length, 2);
  assert.ok(notes[1].startsWith("[^2]: Text"));

  const [picture] = fromHtml(figure);
  assert.equal(
    toMarkdown([picture]),
    `![A lantern](${src})\n\nCaption with _marks_`,
  );
  assert.equal(
    toMarkdown([picture], { picture: () => "pictures/a (1).png" }),
    "![A lantern](pictures/a%20%281%29.png)\n\nCaption with _marks_",
  );
  assert.equal(
    toMarkdown([picture], { picture: () => "" }),
    "[A lantern]\n\nCaption with _marks_",
  );
  assert.deepEqual(fromMarkdown(`![A \\[lantern\\]](${src})`), [
    { type: "image", src, alt: "A [lantern]" },
  ]);
  assert.equal(
    toMarkdown([{ type: "image", src: "javascript:x", alt: "a](b" }]),
    "[a\\](b]",
  );
});

test("screenplays keep notes and pictures in prose formats", () => {
  const body =
    '<p>INT. HOUSE - NIGHT</p><p>!BANG<span data-footnote="aaaaaaaa">Loud</span> goes the door.</p>' +
    figure +
    "<p>SAM</p><p>Hello.</p>";
  const blocks = sceneBlocks({ body, html: true });
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["paragraph", "paragraph", "image", "paragraph", "paragraph"],
  );
  assert.deepEqual(notesOf(blocks), [[{ text: "Loud" }]]);
  assert.equal(blocksText(blocks).split("\n")[1], "BANG goes the door.");
  // Fountain has notes of its own.
  const text = fountain(written("Tides", body));
  assert.ok(text.includes("\n\nBANG[[Loud]] goes the door."), text);
});

/** Notes, figures and other tags in any order. */
function messy(r: Random) {
  const tags = [
    '<span data-footnote="aaaaaaaa">',
    '<span data-footnote="bbbbbbbb">',
    '<span lang="el">',
    "</span>",
    "</span>",
    '<figure data-width="50">',
    `<img src="${src}" alt="x">`,
    "<figcaption>",
    "</figcaption>",
    "</figure>",
    ...["p", "em", "strong", "li", "ul", "td", "table", "blockquote"].flatMap(
      (tag) => ["<" + tag + ">", "</" + tag + ">"],
    ),
    "<br>",
    "<hr>",
    "<svg>",
    "</svg>",
    '<a href="https://e.example/">',
    "</a>",
  ];
  let html = "";
  for (let i = 0, n = 0; i < 40; i++)
    html += r.chance(0.4) ? " w" + n++ + " " : r.pick(tags);
  return html;
}
test("no order of tags loses text or leaves a note open", () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const html = messy(random(seed)),
      clean = cleanHtml(html);
    assert.equal(cleanHtml(clean), clean, "seed " + seed);
    const words = (text: string) => (text.match(/w\d+/g) ?? []).sort();
    const all = words(clean.replace(/="[^"]*"/g, ""));
    const said = words(
      [htmlText(clean), ...htmlNotes(clean).map((n) => n.text)].join(" "),
    );
    // Every word is running text or a note, and never both.
    assert.deepEqual(said, all, "seed " + seed);
    const blocks = fromHtml(clean);
    for (const note of notesOf(blocks)) assert.equal(note.some(isNote), false);
    const stored = toHtml(blocks);
    assert.equal(cleanHtml(stored), stored, "seed " + seed);
    assert.deepEqual(fromHtml(stored), blocks, "seed " + seed + stored);
  }
});

test("hostile notes and figures take time in proportion to their length", () => {
  const time = (run: () => unknown) => {
    const start = process.cpuUsage().user;
    run();
    return (process.cpuUsage().user - start) / 1000;
  };
  const note = '<span data-footnote="aaaaaaaa">';
  for (const part of [
    note,
    note + "a",
    note + "a</span>",
    note + "<p>",
    note + "<b>",
    note + "</b>",
    note + "<span>".repeat(20) + "<p>",
    "<svg>" + note,
    note + "<svg></svg>",
    "<span data-footnote=",
    "<figure>",
    `<figure><img src="${src}"><figcaption>`,
    "<figcaption>a",
    "<figcaption></figcaption>",
    `<img src="${src}">`,
    "<b>a</b>" + note + "b</span>",
  ]) {
    const html = part.repeat(Math.ceil(100_000 / part.length)) + ">";
    let clean = "";
    assert.ok(time(() => (clean = cleanHtml(html))) < 4000, part);
    assert.ok(clean.length < html.length * 3, part);
    for (const text of [html, clean]) {
      assert.ok(time(() => htmlText(text)) < 4000, part);
      assert.ok(time(() => htmlNotes(text)) < 4000, part);
      assert.ok(time(() => toMarkdown(fromHtml(text))) < 4000, part);
      assert.ok(time(() => toHtml(fromHtml(text))) < 4000, part);
    }
  }
});
