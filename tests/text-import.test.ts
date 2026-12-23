import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import type { Project } from "../shared/model.ts";
import { read, type How } from "../server/imports/read.ts";
import { ImportError } from "../server/imports/problem.ts";
import { png } from "./manuscripts.ts";

const open = (text: string | Uint8Array, type = "md", how: Partial<How> = {}) =>
  read(Buffer.from(text as string), { type, ...how });
const pack = (files: Record<string, string | Uint8Array>) =>
  Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, data]) => [
          name,
          typeof data === "string" ? strToU8(data) : data,
        ]),
      ),
    ),
  );
/** Acts, chapters and scenes as "title|body". Ids of notes become numbers. */
function shape(p: Project) {
  let n = 0;
  return p.acts.map((a) => [
    a.title,
    ...a.chapters.map((c) => [
      c.title,
      ...c.scenes.map(
        (s) =>
          s.title +
          "|" +
          s.body
            .replace(/data-footnote="[^"]+"/g, () => `note="${++n}"`)
            .replace(/media\/[\da-f]{32}/g, "media/ID"),
      ),
    ]),
  ]);
}

test("Markdown headings become acts, chapters and scenes", async () => {
  const own = await open(
    "# The Mill\n\nby Nell Tide\n\n## Dawn\n\n### One\n\nA.\n\n* * *\n\nB.\n\n***\n\nC.\n\n### Two\n\n#### The pond\n\nD.\n\n## Dusk\n\n### Three\n\nE.\n",
  );
  assert.equal(own.kind, "markdown");
  assert.equal(own.project.title, "The Mill");
  assert.equal(own.project.author, "Nell Tide");
  assert.deepEqual(shape(own.project), [
    [
      "Dawn",
      ["One", "|<p>A.</p>", "|<p>B.</p><hr><p>C.</p>"],
      ["Two", "The pond|<p>D.</p>"],
    ],
    ["Dusk", ["Three", "|<p>E.</p>"]],
  ]);
  assert.equal(own.headings, "acts");

  const flat = await open("# The Mill\n\n### One\n\nA.\n\n### Two\n\nB.");
  assert.deepEqual(shape(flat.project), [
    ["", ["One", "|<p>A.</p>"], ["Two", "|<p>B.</p>"]],
  ]);
  assert.equal(flat.headings, undefined);
});

test("the writer decides what the largest headings are", async () => {
  const text = "# One\n\nWords.\n\n## Pond\n\nA.\n\n# Two\n\n## Mill\n\nB.";
  const guess = await open(text);
  assert.equal(guess.headings, "chapters");
  assert.deepEqual(shape(guess.project), [
    [
      "",
      ["One", "|<p>Words.</p>", "Pond|<p>A.</p>"],
      ["Two", "Mill|<p>B.</p>"],
    ],
  ]);
  const acts = await open(text, "md", { headings: "acts" });
  assert.equal(acts.headings, "acts");
  assert.deepEqual(shape(acts.project), [
    ["One", ["", "|<p>Words.</p>"], ["Pond", "|<p>A.</p>"]],
    ["Two", ["Mill", "|<p>B.</p>"]],
  ]);
  const words = await open("# Part 1\n\nMotto.\n\n## Chapter 1\n\nA.");
  assert.equal(words.headings, "acts");
});

test("footnotes, comments and links keep their places", async () => {
  const found = await open(
    [
      '*Really.*[^1] Yes[^Long].^[Inline *one*.] "So"[^1]',
      "",
      "Text <!-- check this --> goes on [here][x] and [^missing].",
      "",
      "<!--",
      "Two",
      "lines",
      "-->",
      "",
      "```",
      "[^1] <!-- code -->",
      "```",
      "",
      "[^1]: A *note*",
      "that goes on.",
      "",
      "[^long]: First.",
      "",
      "    Second.",
      "",
      "After the note. <!-- never closed",
      "",
      "[^unused]: Nobody refers to this.",
      "[x]: https://example.com",
      "[y]: https://example.org",
    ].join("\n"),
  );
  assert.deepEqual(shape(found.project), [
    [
      "",
      [
        "",
        '|<p><em>Really.</em><span note="1">A <em>note</em> that goes on.</span> Yes<span note="2">First.<br>Second.</span>.<span note="3">Inline <em>one</em>.</span> "So"<span note="4">A <em>note</em> that goes on.</span></p>'.replaceAll(
          ' "So"',
          " &quot;So&quot;",
        ) +
          '<p>Text  goes on <a href="https://example.com">here</a> and [^missing].</p>' +
          "<pre><code>[^1] &lt;!-- code --&gt;</code></pre>" +
          "<p>After the note. &lt;!-- never closed</p>",
      ],
    ],
  ]);
  const [scene] = found.project.acts[0].chapters[0].scenes;
  assert.partialDeepStrictEqual(scene.comments, [
    { body: "check this" },
    { body: "Two\nlines" },
  ]);
  assert.deepEqual(found.moved, [
    { key: "comment", n: 2 },
    { key: "loose", n: 2 },
  ]);
  assert.equal(
    found.project.snippets[0].body,
    "[unused] Nobody refers to this.\n\n[y]: https://example.org",
  );
  assert.equal(found.contents.footnotes, 4);
});

test("a footnote that is repeated without end is left out and counted", async () => {
  const { contents, left } = await open(
    "[^1]".repeat(1000) + "\n\n[^1]: " + "x".repeat(20_000),
  );
  assert.deepEqual(left, [{ key: "note", n: 1000 - contents.footnotes }]);
  assert.ok(contents.footnotes > 10 && contents.footnotes < 1000);
});

test("the data at the start of a Markdown file is used and named", async () => {
  const { project, left } = await open(
    "---\ntitle: The Mill\nauthors:\n  - Nell\n  - Sam\nlang: el\ntags: [a, b]\nstatus: draft\n---\n\nRain.",
  );
  assert.equal(project.title, "The Mill");
  assert.equal(project.author, "Nell, Sam");
  assert.equal(project.language, "el");
  assert.deepEqual(left, [{ key: "field", n: 2, names: ["tags", "status"] }]);
  // A break at the start is not data.
  const other = await open(
    "---\nShe said: no. It was late.\nRain fell\n---\nEnd.",
  );
  assert.match(other.project.acts[0].chapters[0].scenes[0].body, /Rain fell/);
});

test("underlined titles, breaks and indented paragraphs", async () => {
  const long =
    "The tide went out before dawn and left the lantern standing in the mud.";
  const { project } = await open(
    `The Mill\n===\n\nOne\n---\n\n\t“${long}”\n\n    ${long}\n---\n${long}\n\n#\n\n⁂\n\nEnd\n\nTwo\n---\n\n- a\n\n      code`,
    "markdown",
  );
  assert.equal(project.title, "The Mill");
  assert.deepEqual(shape(project), [
    [
      "",
      [
        "One",
        `|<p>“${long}”</p><p>${long}</p>`,
        `|<p>${long}</p>`,
        "|<p>End</p>",
      ],
      ["Two", "|<ul><li><p>a</p><pre><code>code</code></pre></li></ul>"],
    ],
  ]);
});

test("pictures in a Markdown file are kept, others are named", async () => {
  const { media, left, project } = await open(
    `![A mill](data:image/png;base64,${png.toString("base64")})\n\n![x](https://example.com/a.png)\n\n![y](other.png)`,
  );
  assert.equal(media.length, 1);
  assert.deepEqual(shape(project)[0][1], [
    "",
    '|<figure data-width="10"><img src="/api/media/ID" alt="A mill" width="1" height="1"></figure>',
  ]);
  assert.deepEqual(left, [
    { key: "picture", n: 2, names: ["https://example.com/a.png", "other.png"] },
  ]);
});

test("chapters of a plain text are found by the words above them", async () => {
  const found = await open(
    "The Mill\n\nby Nell Tide\n\nPART ONE\n\nChapter 1\nThe pond\n\nIt rained. It was\nnot *much*.\n\n* * *\n\nLater.\n\nChapter 2: The road\n\nPart of him knew.\n\nEpilogue\n\nEnd.",
    "txt",
  );
  assert.equal(found.kind, "text");
  assert.equal(found.project.title, "The Mill");
  assert.equal(found.project.author, "Nell Tide");
  assert.deepEqual(shape(found.project), [
    [
      "PART ONE",
      [
        "Chapter 1: The pond",
        "|<p>It rained. It was<br>not *much*.</p>",
        "|<p>Later.</p>",
      ],
      ["Chapter 2: The road", "|<p>Part of him knew.</p>"],
      ["Epilogue", "|<p>End.</p>"],
    ],
  ]);
  const greek = await open(
    "ΚΕΦΑΛΑΙΟ ΠΡΩΤΟ\n\nΈβρεχε.\n\nΚεφάλαιο Β΄\n\nΤέλος.",
    "txt",
  );
  assert.deepEqual(
    greek.contents.acts[0].chapters.map((c) => c.title),
    ["ΚΕΦΑΛΑΙΟ ΠΡΩΤΟ", "Κεφάλαιο Β΄"],
  );
  const numbers = await open("1\n\nA.\n\n1984 was cold.\n\n2\n\nB.", "txt");
  assert.deepEqual(
    numbers.contents.acts[0].chapters.map((c) => c.title),
    ["1", "2"],
  );
  const space = await open(
    "A.\n\n\n\n\nThe road\n\nB.\n\n\n\n\nThe sea\n\nC.",
    "txt",
  );
  assert.deepEqual(
    space.contents.acts[0].chapters.map((c) => c.title),
    ["", "The road", "The sea"],
  );
});

test("lines of a plain text are joined only where a program broke them", async () => {
  const broken = await open(
    "   It rained on the old mill for the whole of that night, and\nnobody in the village slept until the water had gone down.\n   Then it was morning, and all that was left of the bridge was\na post.",
    "txt",
  );
  assert.deepEqual(shape(broken.project)[0][1], [
    "",
    "|<p>It rained on the old mill for the whole of that night, and nobody in the village slept until the water had gone down.</p><p>Then it was morning, and all that was left of the bridge was a post.</p>",
  ]);
  const long = "It rained on the old mill for the whole of that night. "
    .repeat(4)
    .trim();
  const lines = await open(`Chapter One\n${long}\nShort.\n***\n${long}`, "txt");
  assert.deepEqual(shape(lines.project)[0][1], [
    "Chapter One",
    `|<p>${long}</p><p>Short.</p>`,
    `|<p>${long}</p>`,
  ]);
});

test("a text file with a screenplay or Markdown in it is read as such", async () => {
  const script = await open(
    "INT. MILL - DAY\n\nRain.\n\nEXT. POND - DAY\n\nSun.",
    "txt",
  );
  assert.equal(script.kind, "fountain");
  assert.equal(script.contents.scenes, 2);
  const marked = await open("# One\n\nA *b*.\n\n# Two\n\nC.", "txt");
  assert.deepEqual(shape(marked.project), [
    ["", ["One", "|<p>A <em>b</em>.</p>"], ["Two", "|<p>C.</p>"]],
  ]);
});

test("old encodings are recognised, and the writer can choose another", async () => {
  const greek =
    "Ήταν μια σκοτεινή και θυελλώδης νύχτα. Η Μαρία άναψε το φανάρι.";
  // The letters of Windows-1253, as Node can only read them.
  const table = new Map(
    Array.from({ length: 128 }, (_, i) => [
      new TextDecoder("windows-1253").decode(Uint8Array.of(i + 128)),
      i + 128,
    ]),
  );
  const old = Uint8Array.from(greek, (c) => table.get(c) ?? c.charCodeAt(0));
  const found = await open(old, "txt");
  assert.equal(found.encoding, "windows-1253");
  assert.equal(found.contents.start, greek);
  const other = await open(old, "txt", { encoding: "windows-1252" });
  assert.equal(other.encoding, "windows-1252");
  assert.notEqual(other.contents.start, greek);

  const french = "Le café était fermé, et l’été déjà loin.";
  const west = await open(
    Buffer.from(french.replace("’", "'"), "latin1"),
    "txt",
  );
  assert.equal(west.encoding, "windows-1252");
  assert.equal(west.contents.start, french.replace("’", "'"));

  for (const file of [
    Buffer.from("\ufeff" + greek, "utf8"),
    Buffer.from("\ufeff" + greek, "utf16le"),
    Buffer.from("\ufeff" + greek, "utf16le").swap16(),
    Buffer.from(greek, "utf16le"),
  ]) {
    const { contents, encoding } = await open(file, "txt");
    assert.equal(contents.start, greek);
    assert.equal(encoding, undefined);
  }
  const damaged = Buffer.from(greek + " x");
  damaged[damaged.length - 1] = 0xff;
  const hurt = await open(damaged, "txt");
  assert.equal(hurt.contents.start, greek + " �");
  assert.deepEqual(hurt.moved, [{ key: "damaged", n: 1 }]);
});

test("an archive with one file for each chapter", async () => {
  const found = await open(
    pack({
      "The Mill/book.md": "---\ntitle: The Mill\nauthor: Nell\n---\n",
      "The Mill/1 Dawn/2 The road.md": "Rain.\n\n![m](../images/mill%201.png)",
      "The Mill/1 Dawn/1 x.md": "# One\n\nA.\n\n## Pond\n\nB.",
      "The Mill/2 Dusk/10.txt": "Late.\n\n***\n\nLater.",
      "The Mill/2 Dusk/9 Nine.markdown": "C.\n\n# Scene\n\nD.",
      "The Mill/images/mill 1.png": png,
      "The Mill/images/unused.png": png,
      "The Mill/notes.pdf": "x",
      "__MACOSX/The Mill/._book.md": "x",
    }),
    "zip",
  );
  assert.equal(found.kind, "chapters");
  assert.equal(found.project.title, "The Mill");
  assert.equal(found.project.author, "Nell");
  assert.deepEqual(shape(found.project), [
    [
      "Dawn",
      ["One", "|<p>A.</p>", "Pond|<p>B.</p>"],
      [
        "The road",
        '|<p>Rain.</p><figure data-width="10"><img src="/api/media/ID" alt="m" width="1" height="1"></figure>',
      ],
    ],
    [
      "Dusk",
      ["Nine", "|<p>C.</p>", "Scene|<p>D.</p>"],
      ["", "|<p>Late.</p>", "|<p>Later.</p>"],
    ],
  ]);
  assert.deepEqual(found.left, [
    {
      key: "file",
      n: 2,
      names: ["The Mill/images/unused.png", "The Mill/notes.pdf"],
    },
  ]);
  // Names that lead out of the archive lead nowhere.
  const odd = await open(
    pack({ "../../a.md": "A.\n\n![x](../../../etc/passwd)\n\n![y](%zz)" }),
    "zip",
  );
  assert.deepEqual(odd.left, [
    { key: "picture", n: 2, names: ["../../../etc/passwd", "%zz"] },
  ]);
});

test("files that are no text are refused", async () => {
  await assert.rejects(open(png, "txt"), ImportError);
  await assert.rejects(open(png, "md"), ImportError);
  await assert.rejects(
    open(pack({ "a.md": new Uint8Array(101_000_000) }), "zip"),
    /more text/,
  );
});

test("hostile text takes time in proportion to its size", async () => {
  const n = 40_000;
  const cases: Record<string, string> = {
    comments: "<!--a-->".repeat(n),
    "open comments": "<!--".repeat(n),
    "comment lines": "<!--\n".repeat(n) + "-->",
    notes: "[^1]".repeat(n) + "\n\n[^1]: " + "x".repeat(2000),
    "open notes": "^[[x]".repeat(n),
    definitions: "[^a]: b\n\n\n".repeat(n),
    targets: "[a]: b\n".repeat(n) + "[a]".repeat(n),
    marks: "*_".repeat(n),
    hashes: "# " + "# ".repeat(n) + "x",
    headings: "# a\n".repeat(n),
    fences: "```\n".repeat(n + 1),
    underlines: "a\n---\n".repeat(n),
    quotes: "> ".repeat(n),
    lists: "- ".repeat(n),
    spaces: " ".repeat(n * 5) + "x\n\n",
    brackets: "[".repeat(n),
    data: "---\n" + "a: b\n".repeat(400) + "x".repeat(n) + "\n---\n",
  };
  for (const [name, text] of Object.entries(cases))
    for (const type of ["md", "txt"]) {
      const from = performance.now();
      await open(text, type).catch((e) =>
        assert.ok(e instanceof ImportError, name),
      );
      const time = performance.now() - from;
      assert.ok(time < 8000, `${name} as ${type} took ${Math.round(time)} ms`);
    }
});
