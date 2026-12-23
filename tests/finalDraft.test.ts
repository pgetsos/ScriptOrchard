import test from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import type { Project } from "../shared/model.ts";
import { fountain, fromFountain } from "../shared/fountain.ts";
import { defaultOptions } from "../shared/exports.ts";
import { schema } from "../shared/schema.ts";
import { ImportError } from "../server/imports/problem.ts";
import { read } from "../server/imports/read.ts";
import { make } from "../server/publish.ts";
import { everything } from "./manuscripts.ts";

const line = (type: string, text: string, more = "") =>
  `<Paragraph Alignment="Left" ${more} Type="${type}"><Text AdornmentStyle="0" Font="Courier Final Draft" RevisionID="0" Size="12" Style="">${text}</Text></Paragraph>`;
/** A file as Final Draft writes it, around the paragraphs of a script. */
const script = (content: string, more = "") =>
  Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">

  <Content>
    ${content}
  </Content>
  ${more}
  <HeaderAndFooter FooterFirstPage="Yes" FooterVisible="No" HeaderVisible="Yes" StartingPage="1">
    <Header><Paragraph Alignment="Right"><DynamicLabel Type="Page #"/><Text>.</Text><Text>   </Text></Paragraph></Header>
    <Footer><Paragraph><Text> </Text></Paragraph></Footer>
  </HeaderAndFooter>
  <ElementSettings Type="Scene Heading"><FontSpec Color="#000000000000" Font="Courier Final Draft" Size="12" Style="AllCaps"/><ParagraphSpec Alignment="Left" SpaceBefore="24"/><Behavior PaginateAs="Scene Heading" ReturnKey="Action"/></ElementSettings>
  <ElementSettings Type="Character"><FontSpec Style="AllCaps"/></ElementSettings>
  <ElementSettings Type="Action"><FontSpec Style=""/></ElementSettings>
  <SmartType><Characters><Character>MIRA</Character></Characters></SmartType>
  <Macros><Macro Alt="" Name="INT" Text="INT. "/></Macros>
</FinalDraft>`);
const open = (file: Buffer) => read(file, { type: "fdx" });
const scenes = (p: Project) =>
  p.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));

test("every element of a Final Draft script has its place", async () => {
  const found = await open(
    script(
      [
        line("Scene Heading", "Int. Mill - Day", 'Number="1"'),
        '<Paragraph Type="Action"><Text>Rain &amp; </Text><Text Style="Bold+Italic">wind</Text><Text>.</Text></Paragraph>',
        line("Action", ""),
        line("Character", "Mira (v.o.)"),
        line("Parenthetical", "(quietly)"),
        line("Dialogue", "One\ntwo."),
        "<Paragraph><DualDialogue>" +
          line("Character", "Mira") +
          line("Dialogue", "Go!") +
          line("Character", "Sam") +
          line("Dialogue", "Stay!") +
          "</DualDialogue></Paragraph>",
        line("Transition", "Cut to:"),
        line("Scene Heading", "Ext. Pond - Night", 'Number="1A"'),
        line("Shot", "Close on the pond"),
        '<Paragraph Alignment="Center" Type="Action"><Text>THE END</Text></Paragraph>',
      ].join("\n"),
    ),
  );
  assert.equal(found.kind, "finalDraft");
  const [mill, pond] = scenes(found.project);
  assert.equal(mill.title, "INT. MILL - DAY #1#");
  assert.equal(
    mill.body,
    "<p>Rain &amp; <strong><em>wind</em></strong>.</p><p>MIRA (V.O.)</p><p>(quietly)</p><p>One<br>two.</p>" +
      "<p>MIRA</p><p>Go!</p><p>SAM ^</p><p>Stay!</p><p>Cut to:</p>",
  );
  assert.equal(pond.title, "EXT. POND - NIGHT #1A#");
  assert.equal(
    pond.body,
    '<p>Close on the pond</p><p style="text-align: center">THE END</p>',
  );
  assert.deepEqual(found.left, []);
  assert.deepEqual(found.moved, [{ key: "lineType", n: 1, names: ["Shot"] }]);
});

test("numbers that only count the scenes are not kept", async () => {
  const { project } = await open(
    script(
      line("Scene Heading", "INT. A", 'Number="1"') +
        line("Scene Heading", "INT. B", 'Number="2"'),
    ),
  );
  assert.deepEqual(
    scenes(project).map((s) => s.title),
    ["INT. A", "INT. B"],
  );
});

test("notes, summaries and everything else are kept and named", async () => {
  const found = await open(
    script(
      line("New Act", "Act one") +
        `<Paragraph Type="Scene Heading"><SceneProperties Length="2/8" Page="1" Title="The flood"><Summary><Paragraph><Text>The water rises.</Text></Paragraph></Summary><SceneArcBeats><CharacterArcBeat Name="MIRA"><Paragraph><Text>Learns to swim.</Text></Paragraph></CharacterArcBeat></SceneArcBeats></SceneProperties><Text>INT. MILL</Text></Paragraph>` +
        line("Action", "It rains on the old mill.") +
        '<Paragraph Type="Action"><ScriptNote ID="1" WriterName="Sam"><Paragraph><Text>Inline.</Text></Paragraph></ScriptNote><Text RevisionID="2">Still.</Text></Paragraph>' +
        '<Paragraph Number="2" Type="Scene Heading"><OmittedScene><Paragraph Type="Scene Heading"><Text>INT. CUT</Text></Paragraph><Paragraph Type="Action"><Text>Gone.</Text></Paragraph></OmittedScene><Text>OMITTED</Text></Paragraph>',
      `<ScriptNotes>
        <ScriptNote Name="Tone" Range="21,26" WriterName="Nell"><Paragraph><Text>Too</Text><Text> wet?</Text></Paragraph><Paragraph><Text>Ask.</Text></Paragraph></ScriptNote>
        <ScriptNote Range="9999,10000"><Paragraph><Text>Late.</Text></Paragraph></ScriptNote>
        <ScriptNote><Paragraph><Text/></Paragraph></ScriptNote>
      </ScriptNotes>
      <TagData><TagDefinitions><TagDefinition CatId="1" Id="1" Label="Lantern"/></TagDefinitions></TagData>
      <Beats><Beat><Title><Paragraph><Text>A beat</Text></Paragraph></Title><Paragraph><Text>of the board</Text></Paragraph></Beat></Beats>`,
    ),
  );
  const { project: p } = found;
  assert.equal(p.acts[0].title, "Act one");
  const [flood, cut] = scenes(p);
  assert.equal(flood.title, "The flood");
  assert.equal(
    flood.body,
    "<p>INT. MILL</p><p>It rains on the old mill.</p><p>Still.</p>",
  );
  assert.equal(flood.summary, "The water rises.\nMIRA: Learns to swim.");
  assert.partialDeepStrictEqual(flood.comments, [
    { author: "Nell", quote: "rains", body: "Tone\nToo wet?\nAsk.", from: 15 },
    { author: "Sam", quote: "", body: "Inline." },
  ]);
  assert.equal(cut.title, "OMITTED #2#");
  assert.partialDeepStrictEqual(cut.comments, [{ body: "Late." }]);
  assert.deepEqual(
    p.snippets.map((s) => [s.title, s.body]),
    [
      ["Omitted scene 2", "INT. CUT\nGone."],
      ["Final Draft: Beats", "A beat\nof the board"],
    ],
  );
  assert.deepEqual(found.left, [
    { key: "revision", n: 1 },
    { key: "tag", n: 1, names: ["Lantern"] },
  ]);
  assert.deepEqual(found.moved, [
    { key: "comment", n: 3 },
    { key: "aside", n: 1 },
    { key: "part", n: 1, names: ["Beats"] },
  ]);
});

test("a speech of several paragraphs stays a speech", async () => {
  const { project } = await open(
    script(
      line("Character", "Mira") +
        line("Dialogue", "One.") +
        line("Dialogue", "Two.") +
        line("Action", "Rain."),
      '<ScriptNotes><ScriptNote Range="10,13"><Paragraph><Text>N</Text></Paragraph></ScriptNote></ScriptNotes>',
    ),
  );
  const [scene] = scenes(project);
  assert.equal(scene.body, "<p>MIRA</p><p>One.<br>Two.</p><p>Rain.</p>");
  assert.partialDeepStrictEqual(scene.comments, [{ quote: "Two", from: 12 }]);
});

test("a title page fills the title page of the project", async () => {
  const row = (text: string, align = "Center") =>
    `<Paragraph Alignment="${align}"><Text>${text}</Text></Paragraph>`;
  const page = (...rows: string[]) =>
    script(
      line("Scene Heading", "INT. MILL"),
      `<TitlePage><HeaderAndFooter/><Content>${rows.join("")}</Content></TitlePage>`,
    );
  const { project: p, moved } = await open(
    page(
      row(""),
      row("THE  MILL"),
      row(""),
      row("Written by"),
      row(""),
      row("Nell Tide"),
      row("&amp;"),
      row("Sam Mill"),
      row(""),
      row("Based on the novel"),
      row("by Ann O'Hara"),
      row(""),
      row("Second draft", "Right"),
      row("1 March 2026", "Right"),
      row("nell@example.com", "Left"),
      row("© 2026 Nell Tide", "Left"),
    ),
  );
  assert.equal(p.title, "THE MILL");
  assert.equal(p.author, "Nell Tide & Sam Mill");
  assert.deepEqual(p.publishing, {
    credit: "Written by",
    source: "Based on the novel\nby Ann O'Hara",
    draft: "Second draft, 1 March 2026",
    contact: "nell@example.com",
    copyright: "© 2026 Nell Tide",
  });
  assert.deepEqual(moved, []);

  const other = await open(page(row("Mill"), row("Episode 3"), row("by Ann")));
  assert.equal(other.project.author, "Ann");
  assert.deepEqual(other.moved, [{ key: "titlePage", n: 1 }]);
  assert.equal(other.project.snippets[0].body, "Mill\nEpisode 3\nby Ann");
});

test("other encodings are read as the file says", async () => {
  const text = script(line("Action", "Ήταν νύχτα")).toString();
  const wide = Buffer.from(
    "\ufeff" + text.replace("UTF-8", "UTF-16"),
    "utf16le",
  );
  assert.equal((await open(wide)).contents.start, "Ήταν νύχτα");
  const old = Buffer.from(
    script(line("Action", "Caf\u00e9"))
      .toString()
      .replace("UTF-8", "ISO-8859-1"),
    "latin1",
  );
  assert.equal((await open(old)).contents.start, "Café");
});

test("damaged and hostile scripts are refused", async () => {
  const refused = (file: string | Buffer, message: RegExp, type = "fdx") =>
    assert.rejects(read(Buffer.from(file), { type }), (error) => {
      assert.ok(error instanceof ImportError, String(error));
      assert.match(error.message, message);
      return true;
    });
  await refused("<html/>", /not a Final Draft script/);
  await refused("\x00\x01\x02binary", /not a Final Draft script/);
  await refused("<FinalDraft><Content>", /damaged/);
  await refused("<FinalDraft><a></b></FinalDraft>", /damaged/);
  await refused("x", /Final Draft 7 or older/, "fdr");
  await refused(
    '<!DOCTYPE a [<!ENTITY b "c">]><FinalDraft>&b;</FinalDraft>',
    /XML rules/,
  );
  await refused(
    "<FinalDraft>" + "<a>".repeat(5000) + "</a>".repeat(5000) + "</FinalDraft>",
    /nested too deeply/,
  );
  await refused(
    "<FinalDraft>" + "<a/>".repeat(1_600_000) + "</FinalDraft>",
    /more parts/,
  );
  // Nothing to import, but nothing wrong either.
  assert.equal((await open(script(""))).contents.words, 0);
});

const source = `Title: The Mill
Credit: Written by
Author: Nell Tide
Source: Based on a true flood
Draft date: Second draft
Contact:
    1 Harbour Road
    nell@example.com
Copyright: © 2026 Nell Tide

INT. MILL - DAY #1A#

= Not printed.

Rain & <wind>. *Slow*, **loud** and _under_.
Another line.

MIRA (V.O.)
(quietly)
One.
~A song

MIRA
Go!

SAM ^
Stay!

CUT TO:

> THE END <

===

EXT. POND - NIGHT

Still.
`;
const write = (p: Project, more = {}) =>
  make(p, { ...defaultOptions("finalDraft"), ...more });

test("a script goes to Final Draft and back", async () => {
  const p = fromFountain(source);
  const { data, notice } = await write(p);
  assert.equal(notice, "");
  const back = await open(Buffer.from(data));
  // Songs have no type of their own in every script.
  assert.equal(
    fountain(back.project),
    fountain(p)
      .replace("Title: The Mill", "Title: THE MILL")
      .replace("= Not printed.\n\n", "")
      .replace("~A song", "*A song*"),
  );
  assert.deepEqual(back.left, []);
  assert.deepEqual(back.moved, []);
});

test("the exported file has the types Final Draft knows", async () => {
  const p = fromFountain(source);
  p.acts[0].chapters[0].title = "One";
  const [first, second] = scenes(p);
  first.comments = [
    {
      id: "n",
      quote: "Rain",
      body: "Too wet?\nAsk.",
      author: "Sam",
      from: 1,
      resolved: false,
    },
  ];
  second.comments = [{ ...first.comments[0], id: "m", quote: "" }];
  second.body = "";
  const plain = Buffer.from((await write(p)).data).toString();
  assert.ok(!plain.includes("Too wet"));
  const { data, notice } = await write(p, { comments: true, numbers: true });
  assert.match(notice, /names of acts and chapters/);
  const xml = Buffer.from(data).toString();
  const root = new DOMParser({
    onError(level, message) {
      throw Error(level + message);
    },
  }).parseFromString(xml, "text/xml").documentElement!;
  const types = [...root.getElementsByTagName("Paragraph")]
    .map((x) => x.getAttribute("Type"))
    .filter(Boolean);
  assert.deepEqual([...new Set(types)].sort(), [
    "Action",
    "Character",
    "Dialogue",
    "Parenthetical",
    "Scene Heading",
    "Transition",
  ]);
  assert.ok(
    xml.includes(
      '<Paragraph Type="Scene Heading" Number="1A"><ScriptNote WriterName="Sam"><Paragraph><Text>“Rain”</Text></Paragraph><Paragraph><Text>Too wet?</Text></Paragraph><Paragraph><Text>Ask.</Text></Paragraph></ScriptNote><Text>INT. MILL - DAY</Text></Paragraph>',
    ),
    xml,
  );
  assert.match(xml, /StartsNewPage="Yes" Number="2"/);
  assert.match(xml, /<Text>Rain &amp; &lt;wind&gt;. <\/Text>/);
  assert.match(
    xml,
    /<Paragraph><DualDialogue><Paragraph Type="Character"><Text>MIRA<\/Text>/,
  );
  const back = schema.parse((await open(Buffer.from(data))).project);
  assert.deepEqual(
    scenes(back).map((s) => s.comments?.map((c) => c.body)),
    [["“Rain”\nToo wet?\nAsk."], ["Too wet?\nAsk."]],
  );
});

test("prose is written as action, and nothing in it breaks the file", async () => {
  const p = everything();
  const { project } = await open(Buffer.from((await write(p)).data));
  const words = scenes(project)
    .map((s) => s.body)
    .join("\n");
  for (const text of ["if (x &lt; 2) y();", "Four", "Μια λέξη"])
    assert.ok(words.includes(text), text);
  assert.equal(project.author, p.author);
});
