import { test } from "node:test";
import assert from "node:assert/strict";
import { fromFountain } from "../shared/fountain.ts";
import { blank, newScene } from "../shared/model.ts";
import { inlineText } from "../shared/doc.ts";
import { pageEstimate } from "../shared/scriptLayout.ts";
import { pdf } from "../server/publish.ts";
import { Press } from "../server/export/press.ts";
import { everything, longBook, png, scripts, written } from "./manuscripts.ts";
import { random } from "./random.ts";
import { readPdf } from "./read-pdf.ts";

const press = (base: "serif" | "mono" = "serif", language = "en") =>
  new Press({
    page: "a5",
    base,
    language,
    title: "",
    author: "",
    date: new Date(0),
  });

test("a book has real bold and italic letters, tables, lists and links", async () => {
  const { pages } = readPdf(await pdf(everything(), false, { titles: true }));
  const words = pages.flatMap((page) => page.words);
  const font = (text: string) => words.find((w) => w.text === text)?.font;
  assert.equal(font("very"), "NotoSerif-Italic");
  assert.equal(font("furious"), "NotoSerif-BoldItalic");
  assert.equal(font("loud"), "NotoSerif-Bold");
  assert.equal(font("code <b>"), "CourierPrime-Regular");
  const lines = pages.flatMap((page) => page.lines);
  for (const line of [
    "She was very tired, he said furious [ok] *not a list* a_b.",
    "5.Five",
    "•Two",
    "\u00a0\u00a0if (x < 2) y();",
    "kept added",
  ])
    assert.ok(lines.includes(line), line);
  assert.ok(!lines.join().includes("gone"));
  assert.deepEqual(
    pages.flatMap((page) => page.links).filter((x) => x.startsWith("http")),
    ["https://example.com/a?b=1&c=%5B2%5D"],
  );
});

test("contents and bookmarks lead to the right pages", async () => {
  const p = longBook(9000, 6);
  p.acts[0].title = "Night";
  const { pages, bookmarks, root } = readPdf(
    await pdf(p, false, { page: "a5" }),
  );
  const contents = pages.findIndex((page) => page.lines[0] === "Contents");
  assert.ok(contents > 0);
  const [act] = bookmarks;
  assert.equal(act.title, "Night");
  assert.deepEqual(
    act.marks.map((m) => m.title),
    ["Watch 1", "Chapter 2", "Chapter 3", "Watch 4", "Chapter 5", "Chapter 6"],
  );
  // Page 1 is the first page after the contents.
  const first = act.page - 1;
  for (const { title, page } of act.marks) {
    assert.equal(pages[page - 1].lines[0], title);
    assert.ok(pages[contents].lines.includes(title + (page - first)), title);
    assert.equal(pages[page - 1].lines.at(-1), String(page - first));
  }
  assert.ok(root.includes("/PageLabels"));
  assert.ok(
    !readPdf(await pdf(p, false, { contents: false })).pages.some(
      (page) => page.lines[0] === "Contents",
    ),
  );
});

test("pages carry headers, and never one line of a paragraph alone", async () => {
  const { pages } = readPdf(
    await pdf(longBook(9000, 2), false, { page: "trade" }),
  );
  const body = pages.slice(2, -1);
  assert.ok(body.length > 20);
  let headers = 0;
  for (const { lines, width, height } of body) {
    assert.deepEqual([width, height], [432, 648]);
    const text = lines.slice(0, -1);
    if (["A long tide", "Watch 1", "Chapter 2"].includes(text[0]))
      if (text.shift() === "A long tide") headers++;
    if (text[0].endsWith("she said."))
      assert.ok(text[0].startsWith("“"), "A line alone at the top: " + text[0]);
    assert.ok(
      !text.at(-1)!.startsWith("“"),
      "Alone at the end: " + text.at(-1),
    );
  }
  assert.ok(headers > 8);
});

test("each writing system gets letters from a font that has them", async () => {
  const set = press();
  for (const [name, text] of Object.entries(scripts)) {
    const lines = set.set([{ text }], { width: 1e6, size: 10 });
    assert.equal(lines.length, 1);
    assert.equal(set.notice, "", name);
  }
  const p = written(
    "Words",
    Object.values(scripts)
      .map((text) => "<p>" + text + "</p>")
      .join(""),
  );
  const fonts = async (language: string) => {
    p.language = language;
    const { pages } = readPdf(await pdf(p));
    const words = pages.flatMap((page) => page.words);
    return (letter: string) => words.find((w) => w.text.includes(letter))?.font;
  };
  const english = await fonts("en");
  assert.equal(english("Μ"), "NotoSerif-Regular");
  assert.equal(english("Ł"), "NotoSerif-Regular");
  assert.equal(english("ש"), "NotoSansHebrew-Regular");
  assert.equal(english("س"), "NotoNaskhArabic-Regular");
  assert.equal(english("我"), "NotoSansSC-Regular");
  assert.equal(english("私"), "NotoSansJP-Regular");
  assert.equal(english("나"), "NotoSansKR-Regular");
  assert.equal(english("ก"), "NotoSansThai-Regular");
  assert.equal(english("😀"), "NotoEmoji-Regular");
  // Shared characters look different in Japanese and Chinese books.
  assert.equal((await fonts("ja"))("我"), "NotoSansJP-Regular");
});

test("right-to-left text is put in order and starts at the right", async () => {
  const p = written(
    "الميناء",
    "<p>שלום (עולם) 123</p><p>first שלום last</p>",
    "he",
  );
  const { pages } = readPdf(await pdf(p, false, { page: "a5" }));
  const page = pages.at(-1)!;
  // Read from left to right, as the letters stand on the page.
  assert.ok(page.lines.includes("123 (םלוע) םולש"), page.lines.join("\n"));
  assert.ok(page.lines.includes("first םולש last"));
  const start = page.words.find((w) => w.text.includes("םלוע"))!;
  assert.ok(start.x > page.width / 2);
});

test("letters no font has are named, not printed as boxes", async () => {
  const set = press();
  set.set([{ text: "Good ꦀꦁ and Ա and ꦀ again" }], { width: 300, size: 10 });
  assert.match(set.notice, /^3 characters are not in the PDF fonts/);
  assert.ok(set.notice.includes("Ա"));
  const { pages } = readPdf(await pdf(written("x", "<p>a Ա b</p>")));
  assert.ok(pages.at(-1)!.lines.includes("a \ufffd b"));
});

test("lines keep every letter and stay inside their column", () => {
  const set = press();
  const words = [
    "a",
    "lantern",
    "well-known",
    "Donaudampfschifffahrtsgesellschaftskapitän",
    "http://example.com/a/very/long/address?with=parts",
    "我喜欢写小说",
    "ฉันรักการเขียน",
    "“quoted”",
    "—",
    "👩‍🚀",
    "x".repeat(300),
    "soft\u00adhyphen",
  ];
  for (let seed = 1; seed <= 200; seed++) {
    const r = random(seed);
    const inline = Array.from({ length: 1 + r.below(14) }, () => ({
      text: r.pick(words) + (r.chance(0.8) ? " " : ""),
      ...(r.chance(0.2) ? { bold: true as const } : {}),
      ...(r.chance(0.2) ? { sup: true as const } : {}),
    }));
    const width = 60 + r.below(300);
    const lines = set.set(inline, {
      width,
      size: 11,
      align: r.pick(["left", "center", "right", "justify"] as const),
      indent: r.below(20),
    });
    const squeeze = (text: string) => text.replace(/[\s\u00ad-]/g, "");
    assert.equal(
      squeeze(lines.flatMap((l) => l.atoms.map((a) => a.text)).join("")),
      squeeze(inlineText(inline)),
      "seed " + seed,
    );
    for (const line of lines) {
      const gaps = line.atoms.slice(0, -1).filter((a) => a.grows).length;
      assert.ok(line.x + line.width + gaps * line.extra <= width + 0.1);
    }
  }
});

test("strange scenes don't stop a PDF or take long", async () => {
  const start = performance.now();
  const wide =
    "<table><tr>" +
    "<td colspan=40 rowspan=30>x</td>".repeat(30) +
    "</tr></table>";
  const tall =
    "<table><tr><td>" +
    "<p>line</p>".repeat(400) +
    "</td><td>b</td></tr></table>";
  const deep = "<ul><li>a".repeat(60);
  for (const body of [
    "<p>" + "x".repeat(200_000) + "</p>",
    "<p>" + "一".repeat(100_000) + "</p>",
    "<p>" + "\u0301".repeat(20_000) + "</p>",
    "<p>" + "<b>a</b><i>b</i>".repeat(10_000) + "</p>",
    "<h1>" + "word ".repeat(3000) + "</h1>",
    "<pre>" + "x\n".repeat(3000) + "</pre>",
    wide,
    tall,
    deep,
    "<hr>",
    "",
  ]) {
    const p = written("x".repeat(3000), body);
    assert.ok(readPdf(await pdf(p, false, { page: "a5" })).pages.length > 1);
    await pdf(p, true);
  }
  assert.ok(performance.now() - start < 60_000);
});

test("a cover fills the first page and nothing at all still makes a file", async () => {
  const cover = { mime: "image/png", data: png };
  const { pages } = readPdf(await pdf(everything(), false, {}, { cover }));
  assert.equal(pages[0].words.length, 0);
  assert.equal(pages[1].lines[0], "Tides & <Lanterns>");
  assert.ok(readPdf(await pdf(blank())).pages.length >= 2);
  assert.ok(readPdf(await pdf(blank(), true)).pages.length >= 2);
});

test("the same revision gives the same PDF", async () => {
  const extra = { date: new Date("2026-05-04T03:02:01Z") };
  const p = everything();
  assert.deepEqual(
    await pdf(p, false, {}, extra),
    await pdf(p, false, {}, extra),
  );
});

const speech = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => `Number ${i} of the ships came in.`,
  ).join(" ");
const inches = (value: number) => value * 72;

test("a screenplay stands where the industry expects it", async () => {
  const p = fromFountain(`Title: The Lamp
Author: Mara O'Neill
Contact:
    1 Harbour Road

INT. LIGHTHOUSE - NIGHT #12A#

The lamp turns. *Slowly.* Rain “beats” the glass — again.

SAM (V.O.)
(low)
Hello there.
Is it you?

> CUT TO:

EXT. WALL - DAY

BRICK
One.

STEEL ^
Two.
`);
  const { pages, bookmarks } = readPdf(await pdf(p, true, { numbers: true }));
  const [title, page] = pages;
  assert.deepEqual([page.width, page.height], [612, 792]);
  assert.deepEqual(title.lines.slice(0, 3), [
    "THE LAMP",
    "Written by",
    "Mara O'Neill",
  ]);
  assert.equal(title.lines.at(-1), "1 Harbour Road");
  const at = (text: string) => page.words.find((w) => w.text === text)!;
  const stands = (text: string, x: number) =>
    assert.ok(Math.abs(at(text).x - inches(x)) < 0.01, text);
  stands("INT. LIGHTHOUSE - NIGHT", 1.5);
  stands("SAM (V.O.)", 3.7);
  stands("(low)", 3.1);
  // Both lines of the speech, not only the first.
  stands("Hello there.", 2.5);
  stands("Is it you?", 2.5);
  assert.equal(at("Is it you?").y - at("Hello there.").y, 12);
  // "CUT TO:" ends at the right margin, 7.5 inches from the left.
  assert.ok(Math.abs(at("CUT TO:").x + 7 * 7.2 - inches(7.5)) < 0.5);
  assert.equal(at("BRICK").y, at("STEEL").y);
  assert.ok(at("STEEL").x > at("BRICK").x + 150);
  assert.equal(page.words.filter((w) => w.text === "12A").length, 2);
  assert.equal(page.words.filter((w) => w.text === "2").length, 2);
  // Curly quotes and dashes are in the same font as the words around them.
  assert.deepEqual([...new Set(page.words.map((w) => w.font))].sort(), [
    "CourierPrime-Italic",
    "CourierPrime-Regular",
  ]);
  assert.ok(page.words.every((w) => w.size === 12));
  assert.deepEqual(
    bookmarks.map((m) => m.title),
    ["INT. LIGHTHOUSE - NIGHT", "EXT. WALL - DAY"],
  );
  assert.ok(!page.lines.includes("1."));
});

test("a speech that goes over a page says so", async () => {
  const p = blank();
  p.acts[0].chapters[0].scenes = Array.from({ length: 40 }, (_, i) => ({
    ...newScene(),
    body: `INT. ROOM ${i} - DAY\n\n${speech(1 + (i % 9))}\n\nSAM\n(${"softly ".repeat(1 + (i % 3)).trim()})\n${speech(2 + (i % 17))}\n\nMARA (CONT'D)\n${speech(1 + (i % 11))}`,
  }));
  for (const page of ["letter", "a4"] as const) {
    const { pages } = readPdf(await pdf(p, true, { page }));
    let split = 0;
    for (const [i, { lines, words, height }] of pages.entries()) {
      if (i < 2) continue;
      assert.equal(lines[0], i + ".");
      const last = pages[i - 1].lines.at(-1)!,
        first = lines[1];
      // Mara's name says so in the script, Sam's only if a speech was split.
      if (first === "SAM (CONT'D)") assert.equal(last, "(MORE)");
      if (last === "(MORE)") {
        split++;
        assert.match(first, /^(?:SAM|MARA) \(CONT'D\)$/);
      }
      // No heading, name or direction is left behind at the end of a page.
      assert.doesNotMatch(last, /^(?:INT\. ROOM|SAM|MARA|\()(?!MORE)/);
      assert.ok(words.every((w) => w.y < height - 72));
    }
    assert.ok(split > 3, page);
    const text = pages.flatMap((x) => x.lines).join(" ");
    const count = [...Array(40).keys()].reduce(
      (sum, i) => sum + 3 + (i % 9) + (i % 17) + 1 + (i % 11),
      0,
    );
    assert.equal(text.match(/Number\s+\d+/g)!.length, count);
  }
});

test("a Greek screenplay is set in one font", async () => {
  const p = blank();
  p.title = "Ο φάρος";
  p.acts[0].chapters[0].scenes[0].body =
    "INT. ΦΑΡΟΣ - ΝΥΧΤΑ\n\nΗ λάμπα γυρίζει “αργά”, 2 φορές.\n\nΆννα\n\nΆΝΝΑ\nΠοιος είναι;";
  const { pages } = readPdf(await pdf(p, true));
  assert.deepEqual(
    [...new Set(pages.flatMap((page) => page.words.map((w) => w.font)))],
    ["NotoSerif-Regular"],
  );
  // Greek capitals have no accents.
  assert.ok(pages[1].lines.includes("ΑΝΝΑ"));
});

test("the page estimate is close to the pages of the PDF", async () => {
  const text = Array.from(
    { length: 60 },
    (_, i) =>
      `INT. ROOM ${i} - DAY\n\n${speech(1 + (i % 9))}\n\nSAM\n(softly)\n${speech(1 + (i % 7))}\n\nMARA\n${speech(1 + (i % 5))}\n\nThey wait.`,
  ).join("\n\n");
  // Imported files keep headings as scene titles, typed ones in the text.
  const typed = blank();
  typed.acts[0].chapters[0].scenes[0].body = text;
  for (const p of [fromFountain(text), typed]) {
    const scenes = p.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
    const pages = readPdf(await pdf(p, true)).pages.length - 1;
    const guess = pageEstimate(scenes);
    assert.ok(
      Math.abs(guess - pages) <= pages * 0.08,
      `${guess}, not ${pages}`,
    );
  }
});
