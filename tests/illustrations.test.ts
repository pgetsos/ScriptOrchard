import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import {
  defaultOptions,
  noticeHeader,
  type ExportOptions,
  type Format,
} from "../shared/exports.ts";
import {
  leftOut,
  limits,
  loadPictures,
  measure,
  readPicture,
} from "../server/export/pictures.ts";
import { make } from "../server/publish.ts";
import { checkEpub, noJava } from "./check-epub.ts";
import {
  figure,
  gallery,
  idOf,
  illustrated,
  note,
  pictures,
  type Sample,
} from "./illustrated.ts";
import { startApp } from "./inProcess.ts";
import { written } from "./manuscripts.ts";
import { random } from "./random.ts";
import { readPdf } from "./read-pdf.ts";

const file = (
  format: Format,
  p = illustrated(),
  chosen: Partial<ExportOptions> = {},
  files = gallery(),
) => make(p, { ...defaultOptions(format), ...chosen }, { pictures: files });
const parts = (data: Uint8Array) => {
  const files = unzipSync(data);
  for (const [name, part] of Object.entries(files))
    if (/\.(?:xhtml|opf|xml|rels)$/.test(name))
      new DOMParser({
        onError: (_level, message) => {
          throw Error(name + ": " + message);
        },
      }).parseFromString(strFromU8(part), "text/xml");
  return files;
};
const count = (text: string, part: string) => text.split(part).length - 1;

test("pictures are known by their content, with the size people see", () => {
  const sizes = Object.entries(pictures).map(([name, data]) => {
    const { kind, width, height, turned = 1 } = measure(data)!;
    return [name, kind, width, height, turned];
  });
  assert.deepEqual(sizes, [
    ["png", "png", 60, 40, 1],
    ["jpeg", "jpeg", 60, 40, 1],
    ["turned", "jpeg", 60, 40, 6],
    ["gif", "gif", 60, 40, 1],
    ["webp", "webp", 60, 40, 1],
  ]);
  assert.equal(readPicture("x", new Uint8Array()), "missing");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';
  assert.equal(readPicture("x", Buffer.from(svg.padEnd(200))), "damaged");
  const huge = Buffer.from(pictures.png);
  huge.writeUInt32BE(60_000, 16);
  huge.writeUInt32BE(60_000, 20);
  assert.equal(readPicture("x", huge), "large");
});

test("damaged pictures never stop an export", async () => {
  const { next } = random(7);
  const names = Object.keys(pictures) as Sample[];
  for (let round = 0; round < 20; round++) {
    const files = gallery();
    for (const name of names) {
      const data = Buffer.from(pictures[name]);
      for (let i = 0; i < 4; i++)
        data[Math.floor(next() * data.length)] = Math.floor(next() * 256);
      files.set(
        idOf(name),
        new Uint8Array(
          next() < 0.3 ? data.subarray(0, Math.floor(next() * 300)) : data,
        ),
      );
    }
    for (const format of ["epub", "pdf", "word"] as const)
      assert.ok((await file(format, illustrated(), {}, files)).data.length);
  }
});

test("an EPUB holds pictures once and shows notes in place", async () => {
  const p = illustrated();
  p.acts[0].chapters[1].scenes[0].body += figure(idOf("png"), { alt: "x" });
  const { data, notice } = await file("epub", p);
  const files = parts(data);
  assert.deepEqual(
    Object.keys(files)
      .filter((name) => name.startsWith("images/"))
      .sort(),
    ["gif.gif", "jpeg.jpg", "png.png", "turned.jpg", "webp.webp"].map(
      (name) => "images/picture-" + name,
    ),
  );
  assert.deepEqual(
    Buffer.from(files["images/picture-webp.webp"]),
    pictures.webp,
  );
  const one = strFromU8(files["c1.xhtml"]),
    two = strFromU8(files["c2.xhtml"]);
  assert.match(
    one,
    /<figure><img src="images\/picture-jpeg.jpg" alt="A house &amp; a sun" style="width: 60%"\/><figcaption>The <em>old<\/em> house<sup>/,
  );
  assert.match(one, /<figure style="text-align: left">/);
  // Six notes in the first chapter. The second one counts from the start.
  for (const [text, n] of [
    [one, 6],
    [two, 1],
  ] as const) {
    assert.equal(count(text, 'epub:type="noteref"'), n);
    assert.equal(count(text, 'epub:type="footnote"'), n);
    for (let i = 1; i <= n; i++) {
      assert.equal(count(text, `id="ref${i}" href="#note${i}"`), 1);
      assert.equal(count(text, `id="note${i}"`), 1);
    }
  }
  assert.match(one, /An <em>oil<\/em> lamp, see <a href="https:[^>]*>lamps/);
  // One without a description says so by having no alt at all.
  assert.match(two, /<img src="images\/picture-webp.webp" style/);
  assert.match(two, /<em>\[A lost \[picture\]\]<\/em>/);
  const opf = strFromU8(files["package.opf"]);
  assert.match(opf, /accessMode">visual/);
  assert.doesNotMatch(opf, /alternativeText/);
  assert.equal(
    notice,
    "One picture is missing from this project, so it was left out.",
  );
});

test("EPUBCheck accepts pictures and notes", { skip: noJava }, async () => {
  const { data } = await make(
    illustrated(),
    { ...defaultOptions("epub"), titles: true },
    { pictures: gallery(), cover: { data: pictures.jpeg } },
  );
  assert.equal(await checkEpub(data), "");
});

test("a PDF shows pictures, and notes below the lines they belong to", async () => {
  const { data, notice } = await file("pdf");
  const { pages } = readPdf(Buffer.from(data));
  const text = pages.map((page) => page.lines.join("\n"));
  const first = text.findIndex((page) => page.includes("She lit the lantern"));
  assert.match(text[first], /lantern1 and went out, past the gate2\./);
  assert.match(text[first], /1\u00a0?An oil lamp, see lamps\./);
  assert.match(text[first], /In two lines\./);
  const second = text.find((page) => page.includes("counts from one"))!;
  assert.match(second, /counts from one1\.[^]*1\u00a0?First of the second/);
  // A note without words is no note, and leaves no number.
  assert.match(second, /Nothing in it\./);
  const raw = Buffer.from(data).toString("latin1");
  // Three pictures, and the mask of the one that can be looked through.
  assert.equal(count(raw, "/Subtype /Image"), 4);
  assert.match(notice, /^2 pictures were left out, as this kind of file/);
  assert.match(notice, /One picture is missing/);
});

test("long notes go on below the next pages, and none gets lost", async () => {
  const words = (name: string, n: number) =>
    Array.from({ length: n }, (_, i) => name + i).join(" ");
  const p = written(
    "Notes",
    [600, 5, 40, 2000, 3, 3, 3]
      .map(
        (n, i) =>
          `<p>${words("text" + i + "x", 160)}${note(words(`note${i}x`, n))} ${words("rest" + i + "x", 60)}</p>`,
      )
      .join(""),
  );
  for (const page of ["pocket", "a4"] as const) {
    const { data } = await file("pdf", p, { page });
    const { pages } = readPdf(Buffer.from(data));
    const all = pages.map((x) => x.lines.join(" "));
    const book = all.join(" ");
    for (const [i, n] of [600, 5, 40, 2000, 3, 3, 3].entries()) {
      const at = (word: string) => {
        const found = all.findIndex((x) =>
          new RegExp(`(?<![\\w])${word}(?![\\w])`).test(x),
        );
        assert.ok(found >= 0, word);
        return found;
      };
      for (let k = 0; k < n; k++)
        assert.equal(
          book.match(new RegExp(`note${i}x${k}(?!\\d)`, "g"))?.length,
          1,
        );
      // Each starts on the page with its number, and the text goes on.
      assert.equal(at(`note${i}x0`), at(`text${i}x159${i + 1}`));
    }
    // Nothing reaches below the margin.
    for (const { words, height } of pages)
      for (const { y } of words) assert.ok(y > 20 && y < height - 20);
  }
});

test("pictures and notes fit into any mix of blocks", async () => {
  const { next, below, chance } = random(11);
  const files = gallery();
  for (let round = 0; round < 40; round++) {
    let n = 0;
    const words = () => "word ".repeat(1 + below(60));
    const line = () =>
      `<p>${words()}${chance(0.4) ? note(`mark${n++}m ${"note ".repeat(below(chance(0.1) ? 900 : 40))}`) : ""}</p>`;
    const image = () =>
      figure(idOf(chance(0.5) ? "png" : "turned"), {
        width: 10 + below(90),
        caption: chance(0.5) ? words() + note(`mark${n++}m`) : "",
      });
    const blocks = (depth: number): string =>
      Array.from({ length: 1 + below(5) }, () => {
        const kind = next();
        if (depth > 2 || kind < 0.4) return line();
        if (kind < 0.6) return image();
        if (kind < 0.7) return `<blockquote>${blocks(depth + 1)}</blockquote>`;
        if (kind < 0.8) return `<ul><li>${blocks(depth + 1)}</li></ul>`;
        const row = () =>
          `<tr>${Array.from({ length: 1 + below(3) }, () => `<td${chance(0.2) ? ' rowspan="2"' : ""}>${blocks(depth + 2)}</td>`).join("")}</tr>`;
        return `<table><tbody>${row()}${row()}${chance(0.3) ? row() : ""}</tbody></table>`;
      }).join("");
    const p = written("Mix", blocks(0) + blocks(0));
    const { data } = await file("pdf", p, { page: "pocket" }, files);
    const book = readPdf(Buffer.from(data))
      .pages.flatMap((page) => page.lines)
      .join(" ");
    for (let i = 0; i < n; i++)
      assert.equal(book.split(`mark${i}m`).length - 1, 1, `${round}: ${i}`);
  }
});

test("a Word file has real pictures and footnotes", async () => {
  const { data, notice } = await file("word");
  const files = parts(data);
  const body = strFromU8(files["word/document.xml"]),
    notes = strFromU8(files["word/footnotes.xml"]);
  assert.equal(
    Object.keys(files).filter((name) => name.startsWith("word/media/")).length,
    4,
  );
  assert.equal(count(body, "<w:footnoteReference "), 7);
  assert.equal(count(body, '<w:numRestart w:val="eachSect"/>'), 2);
  assert.match(notes, /<w:pStyle w:val="FootnoteText"\/>/);
  assert.match(notes, /<w:i\/>[^]*?>oil</);
  assert.match(body, /descr="A house &amp; a sun"/);
  // The one that was taken sideways is turned upright.
  assert.match(body, /<a:xfrm rot="5400000"/);
  assert.match(body, /<w:pStyle w:val="Caption"\/>/);
  assert.match(notice, /^One picture was left out, as this kind of file/);
});

test("text files and screenplays say what they have no place for", async () => {
  const markdown = await file("markdown");
  const text = Buffer.from(markdown.data).toString();
  // The notes follow their chapter, and no number is used twice.
  assert.match(text, /\[\^6\]: From a quotation\.\n\n### Dark/);
  assert.match(text, /\[\^7\]: First of the second chapter\.\n$/);
  assert.match(text, /\\?\[A house & a sun\\?\]/);
  assert.equal(
    markdown.notice,
    "Text files hold no pictures. Their descriptions stand in their place.",
  );
  const script = await file("screenplay");
  assert.equal(
    script.notice,
    "Footnotes are not part of a screenplay, so they were left out. Pictures are not part of a screenplay, so they were left out.",
  );
});

test("the reasons for missing pictures are counted", () => {
  assert.equal(leftOut(new Map()), "");
  assert.equal(
    leftOut(
      new Map([
        ["a", "large"],
        ["b", "large"],
        ["c", "damaged"],
      ]),
    ),
    "2 pictures are larger than 20 MB or 50 megapixels, so they were left out. One picture is damaged or not a PNG, JPEG, GIF or WebP file, so it was left out.",
  );
});

const app = await startApp();
after(() => app.stop());

test("only pictures of the text are read, within the limits", () => {
  const { db } = app.store;
  const add = (id: string, data: Uint8Array) =>
    db
      .prepare("INSERT OR REPLACE INTO media VALUES('main',?,?,?,?)")
      .run(id, "Picture", "image/png", data);
  add("small-001", pictures.png);
  add("large-001", new Uint8Array(limits.bytes + 1));
  for (let i = 0; i < 6; i++) add("heavy-00" + i, new Uint8Array(limits.bytes));
  add("other-001", pictures.png);
  const ids = [
    "small-001",
    "large-001",
    "gone-0001",
    ...Array.from({ length: 6 }, (_, i) => "heavy-00" + i),
  ];
  const p = written("Pictures", ids.map((id) => figure(id)).join(""));
  const found = loadPictures(db, "main", p, "epub");
  assert.deepEqual(
    [...found].map(([id, x]) => [id, typeof x === "string" ? x : x.length]),
    [
      ["small-001", pictures.png.length],
      ["large-001", "large"],
      ["gone-0001", "missing"],
      // The small one has taken some of the room for five of these.
      ...[0, 1, 2, 3].map((i) => ["heavy-00" + i, limits.bytes]),
      ["heavy-004", "together"],
      ["heavy-005", "together"],
    ],
  );
  assert.equal(loadPictures(db, "main", p, "markdown").size, 0);
  assert.equal(loadPictures(db, "elsewhere", p, "epub").get(ids[0]), "missing");
  db.exec("DELETE FROM media");
});

test("a reader's file holds only what a reader may see", async () => {
  const { db } = app.store;
  for (const name of Object.keys(pictures) as Sample[])
    db.prepare("INSERT INTO media VALUES('main',?,?,?,?)").run(
      idOf(name),
      name,
      "image/png",
      pictures[name],
    );
  const p = written("Tides", "<p>One</p>" + figure(idOf("jpeg")));
  const [scene] = p.acts[0].chapters[0].scenes;
  // A change that was suggested, but not accepted.
  scene.tracking = {
    author: "Ann",
    date: "2026",
    body: scene.body,
    html: true,
  };
  scene.body += figure(idOf("gif"));
  app.store.save(app.store.latest(), p, "Autosave");
  const images = async (cookie: string) => {
    const response = await app.call("/api/epub", cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get(noticeHeader), null);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    return Object.keys(files).filter((name) => name.startsWith("images/"));
  };
  const viewer = await app.person("reader", "viewer");
  assert.deepEqual(await images(viewer), ["images/picture-jpeg.jpg"]);
  assert.deepEqual(await images(await app.login()), [
    "images/picture-jpeg.jpg",
    "images/picture-gif.gif",
  ]);
  // Asked for again, the file is the one from before.
  assert.deepEqual(await images(viewer), ["images/picture-jpeg.jpg"]);
});
