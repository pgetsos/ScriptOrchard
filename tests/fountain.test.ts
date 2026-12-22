import test from "node:test";
import assert from "node:assert/strict";
import { fountain, fromFountain, parseFountain } from "../shared/fountain.ts";
import {
  addText,
  inlineLines,
  inlineText,
  isRun,
  toHtml,
  type Block,
  type Inline,
  type Style,
} from "../shared/doc.ts";
import { sceneNumber, type Element } from "../shared/script.ts";
import { sceneElements } from "../shared/scenes.ts";
import {
  blank,
  newAct,
  newChapter,
  newScene,
  outline,
  type Project,
} from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { random, type Random } from "./random.ts";

/** "kind text", with "/" for a line break and *, ** and _ for styles. */
const show = ({ kind, inline, level, dual }: Element) =>
  (kind + (level ?? "") + (dual ? "^" : "") + " ").padEnd(2) +
  inline
    .map((part) =>
      !isRun(part)
        ? "/"
        : [
            part.underline && "_",
            part.bold && "**",
            part.italic && "*",
          ].reduce<string>(
            (text, sign) => (sign ? sign + text + sign : text),
            part.text.replaceAll("\u00a0", "·"),
          ),
    )
    .join("");
const read = (text: string) =>
  parseFountain(text).elements.map((e) => show(e).trim());

// https://fountain.io/syntax, in its order. The samples are our own.
const rules: [rule: string, source: string, expected: string[]][] = [
  [
    "a scene heading starts with a known prefix, in any case",
    "INT. MILL - DAY\n\next. river\n\nEST. PARIS\n\nI/E CAR\n\nINT./EXT. BOAT\n\nINT/EXT BOAT\n\nINTERIOR LIFE",
    [
      "heading INT. MILL - DAY",
      "heading ext. river",
      "heading EST. PARIS",
      "heading I/E CAR",
      "heading INT./EXT. BOAT",
      "heading INT/EXT BOAT",
      "action INTERIOR LIFE",
    ],
  ],
  [
    "a scene heading needs an empty line above",
    "We cut.\nINT. NOT A SCENE\n\nInt. she said.\nAnd left.",
    ["action We cut./INT. NOT A SCENE", "action Int. she said./And left."],
  ],
  [
    "a period forces a heading, an ellipsis does not",
    ".SNOW GLOBE\n\n...and gone.\n\n.. gone",
    ["heading SNOW GLOBE", "action ...and gone.", "action .. gone"],
  ],
  [
    "action keeps its line breaks and its indentation",
    "A bell.\nAnother.\n\n    One line\n\tdeeper\n\n!    BOOM\nLoud.",
    [
      "action A bell./Another.",
      "action ····One line/····deeper",
      "action ····BOOM/Loud.",
    ],
  ],
  [
    "an exclamation mark forces action",
    "!INT. THOUGHTS\n\n!THE CLOCK\nIt stops.\n\n!CUT TO:",
    ["action INT. THOUGHTS", "action THE CLOCK/It stops.", "action CUT TO:"],
  ],
  [
    "a character is in capitals, with a line above and none below",
    "NELL\nHi.\n\nR2D2\nBeep.\n\n23\nNo name.\n\nBOB\n\nNo speech.\n\nx\nTOM\ny",
    [
      "character NELL",
      "dialogue Hi.",
      "character R2D2",
      "dialogue Beep.",
      "action 23/No name.",
      "action BOB",
      "action No speech.",
      "action x/TOM/y",
    ],
  ],
  [
    "an extension can have small letters, and @ forces a character",
    "NELL (on the radio)\nHi.\n\nTOM (O. S.) (CONT'D)\nHi.\n\n@McCoy\nHi.\n\nGROßE FRAU\nHallo.\n\nΆΝΝΑ\nΓεια.",
    [
      "character NELL (on the radio)",
      "dialogue Hi.",
      "character TOM (O. S.) (CONT'D)",
      "dialogue Hi.",
      "character McCoy",
      "dialogue Hi.",
      "character GROßE FRAU",
      "dialogue Hallo.",
      "character ΆΝΝΑ",
      "dialogue Γεια.",
    ],
  ],
  [
    "two spaces hold a speech together, an empty line ends it",
    "NELL\nOne.\nTwo.\n  \nThree.\n\nFour.",
    ["character NELL", "dialogue One./Two.//Three.", "action Four."],
  ],
  [
    "a parenthetical follows a character or speech",
    "NELL\n(low)\nHi.\n(beat)\nBye.\n\n(No one speaks.)\n\nHe goes.",
    [
      "character NELL",
      "aside (low)",
      "dialogue Hi.",
      "aside (beat)",
      "dialogue Bye.",
      "action (No one speaks.)",
      "action He goes.",
    ],
  ],
  [
    "a caret marks the second of two speakers",
    "NELL\nNow!\n\nTOM ^\nNow!\n\n@McCoy^\nNow!",
    [
      "character NELL",
      "dialogue Now!",
      "character^ TOM",
      "dialogue Now!",
      "character^ McCoy",
      "dialogue Now!",
    ],
  ],
  [
    "a tilde marks lyrics, alone or in a speech",
    "~Row, row\n~your boat\n\nNELL\n~Gently\nSing!",
    [
      "lyric Row, row/your boat",
      "character NELL",
      "lyric Gently",
      "dialogue Sing!",
    ],
  ],
  [
    "a transition ends in TO: between empty lines, or starts with >",
    "CUT TO:\n\nSMASH CUT TO:\n\n> Burn to white.\n\nWE CUT TO:\nMore.\n\nFADE TO: \n\nHe goes TO:",
    [
      "transition CUT TO:",
      "transition SMASH CUT TO:",
      "transition Burn to white.",
      "character WE CUT TO:",
      "dialogue More.",
      "action FADE TO:",
      "action He goes TO:",
    ],
  ],
  [
    "angle brackets centre text",
    ">THE END<\n\n>  Part two  <\n> **Now** <",
    ["centered THE END", "centered Part two/**Now**"],
  ],
  [
    "emphasis nests, stays on its line and needs a word at its edge",
    "*a* **b** ***c*** _d_ _**e** f_\n\nDial *69 and *23.\n\nDial \\*69\\* now.\n\nIt *starts\nhere* only.\n\n3 * 4 * 5",
    [
      "action *a* **b** ***c*** _d_ **_e_**_ f_",
      "action Dial *69 and *23.",
      "action Dial *69* now.",
      "action It *starts/here* only.",
      "action 3 * 4 * 5",
    ],
  ],
  [
    "three equals signs break the page",
    "A.\n\n===\n\nB.\n\n========",
    ["action A.", "page", "action B.", "page"],
  ],
  [
    "indentation means nothing outside action",
    "\t\tINT. MILL\n\n\t\t\tNELL\n\t\t(low)\n\t\tHi.\n\n\t\t\t\tCUT TO:",
    [
      "heading INT. MILL",
      "character NELL",
      "aside (low)",
      "dialogue Hi.",
      "transition CUT TO:",
    ],
  ],
  [
    "notes stand inside a line, over lines or alone, but not over an empty line",
    "INT. MILL [[Which one?]]\n\nHe [[slowly]] sits.\n\nNELL\nHi [[to\n  \nwhom]] there.\n\n[[Alone]]\n\nx [[bad\n\nnote]] y",
    [
      "heading INT. MILL",
      "note Which one?",
      "action He sits.",
      "note slowly",
      "character NELL",
      "dialogue Hi there.",
      "note to/  /whom".replace("/  /", "\n  \n"),
      "note Alone",
      "action x [[bad",
      "action note]] y",
    ],
  ],
  [
    "the boneyard hides anything, even inside a speech",
    "NELL\nOne.\n/*\nINT. OLD\n\nTOM\nNo.\n*/\nTwo.\n\nA /* b */ c\n\nd /* open",
    ["character NELL", "dialogue One./Two.", "action A c", "action d /* open"],
  ],
  [
    "sections and synopses are told apart from the script",
    "# Act\n\n## Part\n\n### Beat\n= It turns.\n\n= And again.\n\nNo # sign.",
    [
      "section1 Act",
      "section2 Part",
      "section3 Beat",
      "synopsis It turns.",
      "synopsis And again.",
      "action No # sign.",
    ],
  ],
];
for (const [rule, source, expected] of rules)
  test("Fountain: " + rule, () => {
    assert.deepEqual(read(source), expected);
    // Files from Windows and old Macs say the same.
    assert.deepEqual(read(source.replaceAll("\n", "\r\n")), expected);
    assert.deepEqual(read(source.replaceAll("\n", "\r")), expected);
  });

test("Fountain: the title page takes values beside and below a key", () => {
  const p = fromFountain(
    "Revision: Blue\nTitle:\n\t_**THE MILL**_\n    A Story\nCredit: written by\nAuthors: Nell & Tom\nSource: a true story\nDraft date: 1 May\nContact:\n    1 Mill Road\n    Paris\nFormat: Series\n\nINT. MILL\n\nRain.",
  );
  assert.equal(p.title, "THE MILL A Story");
  assert.equal(p.author, "Nell & Tom");
  assert.deepEqual(p.publishing, {
    credit: "written by",
    source: "a true story",
    draft: "1 May",
    contact: "1 Mill Road\nParis",
  });
  // Keys the project has no field for are kept as a snippet.
  assert.deepEqual(
    p.snippets.map((s) => s.body),
    ["revision: Blue\nformat: Series"],
  );
  assert.equal(outline(p)[0].scene.title, "INT. MILL");
  // Without a usual key this is only a line with a colon.
  assert.deepEqual(read("Warning: loud.\nVery.\n\nBoom."), [
    "action Warning: loud./Very.",
    "action Boom.",
  ]);
});

test("a scene number is told apart from its heading", () => {
  assert.deepEqual(sceneNumber("INT. MILL - DAY #12-A.#"), {
    text: "INT. MILL - DAY",
    number: "12-A.",
  });
  for (const text of ["INT. MILL", "ROOM #4", "#1#", "A # B #", "A ##"])
    assert.deepEqual(sceneNumber(text), { text });
});

// Round trips

const words = [
  "The bell rings.",
  "NELL",
  "INT. MILL - DAY",
  "Int. she said.",
  "CUT TO:",
  "FADE IN:",
  "BANG!",
  "(quietly)",
  "...and then",
  ".hidden",
  "@home",
  "#1 fan",
  "> quote",
  "> odd <",
  "!Hola!",
  "~ about",
  "===",
  "[[not a note]]",
  "/* not hidden */",
  "a * b * c",
  "snake_case_name",
  "back\\slash \\* star",
  "Title: no",
  "ΆΝΝΑ (V.O.)",
  "“Quoted” — line…",
  "TOM ^",
  "1. first",
  "& <b>",
];
const styles: Style[] = [
  {},
  {},
  {},
  { bold: true },
  { italic: true },
  { underline: true },
  { bold: true, italic: true },
  { bold: true, italic: true, underline: true },
];
function someText(r: Random, breaks = true) {
  const inline: Inline[] = [];
  for (let n = 1 + r.below(3); n--;) {
    addText(inline, r.pick(words), r.pick(styles));
    if (breaks && r.chance(0.2)) inline.push({ br: true });
    else if (n) addText(inline, " ");
  }
  return inline;
}
const title = (r: Random) => (r.chance(0.3) ? "" : r.pick(words));
function someProject(r: Random): Project {
  const p = blank();
  p.title = r.pick(words);
  p.author = title(r);
  const some = <T>(make: () => T) =>
    Array.from({ length: 1 + r.below(3) }, make);
  p.acts = some(() => ({
    ...newAct(),
    title: title(r),
    chapters: some(() => ({
      ...newChapter(),
      title: title(r),
      scenes: some(() => ({
        ...newScene(),
        title: title(r),
        summary: r.chance(0.3) ? r.pick(words) + "\n" + r.pick(words) : "",
        html: true,
        body: toHtml(
          Array.from({ length: r.below(7) }, (): Block => {
            if (r.chance(0.05)) return { type: "break" };
            return {
              type: "paragraph",
              inline: r.chance(0.1) ? [] : someText(r),
              ...(r.chance(0.1) ? { align: "center" } : {}),
            };
          }),
        ),
      })),
    })),
  }));
  return p;
}
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
/** What a scene says, line by line, without marks for styles at spaces. */
const lines = (elements: Element[]) =>
  elements.flatMap(({ kind, inline, dual }) =>
    kind === "page"
      ? ["page"]
      : inlineLines(inline)
          .map((line) => flat(inlineText(line)))
          .filter(Boolean)
          .map((text) => kind + (dual ? "^ " : " ") + text),
  );
const styled = (elements: Element[]) =>
  elements.flatMap(({ inline }) =>
    inline.flatMap((part) =>
      isRun(part)
        ? [...part.text.replace(/\s/g, "")].map(
            (c) =>
              c +
              (part.bold ? "b" : "") +
              (part.italic ? "i" : "") +
              (part.underline ? "u" : ""),
          )
        : [],
    ),
  );

test("a project comes back from Fountain with the same outline and text", () => {
  const r = random(7);
  for (let n = 0; n < Number(process.env.CASES || 400); n++) {
    const p = someProject(r);
    const text = fountain(p),
      back = schema.parse(fromFountain(text));
    const where = "case " + n + "\n" + text;
    assert.equal(back.title, flat(p.title), where);
    assert.equal(back.author, flat(p.author), where);
    // A heading inside a scene starts one in Fountain, so scenes can divide.
    const parts = (q: Project, split: boolean) =>
      q.acts.map((a) => ({
        title: flat(a.title),
        chapters: a.chapters.map((c) => ({
          title: flat(c.title),
          scenes: c.scenes.flatMap((s) => {
            const all = [
              { title: flat(s.title), summary: s.summary, elements: [] },
            ] as { title: string; summary: string; elements: Element[] }[];
            for (const [i, e] of sceneElements(s).entries()) {
              const name = flat(inlineText(e.inline));
              // A first heading that repeats the title is written once.
              const own = !i && (!s.title || flat(s.title) === name);
              if (split && e.kind === "heading" && (i || own)) {
                if (own) all[0].title = name;
                else all.push({ title: name, summary: "", elements: [] });
              } else if (split && e.kind === "synopsis") {
                // A line after "=" is the summary, wherever it stands.
                const last = all.at(-1)!;
                last.summary += (last.summary && "\n") + name;
              } else all.at(-1)!.elements.push(e);
            }
            return all.map(({ elements, ...rest }) => ({
              ...rest,
              lines: lines(elements),
              styled: styled(elements).join(" "),
            }));
          }),
        })),
      }));
    assert.deepEqual(parts(back, false), parts(p, true), where);
    // A second trip changes nothing at all.
    assert.equal(fountain(back), fountain(fromFountain(fountain(back))), where);
  }
});

test("comments, notes and switched off text survive the trip", () => {
  const p = blank();
  const scene = p.acts[0].chapters[0].scenes[0];
  Object.assign(scene, {
    title: "INT. MILL",
    html: true,
    body: "<p>Rain.</p>",
  });
  scene.comments = [
    {
      id: "a",
      quote: "Rain",
      body: "Too wet?\n\nOr [[not]]?",
      author: "Nell",
      from: 0,
      resolved: false,
    },
  ];
  // Comments are private unless they are asked for.
  assert.ok(!fountain(p).includes("wet"));
  const back = outline(fromFountain(fountain(p, { comments: true })))[0].scene;
  assert.deepEqual(
    back.comments?.map((c) => c.body),
    ["Nell: Too wet? Or [[not] ]?"],
  );
  assert.equal(back.body, "<p>Rain.</p>");
  const hidden = fromFountain("INT. MILL\n\n/* INT. OLD\n\nGone. */\n\nRain.");
  assert.equal(outline(hidden).length, 1);
  assert.deepEqual(
    hidden.snippets.map((s) => s.body),
    ["INT. OLD\n\nGone."],
  );
});

test("hostile Fountain files are read and written in reasonable time", () => {
  const long = (part: string, size = 300_000) =>
    part.repeat(Math.ceil(size / part.length));
  const files = {
    notes: long("[["),
    "notes over an empty line": long("[[") + "\n\n]]",
    "closed notes": long("[[]]"),
    "many notes": long("A [[b]] c\n\n"),
    boneyard: long("/*"),
    "closed boneyard": long("/**/"),
    backslashes: long("\\") + "/*",
    "escaped marks": long("\\[["),
    stars: long("*"),
    "open emphasis": long("*a "),
    "mixed emphasis": long("**_*a"),
    parentheses: "A" + long("()"),
    "open parentheses": long("(") + long(")"),
    "names with parentheses": long("A (B)\nc\n\n"),
    lyrics: "NELL\n" + long("~a\nb\n"),
    directions: "NELL\n" + long("(a)\nb\n"),
    "held lines": "NELL\n" + long("a\n  \n"),
    speeches: long("NELL\nHi.\n\n"),
    spaces: long(" ") + "x",
    tabs: long("\t") + "x",
    "empty lines": long("\n") + "x",
    "lines of spaces": long("  \n") + "x",
    returns: long("\r"),
    "equals signs": long("=") + "x",
    "pound signs": long("#"),
    "scene numbers": "INT. A" + long(" #1"),
    "title page keys": long("Title: a\n"),
    "unknown keys": long("Kay: a\n") + "x",
    "one key per line": "Title: a\n\n" + long("Kay\n\n"),
    scenes: long("INT. A\n\n", 60_000),
    acts: long("# A\n\n", 30_000),
    capitals: long("A"),
    "one line": long("Ä b, "),
  };
  for (const [name, source] of Object.entries(files)) {
    // Processor time, so that a busy computer doesn't fail the test.
    const start = process.cpuUsage();
    const text = fountain(fromFountain(source));
    fromFountain(text);
    const took = process.cpuUsage(start).user / 1000;
    assert.ok(took < 8000, name + " took " + Math.round(took) + " ms");
    if (process.env.SHOW) console.log(Math.round(took) + " ms", name);
  }
});
