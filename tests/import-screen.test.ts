import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import {
  AlignmentType,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  DeletedTextRun,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  PageNumber,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import {
  addProject,
  changedParts,
  gamesClash,
  takeOut,
} from "../shared/addProject.ts";
import { freshGame, line } from "../shared/game.ts";
import { contentsOf, isEmpty, type Found } from "../shared/imports.ts";
import {
  blank,
  id,
  newAct,
  newChapter,
  newScene,
  type Project,
} from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { ImportError } from "../server/imports/problem.ts";
import { read } from "../server/imports/read.ts";
import { importer } from "../server/imports/worker.ts";
import { startApp } from "./inProcess.ts";
import { png } from "./manuscripts.ts";

const text = (body: string) => ({ ...newScene(), body, html: true });
const chapter = (title: string, ...bodies: string[]) => ({
  ...newChapter(),
  title,
  scenes: bodies.map(text),
});
function book(title: string, ...chapters: ReturnType<typeof chapter>[]) {
  const p = blank();
  p.title = title;
  p.acts[0].chapters = chapters;
  return p;
}
const refused = (file: Buffer, type: string, message: RegExp) =>
  assert.rejects(read(file, { type }), (error) => {
    assert.ok(error instanceof ImportError, String(error));
    assert.match(error.message, message);
    return true;
  });

test("a Word file says what it holds and what is left out", async () => {
  const file = await Packer.toBuffer(
    new Document({
      comments: {
        children: [
          {
            id: 0,
            author: "Nell Tide",
            date: new Date(),
            children: [new Paragraph("Too early?"), new Paragraph("Ask Sam.")],
          },
        ],
      },
      sections: [
        {
          headers: {
            default: new Header({ children: [new Paragraph("Tide / MILL")] }),
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun({ children: [PageNumber.CURRENT] })],
                }),
              ],
            }),
          },
          children: [
            new Paragraph({ text: "One", heading: HeadingLevel.HEADING_1 }),
            new Paragraph({
              children: [
                new TextRun("It was "),
                new CommentRangeStart(0),
                new TextRun({ text: "nearly", bold: true }),
                new TextRun(" dawn"),
                new CommentRangeEnd(0),
                new TextRun({ children: [new CommentReference(0)] }),
                new DeletedTextRun({
                  text: " already",
                  id: 1,
                  author: "Sam",
                  date: "2026-01-01T00:00:00Z",
                }),
                new TextRun("."),
              ],
            }),
            new Paragraph({
              children: [
                new ImageRun({
                  type: "png",
                  data: png,
                  transformation: { width: 301, height: 300 },
                  altText: { name: "p", title: "", description: "A <mill>" },
                }),
              ],
            }),
            new Paragraph({
              style: "Caption",
              children: [
                new TextRun("The mill "),
                new TextRun({ text: "once", italics: true }),
                new TextRun("."),
              ],
            }),
            new Paragraph({
              children: [
                new TextRun("End."),
                new ImageRun({
                  type: "gif",
                  data: Buffer.from("GIF89a"),
                  transformation: { width: 10, height: 10 },
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  const found = await read(file, { type: "docx" });
  assert.equal(found.kind, "word");
  const scene = found.project.acts[0].chapters[0].scenes[0];
  const [picture] = found.media;
  assert.equal(
    scene.body,
    `<p>It was <strong>nearly</strong> dawn.</p><figure data-width="50"><img src="/api/media/${picture.id}" alt="A &lt;mill&gt;" width="1" height="1"><figcaption>The mill <em>once</em>.</figcaption></figure><p>End.</p>`,
  );
  assert.deepEqual(Buffer.from(picture.data, "base64"), png);
  assert.equal(picture.title, "A <mill>");
  assert.equal(picture.mime, "image/png");
  assert.partialDeepStrictEqual(scene.comments, [
    {
      author: "Nell Tide",
      body: "Too early?\nAsk Sam.",
      quote: "nearly dawn",
      resolved: false,
    },
  ]);
  assert.deepEqual(found.left, [
    { key: "picture", n: 1, names: ["gif"] },
    { key: "deletion", n: 1 },
    // The footer has only a page number.
    { key: "margin", n: 1 },
  ]);
  assert.deepEqual(found.moved, [{ key: "comment", n: 1 }]);
  assert.partialDeepStrictEqual(found.contents, {
    acts: [{ title: "", chapters: [{ title: "One", scenes: 1, words: 8 }] }],
    scenes: 1,
    pictures: 1,
    footnotes: 0,
  });
});

test("other formats say what became of the rest", async () => {
  const novel = await read(
    Buffer.from(
      zipSync({
        "novel.md": strToU8("# Mill\nby Nell\n\n## I\n\n### One\nDawn."),
        "images/map.png": png,
        "__MACOSX/novel.md": strToU8(""),
        "characters/sam/metadata.json": strToU8(
          JSON.stringify({
            id: "sam",
            attributes: { name: "Sam", color: "red", notes: "", tags: [] },
          }),
        ),
        "characters/sam/entry.md": strToU8("---\ntitle: Sam\n---\nMiller."),
      }),
    ),
    { type: "zip" },
  );
  assert.equal(novel.kind, "novelcrafter");
  assert.deepEqual(novel.left, [
    { key: "file", n: 1, names: ["images/map.png"] },
    { key: "field", n: 1, names: ["color"] },
  ]);

  const script = await read(
    Buffer.from(
      "Title: Mill\nFormat: draft\n\nINT. MILL - DAY\n\nRain. [[Louder]]\n\n/* cut */\n",
    ),
    { type: "fountain" },
  );
  assert.deepEqual(script.moved, [
    { key: "titlePage", n: 1 },
    { key: "comment", n: 1 },
    { key: "aside", n: 1 },
  ]);

  const newer = { ...blank(), readingPlan: ["Monday"] };
  const data = await read(Buffer.from(JSON.stringify(newer)), { type: "json" });
  assert.deepEqual(data.lost, ["reading plan"]);
});

test("a file that can't be read says why", async () => {
  const zip = (files: Record<string, Uint8Array>) =>
    Buffer.from(zipSync(files));
  await refused(Buffer.alloc(0), "docx", /empty/);
  await refused(Buffer.from("{"), "json", /^Invalid file/);
  await refused(Buffer.from("%PDF-1.7"), "pdf", /PDF can't be imported/);
  await refused(
    Buffer.from("d0cf11e0a1b11ae1", "hex"),
    "doc",
    /without a password/,
  );
  await refused(
    zip({ mimetype: strToU8("x"), "content.xml": strToU8("<x/>") }),
    "odt",
    /OpenDocument/,
  );
  await refused(zip({ "a.png": png }), "zip", /Nothing in this ZIP/);
  // Files for an open game have their own place.
  const game = '{"version":1,"lines":[],"variables":[],"quests":[]}';
  await refused(Buffer.from(game), "json", /Restore a game/);
  await refused(
    zip({ "game.json": Buffer.from(game), "vo/a.default.wav": png }),
    "zip",
    /Restore a game/,
  );
  await refused(Buffer.from(":: Start\nHello"), "twee", /Import from Twine/);
  await refused(
    Buffer.from('<html><tw-storydata name="T"></tw-storydata></html>'),
    "html",
    /Import from Twine/,
  );
  await refused(
    zip({ "word/document.xml": new Uint8Array(41_000_000) }),
    "docx",
    /more text than can be read/,
  );
  const locked = zip({ "novel.md": strToU8("# A") });
  locked.writeUInt16LE(1, locked.indexOf("PK\x01\x02", 0, "latin1") + 8);
  await refused(locked, "zip", /protected with a password/);
  await refused(
    Buffer.from(JSON.stringify({ ...blank(), version: 2 })),
    "json",
    /newer version/,
  );
});

test("a file without text is called empty", async () => {
  const file = await Packer.toBuffer(
    new Document({ title: "x", sections: [{ children: [new Paragraph("")] }] }),
  );
  const found = await read(file, { type: "docx" });
  assert.ok(isEmpty(found.project));
  assert.equal(found.contents.words, 0);
  assert.ok(!isEmpty(book("", chapter("", "<p>One.</p>"))));
  assert.ok(!isEmpty({ ...blank(), glossary: "Mill: a mill" }));
});

test("files are read one at a time, and nobody can fill the queue", async () => {
  const files = importer({ most: 3, each: 2 });
  const file = Buffer.from("INT. MILL - DAY\n\nRain.");
  const ask = (who: string, signal?: AbortSignal) =>
    files.read(file, { type: "fountain" }, who, signal);
  try {
    const left = new AbortController();
    const first = ask("nell", left.signal),
      // The first is being read, these two wait.
      more = [ask("nell"), ask("nell")];
    await assert.rejects(ask("nell"), { busy: true });
    const other = ask("sam");
    await assert.rejects(ask("ann"), { busy: true });
    // Leaving ends the reading, and the others go on.
    left.abort();
    await assert.rejects(first, ImportError);
    for (const answer of await Promise.all([...more, other])) {
      const found: Found = JSON.parse(Buffer.from(answer).toString());
      assert.equal(found.contents.words, 1);
    }
    const slow = importer({ timeout: 1 });
    await assert.rejects(slow.read(file, { type: "fountain" }), /too long/);
    await slow.close();
    const last = ask("nell");
    await files.close();
    await assert.rejects(last, { busy: true });
    await assert.rejects(ask("nell"), { busy: true });
  } finally {
    await files.close();
  }
});

test("reading a file over HTTP saves nothing", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      viewer = await app.person("reader", "viewer");
    const file = Buffer.from("INT. MILL - DAY\n\nRain.");
    const before = await (await app.call("/api/project", owner)).text();
    const answer = await app.call("/api/preview?type=fountain", owner, file);
    assert.equal(answer.status, 200);
    assert.equal(((await answer.json()) as Found).contents.scenes, 1);
    assert.equal(
      (await app.call("/api/preview?type=json", owner, file)).status,
      400,
    );
    assert.equal(
      (await app.call("/api/preview?type=fountain", viewer, file)).status,
      403,
    );
    assert.equal((await app.call("/api/preview", owner, {})).status, 400);
    assert.equal(await (await app.call("/api/project", owner)).text(), before);
  } finally {
    await app.stop();
  }
});

test("a file is added after the last chapter, and taken out again", () => {
  const open = book("Open", chapter("One", "<p>A.</p>"));
  open.entries.push({
    id: "sam",
    title: "Sam",
    category: "Characters",
    tags: [],
    aliases: [],
    body: "sam",
    always: false,
    manual: false,
    shared: true,
  });
  open.goal = 500;
  // The same project, saved earlier: every id is taken.
  const file = structuredClone(open);
  file.title = "Other";
  file.goal = 900;
  file.glossary = "Mill: a mill";
  file.dictionary = ["Tidewater"];
  file.categories = [
    { id: "Characters", title: "Characters" },
    { id: "x", title: "Ships" },
  ];
  const scene = file.acts[0].chapters[0].scenes[0];
  scene.cast = ["sam"];
  scene.title = "sam";
  const note = id();
  scene.body = `<p>A.<span data-footnote="${note}">N.</span> <span data-codex="${open.acts[0].id}">x</span></p>`;
  open.acts[0].chapters[0].scenes[0].body = scene.body;

  const p = structuredClone(open);
  const added = addProject(p, file);
  schema.parse(p);
  assert.equal(p.title, "Open");
  assert.equal(p.goal, 500);
  assert.equal(p.acts.length, 1);
  assert.deepEqual(
    p.acts[0].chapters.map((c) => c.title),
    ["One", "One"],
  );
  const [, copy] = p.acts[0].chapters,
    [, sam] = p.entries;
  assert.equal(copy.scenes[0].id, added.scene);
  assert.notEqual(sam.id, "sam");
  assert.equal(sam.shared, undefined);
  assert.deepEqual(copy.scenes[0].cast, [sam.id]);
  // Words stay as they are, also when they look like an id.
  assert.equal(copy.scenes[0].title, "sam");
  assert.equal(sam.body, "sam");
  assert.equal(sam.category, "Characters");
  assert.ok(!copy.scenes[0].body.includes(note));
  assert.ok(!copy.scenes[0].body.includes(open.acts[0].id));
  assert.deepEqual(p.categories?.at(-1)?.title, "Ships");
  assert.deepEqual(p.dictionary, ["Tidewater"]);

  // What was written in the meantime stays.
  p.acts[0].chapters[0].title = "First";
  takeOut(p, added);
  const expected = structuredClone(open);
  expected.acts[0].chapters[0].title = "First";
  assert.deepEqual(p, expected);
});

test("Undo of an added file never takes work with it", () => {
  const file = book("File", chapter("New", "<p>From the file.</p>"));
  file.acts[0].chapters[0].scenes[0].comments = [
    { id: "c", quote: "", body: "?", author: "Nell", from: 0, resolved: false },
  ];
  file.acts[0].chapters.push(chapter("Last", "<p>Also.</p>"));
  file.entries = [
    {
      id: "sam",
      title: "Sam",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
    },
  ];
  file.events = [{ id: "ev", title: "Flood", when: "", scene: "", body: "" }];
  file.game = { ...freshGame(), lines: [{ ...line(""), text: "Hello" }] };
  /** What Undo says and does after some more work in the project. */
  const undo = (work: (p: Project) => unknown) => {
    const p = book("Open", chapter("Own", "<p>Mine.</p>"));
    const added = addProject(p, file);
    work(p);
    const { changed, stay } = changedParts(p, added);
    takeOut(p, added);
    schema.parse(p);
    return {
      p,
      changed: [...changed.values()],
      stay,
      titles: p.acts[0].chapters.map((c) => c.title),
      trash: p.trash?.map((t) => t.item.title) ?? [],
    };
  };
  // Saving tidies a file, which is nobody's work.
  const saved = undo((p) => {
    p.entries[0].shared = false;
    p.acts[0].chapters[1].scenes[0].comments![0].author = "Nell (added by me)";
    p.acts[0].chapters[0].title = "Mine";
  });
  assert.deepEqual(
    [saved.changed, saved.titles, saved.trash],
    [[], ["Mine"], []],
  );
  assert.equal(saved.p.game, undefined);

  // Something was written in the file's text: all of it goes to the trash.
  const written = undo((p) => {
    p.acts[0].chapters[1].scenes[0].body += "<p>Since.</p>";
    p.entries[0].body = "Since.";
  });
  assert.deepEqual(written.changed, ["Scene 2.1", "“Sam”"]);
  assert.deepEqual(written.titles, ["Own"]);
  assert.deepEqual(written.trash.toSorted(), ["Last", "New", "Sam"]);
  assert.match(JSON.stringify(written.p.trash), /Since.*Since/);

  // Own scenes in an added chapter stay there, and own chapters keep one.
  const moved = undo((p) => {
    const [own, added, last] = p.acts[0].chapters;
    added.scenes.push(own.scenes.pop()!);
    own.scenes.push(last.scenes.pop()!);
    last.scenes.push({ ...newScene(), title: "Written here" });
  });
  assert.deepEqual(moved.changed, ["“New”", "“Last”"]);
  assert.deepEqual(moved.titles, ["Own", "New", "Last"]);
  const [own, kept, last] = moved.p.acts[0].chapters;
  assert.deepEqual(
    [own.scenes[0].body, kept.scenes.length, kept.scenes[0].body],
    ["", 1, "<p>Mine.</p>"],
  );
  assert.deepEqual(
    last.scenes.map((x) => x.title),
    ["Written here"],
  );
  assert.deepEqual(moved.trash, ["Sam", "", ""]);

  // The trash can't hold a game or an event.
  const played = undo((p) => {
    p.game!.lines.push({ ...line(""), text: "Since" });
    p.events![0].body = "Since";
  });
  assert.deepEqual(played.stay.toSorted(), ["the game", "“Flood”"]);
  assert.equal(played.p.game!.lines.length, 2);
  assert.equal(played.p.events!.length, 1);
  assert.deepEqual(played.titles, ["Own"]);
});

test("acts stay acts, and an empty project gets no leftover chapter", () => {
  const file = book("File", chapter("One", "<p>A.</p>"));
  file.acts[0].title = "Dawn";
  file.acts.push({ ...newAct(), title: "Dusk" });
  const open = book("Open", chapter("Zero", "<p>Z.</p>"));
  addProject(open, file);
  assert.deepEqual(
    open.acts.map((a) => a.title),
    ["", "Dawn", "Dusk"],
  );
  const fresh = blank();
  const added = addProject(fresh, book("File", chapter("One", "<p>A.</p>")));
  assert.deepEqual(contentsOf(fresh).acts, [
    { title: "", chapters: [{ title: "One", scenes: 1, words: 1 }] },
  ]);
  takeOut(fresh, added);
  assert.ok(isEmpty(fresh));
});

test("a project keeps its own game", () => {
  const game = (words: string) => ({
    ...freshGame(),
    lines: [{ ...line(""), text: words }],
  });
  const open = { ...blank(), game: game("Mine") },
    file = { ...blank(), game: game("Theirs") };
  assert.ok(gamesClash(open, file));
  addProject(open, file);
  assert.equal(open.game.lines[0].text, "Mine");
  const other = blank();
  assert.ok(!gamesClash(other, file));
  const added = addProject(other, file);
  assert.equal(other.game?.lines[0].text, "Theirs");
  takeOut(other, added);
  assert.equal(other.game, undefined);
});
