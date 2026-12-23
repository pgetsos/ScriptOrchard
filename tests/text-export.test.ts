import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { defaultOptions, readOptions, type Format } from "../shared/exports.ts";
import { blank, type Project } from "../shared/model.ts";
import { manuscriptOf } from "../server/export/edition.ts";
import { make as makeFile } from "../server/publish.ts";
import { read } from "../server/imports/read.ts";

function book(): Project {
  const p = blank();
  p.title = "The Mill: a story/tale";
  p.author = 'Nell "N" Tide';
  p.language = "en";
  const scene = (title: string, body: string) => ({
    ...structuredClone(p.acts[0].chapters[0].scenes[0]),
    id: crypto.randomUUID(),
    title,
    body,
    html: true,
  });
  const chapter = (title: string, scenes: ReturnType<typeof scene>[]) => ({
    ...structuredClone(p.acts[0].chapters[0]),
    id: crypto.randomUUID(),
    title,
    scenes,
  });
  p.acts = [
    {
      ...p.acts[0],
      title: "Dawn",
      chapters: [
        chapter("The pond", [
          scene(
            "",
            '<p>It <em>rained</em>.<span data-footnote="note0001">Not <strong>much</strong>.</span></p><p>One<br>two</p>',
          ),
          scene("", "<p># Not a heading</p><hr><p>* no list</p>"),
        ]),
        chapter("../Road", [
          scene("", "<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>"),
        ]),
      ],
    },
    {
      ...structuredClone(p.acts[0]),
      id: crypto.randomUUID(),
      title: "Dusk",
      chapters: [
        chapter("CON", [
          scene("", "<blockquote><p>Q</p><p>R</p></blockquote>"),
        ]),
      ],
    },
  ];
  return p;
}
const date = new Date("2026-03-04T05:06:08Z");
const make = async (p: Project, format: Format) => {
  const options = readOptions(format, { titles: "1" });
  assert.ok(typeof options !== "string", String(options));
  return Buffer.from(
    (await makeFile(manuscriptOf(p, options), options, { date })).data,
  );
};
const bodies = (p: Project) =>
  p.acts.map((act) => [
    act.title,
    ...act.chapters.map((c) => [
      c.title,
      ...c.scenes.map((s) =>
        s.body.replace(/data-footnote="[^"]+"/g, "data-footnote"),
      ),
    ]),
  ]);

test("chapters in Markdown files come back as they were", async () => {
  const p = book(),
    file = await make(p, "chapters");
  assert.deepEqual(Object.keys(unzipSync(file)), [
    "The Mill a story tale/book.md",
    "The Mill a story tale/1 Dawn/1 The pond.md",
    "The Mill a story tale/1 Dawn/2 .. Road.md",
    "The Mill a story tale/2 Dusk/3 CON.md",
  ]);
  const back = await read(file, { type: "zip" });
  assert.equal(back.kind, "chapters");
  assert.equal(back.project.title, p.title);
  assert.equal(back.project.author, p.author);
  assert.equal(back.project.language, "en");
  assert.deepEqual(bodies(back.project), bodies(p));
  assert.deepEqual(back.left, []);
  // The same version gives the same file.
  assert.deepEqual(file, await make(p, "chapters"));
});

test("chapters outside of named acts stay where they are", async () => {
  const p = book();
  p.acts[1].title = "";
  p.acts.push({
    ...structuredClone(p.acts[1]),
    id: "act-three",
    title: "Night.",
  });
  const file = await make(p, "chapters");
  for (const name of Object.keys(unzipSync(file)))
    assert.doesNotMatch(name, /\.\//);
  const { project } = await read(file, { type: "zip" });
  assert.deepEqual(
    project.acts.map((a) => a.chapters.map((c) => c.title)),
    [["The pond", "../Road"], ["CON"], ["CON"]],
  );
});

test("the manuscript in Markdown comes back as it was", async () => {
  const p = book(),
    back = await read(await make(p, "markdown"), { type: "md" });
  assert.equal(back.project.title, p.title);
  assert.equal(back.project.author, p.author);
  assert.deepEqual(bodies(back.project), bodies(p));
});

test("plain text has no marks, and its chapters are found again", async () => {
  const text = (await make(book(), "text")).toString();
  assert.equal(
    text,
    `The Mill: a story/tale

by Nell "N" Tide





Dawn




The pond

It rained.[1]

One
two

* * *

# Not a heading

* * *

* no list

[1] Not much.




../Road

- a
  - b





Dusk




CON

    Q

    R
`,
  );
  const { project } = await read(Buffer.from(text), { type: "txt" });
  assert.equal(project.title, "The Mill: a story/tale");
  assert.deepEqual(
    project.acts.map((a) => [a.title, a.chapters.map((c) => c.title)]),
    [
      ["Dawn", ["The pond", "../Road"]],
      ["Dusk", ["CON"]],
    ],
  );
});

test("an empty project gives readable files", async () => {
  for (const format of ["text", "chapters"] as const)
    assert.ok((await make(blank(), format)).length);
  const files = unzipSync(await make(blank(), "chapters"));
  for (const [name, data] of Object.entries(files)) {
    assert.doesNotMatch(name, /^\/|\/\/|\.\./);
    assert.ok(strFromU8(data).trim());
  }
});

test("a Final Draft file says what it has no place for", async () => {
  const p = book(),
    options = defaultOptions("finalDraft"),
    { notice } = await makeFile(manuscriptOf(p, options), options);
  assert.match(notice, /names of acts and chapters/);
  assert.match(notice, /Footnotes are not part of a screenplay/);
});
