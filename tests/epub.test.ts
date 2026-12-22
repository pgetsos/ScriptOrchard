import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { path as epubcheck } from "epubcheck-static";
import { strFromU8, unzipSync } from "fflate";
import { blank, type Project } from "../shared/model.ts";
import { epub } from "../server/publish.ts";
import { everything, png, written } from "./manuscripts.ts";

const java = (() => {
  try {
    execFileSync("java", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const dir = mkdtempSync(join(tmpdir(), "so-epub-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const open = (file: Uint8Array) => {
  const parts = unzipSync(file);
  return (name: string) => {
    assert.ok(parts[name], "Missing " + name);
    return strFromU8(parts[name]);
  };
};
const cover = { mime: "image/png", data: png };

const strange =
  '<ul><li></li></ul><table><tr></tr></table><p><b><i>a</b>b</i></p><ol start="0"><li>z</ol>' +
  '<p><a href="http://a.example/%zz|^{}\\">odd</a><a href="mailto:x@y.example">m</a><a href="http://[::1">n</a></p>' +
  "<table><tr><td rowspan=9 colspan=9>x</td></tr></table><h6>deep</h6><p>a&#1;b</p>";
const books = {
  everything: () => epub(everything(), { titles: true }, { cover }),
  "nothing at all": () => {
    const p = blank();
    p.title = " ";
    return epub(p);
  },
  "Greek, without an author or contents": () =>
    epub(
      written("Το φως", "<p>Ένα φως στη νύχτα, και μετά <em>σιωπή</em>.</p>"),
      { contents: false },
    ),
  "Arabic, with strange markup": () =>
    epub(
      written(
        "الميناء",
        "<p>السلام عليكم</p><p>and English</p>" + strange,
        "ar",
      ),
    ),
  Japanese: () => epub(written("港", "<p>私は小説を書く。</p>", "ja")),
};

test(
  "EPUBCheck accepts every kind of book",
  {
    skip: !java && "EPUBCheck did not run: install Java to check EPUB files.",
    concurrency: true,
  },
  async (t) => {
    await Promise.all(
      Object.entries(books).map(([name, make], i) =>
        t.test(name, async () => {
          const file = join(dir, i + ".epub");
          writeFileSync(file, make());
          const report = await new Promise<string>((resolve) =>
            execFile(
              "java",
              [
                // Start quickly: each run checks one small file.
                "-XX:TieredStopAtLevel=1",
                "-XX:+UseSerialGC",
                "-jar",
                epubcheck,
                "--failonwarnings",
                file,
              ],
              (error, stdout, stderr) =>
                resolve(error ? stdout + stderr + error.message : ""),
            ),
          );
          assert.equal(report, "");
        }),
      ),
    );
  },
);

test("every part of an EPUB is well-formed", () => {
  for (const make of Object.values(books))
    for (const [name, data] of Object.entries(unzipSync(make())))
      if (/\.(?:xhtml|opf|xml)$/.test(name))
        new DOMParser({
          onError: (_level, message) => {
            throw Error(name + ": " + message);
          },
        }).parseFromString(strFromU8(data), "text/xml");
});

test("formatting survives in an EPUB and Markdown signs don't appear", () => {
  const text = open(epub(everything(), { titles: true }))("c1.xhtml");
  for (const part of [
    "She was <em>very</em> tired",
    "<strong><em>furious</em></strong> [ok] *not a list* a_b.",
    "<h2>Dawn</h2>",
    "<h3>A letter</h3>",
    "<u>under</u>",
    "<s>struck</s>",
    "H<sub>2</sub>O",
    "First line<br/>second line",
    '<ol start="4">',
    "<blockquote>",
    '<th colspan="2">',
    'href="https://example.com/a?b=1&amp;c=%5B2%5D"',
    "kept added",
    "Some <em>soft</em> and <strong>loud</strong>",
  ])
    assert.ok(text.includes(part), part);
  assert.ok(!text.includes("gone"));
  assert.ok(!/\\\[|_very_/.test(text));
});

test("the book describes itself and lists acts and chapters", () => {
  const read = open(epub(everything(), {}, { cover }));
  const opf = read("package.opf");
  assert.match(opf, /<dc:language>en-GB</);
  assert.match(opf, /<dc:title>Tides &amp; &lt;Lanterns&gt;</);
  assert.match(opf, /<dc:creator>Mara O’Neill</);
  assert.match(opf, /urn:isbn:9783161484100/);
  assert.match(opf, /properties="cover-image"/);
  assert.match(read("copyright.xhtml"), /All rights reserved/);
  assert.match(read("dedication.xhtml"), /who waited/);
  assert.match(
    read("nav.xhtml").replace(/\s*\n\s*/g, ""),
    /<li><a href="a1.xhtml">Arrival<\/a><ol><li><a href="c1.xhtml">The gate<\/a><\/li><li><a href="c2.xhtml">Chapter 2<\/a><\/li><\/ol><\/li><li><a href="a2.xhtml">Act 2<\/a><ol><li><a href="c3.xhtml">Bad name &amp; more/,
  );
});

test("an EPUB keeps its identifier, and the same revision gives the same file", () => {
  const p = everything(),
    id = (q: Project) =>
      /urn:uuid:[^<]+/.exec(open(epub(q))("package.opf"))![0];
  const before = id(p);
  assert.match(before, /^urn:uuid:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  p.title = "Another name";
  assert.equal(id(p), before);
  assert.notEqual(id(everything()), before);
  const date = new Date("2026-05-04T03:02:01Z");
  assert.deepEqual(epub(p, {}, { date }), epub(p, {}, { date }));
  assert.match(
    open(epub(p, {}, { date }))("package.opf"),
    /2026-05-04T03:02:01Z/,
  );
});

test("a book in another language uses its words and direction", () => {
  const greek = open(books["Greek, without an author or contents"]());
  assert.match(greek("package.opf"), /<dc:language>el</);
  assert.match(greek("nav.xhtml"), /Περιεχόμενα[^]*Κεφάλαιο 1/);
  const arabic = open(books["Arabic, with strange markup"]());
  assert.match(arabic("package.opf"), /page-progression-direction="rtl"/);
  assert.match(arabic("c1.xhtml"), /<html[^>]* dir="rtl">/);
  assert.match(arabic("c1.xhtml"), /<p dir="ltr">and English/);
  assert.match(
    open(books["nothing at all"]())("package.opf"),
    /<dc:title>Untitled<(?![^]*dc:creator)/,
  );
});

test("a computer with a wrong clock can still make an EPUB", () => {
  for (const date of [new Date(0), new Date("2199-01-01"), new Date("x")])
    assert.ok(epub(everything(), {}, { date }).length > 1000);
});
