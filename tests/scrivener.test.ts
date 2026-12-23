import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import type { Project } from "../shared/model.ts";
import { read, type How } from "../server/imports/read.ts";
import { ImportError } from "../server/imports/problem.ts";
import { png } from "./manuscripts.ts";

// There is no real Scrivener project here. These are built from what is known
// about the format.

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
const open = (
  files: Record<string, string | Uint8Array>,
  how: Partial<How> = {},
) => read(pack(files), { type: "zip", ...how });
const rtf = (text: string) =>
  String.raw`{\rtf1\ansi\ansicpg1252\cocoartf2709{\fonttbl\f0\froman\fcharset0 Palatino;}` +
  "\n\\f0 " +
  text +
  "}";
/** An item of the binder of version 3. */
const item = (
  key: string,
  type: string,
  title: string,
  children = "",
  meta = "<IncludeInCompile>Yes</IncludeInCompile>",
  more = "",
) =>
  `<BinderItem UUID="${key}" Type="${type}" Created="2024-01-01"><Title>${title}</Title><MetaData>${meta}</MetaData>${more}` +
  (children ? `<Children>${children}</Children>` : "") +
  "</BinderItem>";
const binder = (items: string, more = "") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<ScrivenerProject Version="2.0" Creator="SCRMAC-3.3" Author="Nell Tide"><Binder>${items}</Binder>${more}</ScrivenerProject>`;
const base = "The Mill.scriv/";
const doc = (key: string, name = "content.rtf") =>
  `${base}Files/Data/${key}/${name}`;
const shape = (p: Project) =>
  p.acts.map((a) => [
    a.title,
    ...a.chapters.map((c) => [
      c.title,
      ...c.scenes.map(
        (s) =>
          s.title +
          "|" +
          s.body
            .replace(/data-footnote="[^"]+"/g, "note")
            .replace(/media\/[\da-f]{32}/g, "media/ID"),
      ),
    ]),
  ]);

const settings =
  '<LabelSettings><Title>Label</Title><Labels><Label ID="-1">No Label</Label><Label ID="3" Color="1 0 0">Idea</Label></Labels></LabelSettings>' +
  '<StatusSettings><StatusItems><Status ID="-1">No Status</Status><Status ID="1">To Do</Status><Status ID="2">First Draft</Status><Status ID="5">Ask Sam</Status></StatusItems></StatusSettings>' +
  '<Keywords><Keyword ID="0"><Title>river</Title><Children><Keyword ID="1"><Title>night</Title></Keyword></Children></Keyword></Keywords>' +
  '<CustomMetaDataSettings><MetaDataField ID="pov" Type="Text"><Title>Point of view</Title></MetaDataField></CustomMetaDataSettings>';

test("the binder becomes acts, chapters and scenes", async () => {
  const found = await open({
    [base + "The Mill.scrivx"]: binder(
      item(
        "D",
        "DraftFolder",
        "Manuscript",
        item("P", "Text", "Prologue") +
          item(
            "A1",
            "Folder",
            "Part One",
            item(
              "C1",
              "Folder",
              "Dawn &amp; Dew",
              item(
                "S1",
                "Text",
                "The pond",
                item("S1a", "Text", "Under water"),
                "<LabelID>3</LabelID><StatusID>2</StatusID><IncludeInCompile>Yes</IncludeInCompile><CustomMetaData><MetaDataItem><FieldID>pov</FieldID><Value>Ann</Value></MetaDataItem></CustomMetaData>",
                '<Keywords><KeywordID>1</KeywordID></Keywords><Target Type="Words">1500</Target>',
              ) + item("S2", "Text", "Cut", "", "<StatusID>5</StatusID>"),
            ),
          ),
      ) +
        item(
          "R",
          "ResearchFolder",
          "Research",
          item("R1", "Folder", "Places", item("R2", "Text", "Mill")) +
            item("R3", "Image", "Map") +
            item("R4", "PDF", "Law"),
        ) +
        item("T", "TrashFolder", "Trash", item("T1", "Text", "Old")),
      settings,
    ),
    [doc("P")]: rtf("It rained."),
    [doc("A1", "synopsis.txt")]: "How it began",
    [doc("C1", "synopsis.txt")]: "Morning",
    [doc("C1", "notes.rtf")]: rtf("Shorter?"),
    [doc("S1")]: rtf("Still \\i water\\i0 .\\\nDeep."),
    [doc("S1", "synopsis.txt")]: "Ann looks\ninto the pond",
    [doc("S1", "notes.rtf")]: rtf("Check the \\b moon\\b0 ."),
    [doc("S1a")]: rtf("Dark."),
    [doc("R2")]: rtf("Built in \\b 1802\\b0 ."),
    [doc("T1")]: rtf("Gone."),
    [base + "Snapshots/S1.snapshots/2024.rtf"]: rtf("Before."),
    [base + "Settings/ui.plist"]: "x",
  });
  assert.equal(found.kind, "scrivener");
  assert.equal(found.project.title, "The Mill");
  assert.equal(found.project.author, "Nell Tide");
  assert.equal(found.headings, "acts");
  assert.deepEqual(shape(found.project), [
    ["", ["Prologue", "|<p>It rained.</p>"]],
    [
      "Part One",
      [
        "Dawn & Dew",
        "The pond|<p>Still <em>water</em>.</p><p>Deep.</p>",
        "Under water|<p>Dark.</p>",
        "Cut|",
      ],
    ],
  ]);
  const [chapter] = found.project.acts[1].chapters,
    [scene, , cut] = chapter.scenes;
  assert.equal(chapter.recap, "Morning");
  assert.partialDeepStrictEqual(scene, {
    summary: "Ann looks\ninto the pond",
    status: "Draft",
    labels: "Idea, night",
    target: 1500,
    comments: [
      { author: "Synopsis of Part One", body: "How it began" },
      { author: "Notes on Dawn & Dew", body: "Shorter?" },
      {
        author: "Scrivener notes",
        body: "Check the moon.\n\nPoint of view: Ann",
      },
    ],
  });
  assert.equal(cut.labels, "Ask Sam");
  assert.deepEqual(
    found.project.snippets.map((s) => [s.title, s.body]),
    [["Places › Mill", "Built in **1802**."]],
  );
  assert.deepEqual(found.left, [
    { key: "picture", n: 1, names: ["Map"] },
    { key: "file", n: 1, names: ["Law"] },
    { key: "trash", n: 1, names: ["Old"] },
    { key: "snapshot", n: 1 },
  ]);
  assert.deepEqual(found.moved, [
    { key: "docNote", n: 2 },
    { key: "excluded", n: 1, names: ["Cut"] },
    { key: "research", n: 1 },
  ]);
});

test("comments, footnotes and pictures of a document", async () => {
  const link = (key: string, text: string) =>
    `{\\field{\\*\\fldinst{HYPERLINK "scrivcmt://${key}"}}{\\fldrslt ${text}}}`;
  const found = await open({
    [base + "The Mill.scrivx"]: binder(
      item("D", "DraftFolder", "Draft", item("S", "Text", "One")),
    ),
    [doc("S")]: rtf(
      `A ${link("C-1", "pond")} and a ${link("F-1", "mill")}.` +
        String.raw` In\{\\Scrv_fn=line \i note\i0 \\end_Scrv_fn\} here\{\\Scrv_annot \\color=\{\\R=0.8\\G=0.0\\B=0.1\} \\text=Too long\\end_Scrv_annot\}.\
<$Scr_Ps::0>Styled<!$Scr_Ps::0> {\field{\*\fldinst{HYPERLINK "scrivlnk://AB"}}{\fldrslt other}}{\pict\pngblip ` +
        png.toString("hex") +
        "}",
    ),
    [doc("S", "content.comments")]:
      '<?xml version="1.0" encoding="UTF-8"?><Comments Version="1.0">' +
      `<Comment ID="C-1" Color="1 1 0"><![CDATA[${rtf("Which one?")}]]></Comment>` +
      `<Comment ID="F-1" Footnote="Yes"><![CDATA[${rtf("The \\i old\\i0  one.")}]]></Comment>` +
      `<Comment ID="C-2"><![CDATA[${rtf("Lost place")}]]></Comment></Comments>`,
  });
  assert.deepEqual(shape(found.project), [
    [
      "",
      [
        "One",
        '|<p>A pond and a mill<span note>The <em>old</em> one.</span>. In<span note>line <em>note</em></span> here.</p><p>Styled other</p><figure data-width="10"><img src="/api/media/ID" width="1" height="1"></figure>',
      ],
    ],
  ]);
  assert.partialDeepStrictEqual(
    found.project.acts[0].chapters[0].scenes[0].comments,
    [
      { quote: "pond", body: "Which one?" },
      { body: "Too long", author: "Scrivener annotation" },
      { body: "Lost place" },
    ],
  );
  assert.equal(found.media.length, 1);
  assert.deepEqual(found.left, [{ key: "link", n: 1, names: ["other"] }]);
  assert.deepEqual(found.moved, [{ key: "comment", n: 3 }]);
});

test("projects of version 2 are read, and folders can be chapters", async () => {
  const old = (id: number, type: string, title: string, children = "") =>
    `<BinderItem ID="${id}" Type="${type}"><Title>${title}</Title>` +
    (children ? `<Children>${children}</Children>` : "") +
    "</BinderItem>";
  const files = {
    "Old.scriv/Old.scrivx":
      `<?xml version="1.0"?><ScrivenerProject Version="1.0"><Binder>` +
      old(
        0,
        "DraftFolder",
        "Draft",
        old(
          3,
          "Folder",
          "Dawn",
          old(4, "Text", "Pond") +
            old(5, "Folder", "More", old(6, "Text", "Mill")),
        ) + old(7, "Folder", "Dusk", old(8, "Text", "End")),
      ) +
      "</Binder><ProjectProperties><ProjectTitle>The Mill</ProjectTitle><FullName>Nell</FullName></ProjectProperties></ScrivenerProject>",
    "Old.scriv/Files/Docs/3.rtf": rtf("A motto."),
    "Old.scriv/Files/Docs/4.rtf": rtf("Still."),
    "Old.scriv/Files/Docs/4_synopsis.txt": "Ann looks",
    "Old.scriv/Files/Docs/4_notes.rtf": rtf("Moon?"),
    "Old.scriv/Files/Docs/6.rtf": "{\\rtf1 " + "{".repeat(3000),
    "Old.scriv/Files/Docs/8.rtf": rtf("End."),
  };
  const found = await open(files, { headings: "chapters" });
  assert.equal(found.project.title, "The Mill");
  assert.equal(found.project.author, "Nell");
  assert.deepEqual(shape(found.project), [
    [
      "",
      ["Dawn", "|<p>A motto.</p>", "Pond|<p>Still.</p>", "Mill|"],
      ["Dusk", "End|<p>End.</p>"],
    ],
  ]);
  const [, pond] = found.project.acts[0].chapters[0].scenes;
  assert.equal(pond.summary, "Ann looks");
  assert.partialDeepStrictEqual(pond.comments, [{ body: "Moon?" }]);
  assert.deepEqual(found.left, [
    { key: "folder", n: 1, names: ["More"] },
    { key: "broken", n: 1, names: ["Mill"] },
  ]);
  const acts = await open(files);
  assert.equal(acts.headings, "acts");
  assert.deepEqual(
    acts.project.acts.map((a) => [a.title, a.chapters.map((c) => c.title)]),
    [
      ["Dawn", ["", "Pond", "More"]],
      ["Dusk", ["End"]],
    ],
  );
});

test("broken and hostile projects are refused", async () => {
  const project = (xml: string, more = {}) =>
    open({ [base + "The Mill.scrivx"]: xml, ...more });
  await assert.rejects(project(""), ImportError);
  await assert.rejects(project("<ScrivenerProject/>"), /no documents/);
  await assert.rejects(
    project('<!DOCTYPE x [<!ENTITY a "b">]><ScrivenerProject/>'),
    /rules of its own/,
  );
  await assert.rejects(
    project("<Binder><BinderItem><Children>".repeat(500)),
    ImportError,
  );
  await assert.rejects(
    project(binder(item("S", "Text", "One")), {
      [doc("S")]: new Uint8Array(251_000_000),
    }),
    /more text/,
  );
  await assert.rejects(
    read(Buffer.from("<ScrivenerProject/>"), { type: "scrivx" }),
    /only the outline/,
  );
  // Keys and names that lead elsewhere find nothing.
  const odd = await project(
    binder(item("../../../etc", "Text", "../x") + item("", "Text", "")),
    { "../../evil.rtf": rtf("x") },
  );
  assert.equal(odd.contents.words, 0);
});
