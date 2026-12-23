import test from "node:test";
import assert from "node:assert/strict";
import { read } from "../server/imports/read.ts";
import { ImportError } from "../server/imports/problem.ts";
import { png } from "./manuscripts.ts";

const open = (text: string, how = {}) =>
  read(Buffer.from(text, "latin1"), { type: "rtf", ...how });
/** The text of a file with one scene. Ids become numbers. */
async function body(text: string) {
  const { project } = await open(text);
  let n = 0;
  return project.acts[0].chapters[0].scenes[0].body
    .replace(/data-footnote="[^"]+"/g, () => `note="${++n}"`)
    .replace(/media\/[\da-f]{32}/g, "media/ID");
}

test("text keeps its formatting, alignment and links", async () => {
  assert.equal(
    await body(
      String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\froman Times;}}
{\colortbl;\red255\green255\blue0;\red255\green255\blue255;}
\pard\plain It {\i rained} \b hard\b0 , {\ul all {\strike night}}.\line x{\super 2}y{\sub 3}\par
\pard\qc Middle\par\pard\qr Right\par\pard\qj\highlight1 Lit\highlight2  plain\highlight0\par
{\field{\*\fldinst{HYPERLINK "https://example.com/a"}}{\fldrslt{\ul here}}} and {\field{\*\fldinst HYPERLINK "javascript:alert(1)"}{\fldrslt there}}\par
\tab Indented \{braces\} \\ \emdash  \lquote q\rquote\~z}`,
    ),
    "<p>It <em>rained</em> <strong>hard</strong>, <u>all <s>night</s></u>.<br>x<sup>2</sup>y<sub>3</sub></p>" +
      '<p style="text-align: center">Middle</p><p style="text-align: right">Right</p><p><mark>Lit</mark> plain</p>' +
      '<p><a href="https://example.com/a"><u>here</u></a> and there</p>' +
      "<p>Indented {braces} \\ — ‘q’\u00a0z</p>",
  );
});

test("a file of TextEdit ends its paragraphs with bare line breaks", async () => {
  assert.equal(
    await body(
      "{\\rtf1\\ansi\\ansicpg1252\\cocoartf2709\n\\cocoatextscaling0{\\fonttbl\\f0\\fswiss\\fcharset0 Helvetica;}\n{\\*\\expandedcolortbl;;}\n" +
        "{\\*\\listtable{\\list\\listtemplateid1\\listhybrid{\\listlevel\\levelnfc23{\\*\\levelmarker \\{disc\\}}{\\leveltext\\leveltemplateid1\\'01\\uc0\\u8226 ;}}{\\listlevel\\levelnfc0{\\leveltext\\'01;}}{\\listname ;}\\listid1}}\n" +
        "{\\*\\listoverridetable{\\listoverride\\listid1\\listoverridecount0\\ls1}}\n" +
        "\\pard\\pardirnatural\\f0\\fs24 \\cf0 Don\\'92t \\uc0\\u8220 go\\u8221 .\\\n\\\n" +
        "\\pard\\ls1\\ilvl0\\cf0 {\\listtext\t\\uc0\\u8226 \t}One\\\n\\ls1\\ilvl1{\\listtext\t1.\t}Deep\\\n\\ls1\\ilvl0{\\listtext\t\\uc0\\u8226 \t}Two\\\n" +
        "\\pard\\qc\\cf0 End}",
    ),
    "<p>Don’t “go”.</p><ul><li><p>One</p><ol><li><p>Deep</p></li></ol></li><li><p>Two</p></li></ul>" +
      '<p style="text-align: center">End</p>',
  );
});

test("letters are read in the alphabet of their font", async () => {
  assert.equal(
    await body(
      String.raw`{\rtf1\ansi\ansicpg1253{\fonttbl{\f0\fcharset161 A;}{\f1\fcharset204 B;}{\f2\fcharset0 C;}{\f3\fcharset128 D;}}` +
        String.raw`\f0 \'c2\'f1\'ef\'f7\'de \f1 \'cd\'ee\'f7\'fc \f2 caf\'e9 \f3 \'93\'fa\'96\{ \u-10179?\u-8704? \uc2\u945\'3f\'3f!\uc1\u946{x}}` +
        "",
    ),
    "<p>Βροχή Ночь café 日本 😀 α!βx</p>",
  );
  const bytes = await body(
    "{\\rtf1\\ansi\\ansicpg1253 " +
      Buffer.from([0xc2, 0xf1, 0xef, 0xf7, 0xde]).toString("latin1") +
      "}",
  );
  assert.equal(bytes, "<p>Βροχή</p>");
});

test("footnotes, comments, hidden text and changes", async () => {
  const text = String.raw`{\rtf1\ansi One{\super\chftn{\footnote\pard\plain{\super\chftn} A {\i note}\par More}} two{\footnote\ftnalt End}.\par
{\*\atrfstart 7}Look{\*\atrfend 7}{\*\atnid N}{\*\atnauthor Nell}\chatn{\*\annotation{\*\atnref 7}{\*\atndate 123}\pard Check\par this} here{\v secret} now.{\deleted  gone}{\revised  kept}{\xe{\v index}}\par
{\header Page {\field{\*\fldinst PAGE}{\fldrslt 1}}}{\*\unknown lost}{\object\objemb{\*\objdata 00}{\result shown}}{\*\moMath x}}`;
  assert.equal(
    await body(text),
    '<p>One<span note="1">A <em>note<br></em>More</span> two<span note="2">End</span>.</p>' +
      "<p>Look here now. kept</p><p>shown</p>",
  );
  const { project, left, moved } = await open(text);
  const { comments } = project.acts[0].chapters[0].scenes[0];
  assert.partialDeepStrictEqual(comments, [
    { quote: "Look", body: "Check\nthis", author: "Nell" },
    { body: "secret", author: "Hidden text" },
  ]);
  assert.deepEqual(moved, [{ key: "comment", n: 2 }]);
  assert.deepEqual(left, [
    { key: "deletion", n: 1 },
    { key: "margin", n: 1 },
    { key: "object", n: 1 },
    { key: "equation", n: 1 },
  ]);
});

test("pictures and tables", async () => {
  const hex = png.toString("hex").replace(/(.{40})/g, "$1\n");
  const text =
    String.raw`{\rtf1\ansi\paperw12240\margl1440\margr1440 Before {\*\shppict{\pict{\*\picprop{\sp{\sn a}{\sv b}}}\picwgoal4680\picscalex100\pngblip ` +
    hex +
    String.raw`}}{\nonshppict{\pict\wmetafile8 00}} after\par{\pict\emfblip 0102}` +
    String.raw`\trowd\cellx1\cellx2\pard\intbl A\par B\cell C\cell\row\trowd\pard\intbl D\cell\cell\row\pard End{\pict\pngblip\bin` +
    png.length +
    " " +
    png.toString("latin1") +
    "}}";
  assert.equal(
    await body(text),
    '<p>Before </p><figure data-width="50"><img src="/api/media/ID" alt="" width="1" height="1"></figure><p>after</p>'.replace(
      ' alt=""',
      "",
    ) +
      '<table><tbody><tr><td colspan="1" rowspan="1"><p>A</p><p>B</p></td><td colspan="1" rowspan="1"><p>C</p></td></tr><tr><td colspan="1" rowspan="1"><p>D</p></td><td colspan="1" rowspan="1"><p></p></td></tr></tbody></table>' +
      '<p>End</p><figure data-width="10"><img src="/api/media/ID" width="1" height="1"></figure>',
  );
  const { left, media } = await open(text);
  assert.equal(media.length, 1);
  assert.deepEqual(left, [{ key: "picture", n: 1 }]);
});

test("headings of a rich text file become chapters", async () => {
  const found = await open(
    String.raw`{\rtf1\ansi{\stylesheet{\s0 Normal;}{\s1\outlinelevel0 heading 1;}{\s2 heading 2;}{\s3 Title;}{\*\cs9 Plain;}}` +
      String.raw`\pard\s3 The Mill\par\pard\s1 Part One\par\pard\s2 Dawn\par\pard\s0 A.\par * * *\par B.\par\pard\s2 Dusk\par\pard C.\par}`,
  );
  assert.equal(found.kind, "rtf");
  assert.equal(found.project.title, "The Mill");
  assert.equal(found.headings, "acts");
  assert.deepEqual(
    found.project.acts.map((a) => [
      a.title,
      ...a.chapters.map((c) => [c.title, ...c.scenes.map((s) => s.body)]),
    ]),
    [["Part One", ["Dawn", "<p>A.</p>", "<p>B.</p>"], ["Dusk", "<p>C.</p>"]]],
  );
});

test("a file that stops too early keeps its text", async () => {
  assert.equal(
    await body("{\\rtf1 One{\\b two{\\footnote three"),
    '<p>One<strong>two</strong><span note="1">three</span></p>',
  );
  assert.equal(await body("{\\rtf1 One}} two"), "<p>One</p>");
  assert.equal(await body("{\\rtf1 One\\"), "<p>One</p>");
  assert.equal(await body("{\\rtf1 One\\'"), "<p>One</p>");
  await assert.rejects(open("rtf"), ImportError);
});

test("hostile rich text is refused or read in time", async () => {
  await assert.rejects(open("{\\rtf1" + "{".repeat(5000)), /nested too deeply/);
  const n = 300_000;
  const cases: Record<string, string> = {
    groups: "{}".repeat(n),
    switches: "\\b\\b0".repeat(n) + " x",
    signs: "\\'e9\\u233?".repeat(n),
    paragraphs: "a\\par ".repeat(n / 3),
    notes: "{\\footnote a}".repeat(n / 10),
    comments: "{\\*\\atrfstart 1}a{\\*\\annotation b}".repeat(n / 30),
    ranges:
      Array.from({ length: 5000 }, (_, i) => `{\\*\\atrfstart ${i}}`).join("") +
      "ab ".repeat(n),
    cells: "\\pard\\intbl a\\cell".repeat(n / 10) + "\\row",
    lists:
      "{\\*\\listtable" +
      "{\\list{\\listlevel\\levelnfc0}\\listid1}".repeat(n / 10) +
      "}x",
    notes2: "\\{\\\\Scrv_fn=".repeat(n / 10) + "x",
    colours: "{\\colortbl" + ";".repeat(n) + "}x",
    skipped: "{\\*\\x " + "\\bin9".repeat(n) + "}x",
    binary: "{\\pict\\bin99999999999 " + "00".repeat(n) + "}",
    bold: "{\\stylesheet" + "{\\s1 a;}".repeat(n / 10) + "}x",
  };
  for (const [name, text] of Object.entries(cases)) {
    const from = performance.now();
    await open("{\\rtf1 " + text + "}").catch((e) =>
      assert.ok(e instanceof ImportError, name + ": " + e.stack),
    );
    const time = performance.now() - from;
    assert.ok(time < 10_000, `${name} took ${Math.round(time)} ms`);
  }
});
