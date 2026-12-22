import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import { newAct, newScene, type Project } from "../shared/model.ts";
import { blocksText } from "../shared/doc.ts";
import { sceneBlocks } from "../shared/scenes.ts";
import { fromWord } from "../server/read-word.ts";
import { word } from "../server/word.ts";
import { everything, scripts, written } from "./manuscripts.ts";
import { random } from "./random.ts";

/** The parts of a Word file, each checked to be well-formed. */
async function open(...args: Parameters<typeof word>) {
  const files = unzipSync(await word(...args));
  const parts: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) {
    if (!/\.(?:xml|rels)$/.test(name)) continue;
    parts[name] = strFromU8(data);
    const fail = (_level: string, message: string) => {
      throw Error(name + ": " + message);
    };
    new DOMParser({ onError: fail }).parseFromString(parts[name], "text/xml");
  }
  return parts;
}
type Paragraph = { style: string; text: string; xml: string };
const paragraphs = (xml: string): Paragraph[] =>
  [...xml.matchAll(/<w:p>([^]*?)<\/w:p>|<w:p\/>/g)].map((m) => ({
    style: /<w:pStyle w:val="([^"]*)"/.exec(m[0])?.[1] ?? "",
    text: [...m[0].matchAll(/<w:t[ >][^<]*<\/w:t>|<w:t[^<]*>([^<]*)/g)]
      .map((t) => t[0].replace(/<[^>]*>/g, ""))
      .join("")
      .replaceAll("&apos;", "'"),
    xml: m[0],
  }));
const outline = (p: Project) =>
  p.acts.map((act) => [
    act.title,
    act.chapters.map((c) => [
      c.title,
      c.scenes.map((s) => [s.title, blocksText(sceneBlocks(s))]),
    ]),
  ]);

test("Word files keep formatting, lists, tables and links", async () => {
  const parts = await open(everything(), { titles: true });
  const body = parts["word/document.xml"];
  const list = paragraphs(body);
  const run = (text: string) => {
    const at = body.indexOf(">" + text + "<");
    assert.ok(at > 0, text);
    return body.slice(body.lastIndexOf("<w:r>", at), at);
  };
  assert.match(run("very"), /<w:i\/>/);
  assert.match(run("furious"), /<w:b\/>[^]*<w:i\/>/);
  assert.match(run("under"), /<w:u w:val="single"\/>/);
  assert.match(run("struck"), /<w:strike\/>/);
  assert.match(run("marked"), /<w:highlight w:val="yellow"\/>/);
  assert.match(run("code &lt;b&gt;"), /Courier New/);
  const find = (text: string) => list.find((p) => p.text === text)!;
  assert.match(find("Four").xml, /<w:ilvl w:val="1"\/>/);
  assert.match(find("One").xml, /<w:ilvl w:val="0"\/>/);
  // The numbered list starts where the writer's does.
  assert.match(parts["word/numbering.xml"], /<w:start w:val="4"\/>/);
  assert.match(body, /<w:gridSpan w:val="2"\/>/);
  assert.match(body, /<w:vMerge w:val="restart"\/>/);
  assert.ok(body.includes("<w:tblHeader/>"));
  assert.match(
    parts["word/_rels/document.xml.rels"],
    /Target="https:\/\/example\.com\/a\?b=1&amp;c=%5B2%5D"/,
  );
  // Deleted text, comments and hidden marks stay at home.
  const all = Object.values(parts).join();
  assert.ok(!all.includes("gone"));
  assert.ok(!all.includes("w:commentReference"));
  // Nothing is spaced with empty paragraphs.
  assert.deepEqual(
    paragraphs(
      body
        // The contents need a paragraph after them to end their section, and
        // Word wants one in the part of a cell that goes over a row.
        .replace(/<\/w:sdt><w:p><w:pPr><w:sectPr>/, "")
        .replace(/<w:vMerge w:val="continue"\/>[^]*?<\/w:tc>/g, ""),
    ).filter((p) => !p.text && !p.xml.includes("w:fldChar")),
    [],
  );
});

test("a book has a title page, contents and page numbers", async () => {
  const parts = await open(everything());
  const list = paragraphs(parts["word/document.xml"]);
  const styled = (style: string) =>
    list.filter((p) => p.style === style).map((p) => p.text);
  assert.deepEqual(styled("Title"), ["Tides &amp; &lt;Lanterns&gt;"]);
  assert.deepEqual(styled("Subtitle"), ["Mara O’Neill"]);
  assert.deepEqual(styled("Heading1"), ["Arrival", "Act 2"]);
  assert.deepEqual(styled("Heading2"), [
    "The gate",
    "Chapter 2",
    "Bad name &amp; more",
  ]);
  assert.deepEqual(styled("TOC1"), styled("Heading1"));
  assert.deepEqual(styled("TOC2"), styled("Heading2"));
  assert.ok(styled("FrontMatter").includes("All rights reserved."));
  assert.ok(styled("SceneBreak").every((text) => text === "⁂"));
  assert.match(parts["word/footer1.xml"], /PAGE/);
  assert.ok(
    !paragraphs(
      (await open(everything(), { contents: false }))["word/document.xml"],
    ).some((p) => p.style.startsWith("TOC")),
  );
});

test("a standard manuscript looks the way agents ask for", async () => {
  const p = written("The tide", "<p>First words here.</p><p>More.</p>");
  p.author = "Mara O'Neill";
  p.publishing = { contact: "Mara O'Neill\nmara@example.com" };
  p.acts[0].chapters[0].scenes.push({ ...newScene(), body: "Later." });
  const parts = await open(p, { style: "manuscript", page: "letter" });
  const body = parts["word/document.xml"],
    list = paragraphs(body);
  assert.deepEqual(
    list.map((x) => [x.style, x.text]),
    [
      ["FrontMatter", "Mara O'Neillabout 10 words"],
      ["FrontMatter", "mara@example.com"],
      ["Title", "The tide"],
      ["Subtitle", "by Mara O'Neill"],
      // One chapter without a name needs no heading.
      ["BodyText", "First words here."],
      ["BodyText", "More."],
      ["SceneBreak", "#"],
      ["BodyText", "Later."],
    ],
  );
  const styles = parts["word/styles.xml"];
  assert.match(
    styles,
    /<w:docDefaults>[^]*?Times New Roman[^]*?<w:sz w:val="24"\/>/,
  );
  assert.match(styles, /<w:docDefaults>[^]*?w:line="480"/);
  assert.match(styles, /"BodyText"[^]*?<w:ind w:firstLine="720"/);
  assert.match(body, /<w:pgSz w:w="12240" w:h="15840"/);
  assert.match(
    body,
    /<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/,
  );
  assert.ok(body.includes("<w:titlePg/>"));
  const [header] = paragraphs(parts["word/header1.xml"]);
  assert.equal(header.text, "O'Neill / THE TIDE / ");
  assert.match(header.xml, /PAGE/);
  // Named chapters start on new pages.
  p.acts[0].chapters[0].title = "One";
  const named = await open(p, { style: "manuscript" });
  assert.ok(
    paragraphs(named["word/document.xml"]).some((x) => x.style === "Heading1"),
  );
  assert.match(
    named["word/styles.xml"],
    /w:styleId="Heading1"[^]*?<w:pageBreakBefore\/>/,
  );
});

test("comments go along only when asked for", async () => {
  const p = written(
    "Notes",
    "<p>The gate was <b>open</b> and the gate was old.</p><p>Last line.</p>",
  );
  const note = (quote: string, from: number, resolved = false) => ({
    id: quote + from,
    quote,
    body: "About " + quote + "\nSecond \u0007line",
    author: "Ann <Reader>",
    from,
    resolved,
  });
  p.acts[0].chapters[0].scenes[0].comments = [
    note("gate was", 26),
    note("was open and", 10),
    note("Last", 52, true),
    note("no longer there", 3),
  ];
  assert.ok(
    !Object.values(await open(p))
      .join()
      .includes("About"),
  );

  const parts = await open(p, { comments: true });
  const body = parts["word/document.xml"],
    comments = parts["word/comments.xml"];
  const about = (id: number) =>
    paragraphs(
      "<w:p>" +
        body
          .split(`<w:commentRangeStart w:id="${id}"/>`)[1]
          .split(`<w:commentRangeEnd w:id="${id}"/>`)[0] +
        "</w:p>",
    )[0].text;
  // The second "gate was" is nearer to where the comment was made.
  assert.equal(about(0), "gate was");
  assert.ok(body.indexOf('commentRangeStart w:id="0"') > body.indexOf("open"));
  assert.equal(about(1), "was open and");
  assert.equal(body.match(/<w:commentReference /g)!.length, 3);
  assert.match(comments, /w:author="Ann &lt;Reader&gt;"/);
  assert.match(comments, /“no longer there”/);
  assert.match(comments, /Second line/);
  // What is settled stays at home.
  assert.ok(!comments.includes("About Last"));
});

test("our own Word files come back with the same structure", async () => {
  const p = everything();
  const scenes = p.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
  // A rule inside a scene is a scene break in Word, so it splits the scene.
  for (const scene of scenes) scene.body = scene.body.replaceAll("<hr>", "");
  for (const style of ["book", "manuscript"] as const) {
    const back = await fromWord(await word(p, { style, titles: true }));
    assert.equal(back.title, p.title);
    assert.equal(back.author, p.author);
    assert.deepEqual(
      back.acts.map((act) => act.chapters.length),
      p.acts.map((act) => act.chapters.length),
    );
    assert.equal(back.acts[0].title, p.acts[0].title);
  }
  const q = written(
    "Plain",
    "<p>One <em>two</em></p><ul><li><p>three</p></li></ul>",
  );
  q.author = "Ann";
  q.acts[0].chapters[0].title = "Start";
  q.acts[0].chapters[0].scenes.push({
    ...newScene(),
    body: "<p>Four</p>",
    html: true,
  });
  q.acts.push({ ...newAct(), title: "Second" });
  q.acts[0].title = "First";
  q.acts[1].chapters[0].title = "End";
  for (const style of ["book", "manuscript"] as const)
    assert.deepEqual(
      outline(await fromWord(await word(q, { style }))),
      outline(q),
      style,
    );
});

test("Word knows which words read from right to left", async () => {
  const p = written(
    "המגדלור",
    `<p>${scripts.hebrew}</p><p style="text-align: right">שלום</p>`,
    "he",
  );
  const parts = await open(p);
  const list = paragraphs(parts["word/document.xml"]).filter((x) =>
    /BodyText|FirstParagraph/.test(x.style),
  );
  assert.ok(list.every((x) => x.xml.includes("<w:bidi/>")));
  // Word counts from where reading starts, so the right side is "left" here.
  assert.match(list.at(-1)!.xml, /<w:jc w:val="left"\/>/);
  for (const run of list[0].xml.match(/<w:r>[^]*?<\/w:r>/g)!)
    assert.equal(/[א-ת]/.test(run), run.includes("<w:rtl/>"), run);
});

test("messy scenes give valid Word files", async () => {
  const bits = [
    "<p>a</p>",
    "<ul><li>",
    "<ol start=9><li>",
    "</li></ul>",
    "<table><tr><td>",
    "<td colspan=3 rowspan=2>",
    "</table>",
    "<blockquote>",
    "</blockquote>",
    "<h2>h</h2>",
    "<pre>x\ny</pre>",
    "<hr>",
    "\u0001\ud800&#x1;",
    "<a href='http://x.y/?a=[&b'>l</a>",
    "<br>",
    "<b><i>s</b>",
    "שלום",
    "&amp;<",
    "<th>",
    "<tr>",
    "<p align=right></p>",
  ];
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed);
    const p = written(
      "t",
      Array.from({ length: r.below(40) }, () => r.pick(bits)).join(""),
    );
    p.acts[0].chapters[0].scenes[0].comments = [
      {
        id: "a",
        quote: "a",
        body: "b",
        author: "",
        from: r.below(30),
        resolved: false,
      },
      { id: "b", quote: "sl", body: "", author: "c", from: 0, resolved: false },
    ];
    const parts = await open(p, {
      comments: true,
      style: r.pick(["book", "manuscript"] as const),
    });
    // Each cell ends with a paragraph, and tables never touch.
    const body = parts["word/document.xml"];
    const bad =
      /<\/w:tbl>(?:<\/w:tc>|<w:tbl>|<w:sectPr)|<\/w:tcPr><\/w:tc>/.exec(body);
    assert.equal(bad && body.slice(bad.index - 200, bad.index + 40), null);
  }
});
