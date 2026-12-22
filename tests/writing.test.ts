import test from "node:test";
import assert from "node:assert/strict";
import {
  blank,
  mentions,
  newScene,
  outline,
  type Entry,
  type Project,
  type Scene,
} from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { choice, freshGame, line } from "../shared/game.ts";
import {
  countWords,
  decodeEntities,
  excerpt,
  htmlText,
  lowerText,
  sceneText,
  wordCount,
} from "../shared/text.ts";
import { sameFrame } from "../src/frame.ts";
import { measures } from "../src/scenes.ts";
import { NameMatcher, nameMatcher, wikiLinked } from "../src/names.ts";
import {
  compile,
  corpus,
  expand,
  fields,
  findIn,
  matchesIn,
  rename,
  renameFilter,
  renameOptions,
  replaceAll,
  replaceInHTML,
  replaceText,
  search,
  validate,
  wrapPhrases,
} from "../src/find.ts";
import {
  assess,
  contextWindow,
  estimateTokens,
  requestParts,
  scopeText,
} from "../src/tokens.ts";
import {
  daysLeft,
  pace,
  sessionWords,
  share,
  signed,
  todayWords,
} from "../src/wordGoals.ts";
import {
  mergeRevision,
  phrases,
  planRevision,
  splitBlocks,
} from "../src/revision.ts";

const entry = (
  title: string,
  aliases: string[] = [],
  extra: Partial<Entry> = {},
): Entry => ({
  id: "e-" + title.toLowerCase().replace(/\W+/g, "-"),
  title,
  category: "Characters",
  tags: [],
  aliases,
  body: "",
  always: false,
  manual: false,
  ...extra,
});

test("scene text and word counts agree for rich, Markdown and formatted text", () => {
  assert.equal(
    decodeEntities("Tom &amp; Jerry&nbsp;&#8212;&#x41;"),
    "Tom & Jerry\u00a0\u2014A",
  );
  assert.equal(decodeEntities("&unknown; &"), "&unknown; &");
  const rich = {
    html: true,
    body: "<p>After <em>the</em> st<strong>orm</strong></p><p>Mara&nbsp;waits.<br>Then &amp; now</p>",
  };
  assert.equal(
    htmlText(rich.body),
    "\nAfter the storm\n\nMara waits.\nThen & now\n",
  );
  assert.equal(wordCount(rich), 8);
  assert.equal(sceneText(rich), sceneText({ ...rich }));
  assert.equal(wordCount({ html: false, body: "One *two* three" }), 3);
  assert.equal(countWords("  "), 0);
  assert.equal(lowerText(rich).includes("mara waits"), true);
  assert.equal(excerpt({ html: true, body: "<p>A</p><p>B   c</p>" }), "A B c");
  // Pacing counts use the same helper.
  const p = blank();
  const s = outline(p)[0].scene;
  Object.assign(s, rich);
  assert.equal(measures(s, []).words, 8);
  // Tags never leak into text, including attributes that contain ">".
  assert.equal(htmlText('<a title="a>b">x</a>'), "x");
});

test("the shared name matcher finds the same entries as mentions()", () => {
  const entries = [
    entry("Mara Vale", ["Mara", "Scout"]),
    entry("Vale"),
    entry("Ann"),
    entry("Øya"),
    entry("R2-D2"),
    entry("'Tis Bell"),
    entry("Mr."),
    entry("   "),
  ];
  const texts = [
    "Mara Vale met the scout at dawn.",
    "Annual rains. Anna left.",
    "ann arrived, ANN left",
    "Islands of øya and Øyan",
    "R2-D2 beeps; R2-D22 does not",
    "It was 'tis bell that rang",
    "Ask Mr. Brown and mr.x",
    "Valerie",
    "",
  ];
  const m = new NameMatcher(entries);
  for (const text of texts) {
    const expected = entries
      .filter((e) => mentions(e, text))
      .map((e) => e.id)
      .sort();
    assert.deepEqual([...m.find(text)].sort(), expected, text);
  }
  assert.equal(m.count("Mara Vale and Mara").get("e-mara-vale"), 2);
  assert.equal(m.count("Mara Vale and Mara").get("e-vale"), 1);
  assert.deepEqual(
    m.ranges("Mara Vale sees Vale").map((r) => [r.start, r.end]),
    [
      [0, 9],
      [15, 19],
    ],
  );
  // The matcher is reused while names stay the same.
  assert.equal(nameMatcher(entries), nameMatcher([...entries]));
  assert.notEqual(nameMatcher(entries), nameMatcher([entry("Other")]));
  assert.deepEqual(
    wikiLinked(entries, "See [[scout]] here").map((e) => e.title),
    ["Mara Vale"],
  );
  assert.deepEqual(wikiLinked(entries, "No links"), []);
});

test("find options: match case, Unicode whole words and regular expressions", () => {
  const all = (q: string, o = {}) =>
    matchesIn("Ann, Anna, Annual ann Ånn Ann_x", compile(q, o)!).map(
      (m) => m[0],
    );
  assert.deepEqual(all("Ann"), ["Ann", "Ann", "Ann", "ann", "Ann"]);
  assert.deepEqual(all("Ann", { matchCase: true, wholeWord: true }), ["Ann"]);
  assert.deepEqual(all("ann", { wholeWord: true }), ["Ann", "ann"]);
  assert.deepEqual(all("Å\\w+", { regex: true }), ["Ånn"]);
  assert.equal(validate("a(", { regex: true }), "Invalid regular expression");
  assert.equal(validate("a(", {}), "");
  assert.equal(compile("", {}), null);
  // Empty matches are skipped instead of looping.
  assert.deepEqual(matchesIn("ab", compile("x*", { regex: true })!), []);
  const re = compile("(\\w+) (?<last>\\w+)", { regex: true })!;
  const m = matchesIn("Mara Vale", re)[0];
  assert.equal(expand("$<last>, $1 $$ $&", m, true), "Vale, Mara $ Mara Vale");
  assert.equal(expand("$1", m, false), "$1");
  assert.deepEqual(
    replaceText("cat cat cat", compile("cat")!, "dog", {}, (i) => i !== 1),
    { text: "dog cat dog", count: 2 },
  );
});

test("rich text replacement never touches tags and keeps formatting and links", () => {
  const html =
    '<p><a href="https://ann.example" title="Ann">Ann</a> and <em>An</em>na met <span data-codex="e1" class="reference" data-entry="e1">Ann</span>.</p><p>Tom &amp; Ann &lt;3</p>';
  const re = compile("Ann", { matchCase: true, wholeWord: true })!;
  assert.equal(findIn(html, true, re).length, 3);
  const out = replaceInHTML(html, re, "Anne & Co <x>");
  assert.equal(out.count, 3);
  assert.match(
    out.html,
    /href="https:\/\/ann\.example" title="Ann">Anne &amp; Co &lt;x&gt;<\/a>/,
  );
  assert.match(
    out.html,
    /data-codex="e1" class="reference" data-entry="e1">Anne &amp; Co &lt;x&gt;<\/span>/,
  );
  assert.match(out.html, /<em>An<\/em>na/);
  assert.match(out.html, /Tom &amp; Anne &amp; Co &lt;x&gt; &lt;3/);
  // A match that spans formatting keeps the formatting where it starts.
  const spanning = replaceInHTML(
    "<p><em>An</em>na</p>",
    compile("Anna")!,
    "Hanna",
  );
  assert.equal(spanning.html, "<p><em>Hanna</em></p>");
  // Matches never cross paragraphs or line breaks.
  assert.equal(
    findIn("<p>Mara</p><p>Vale</p>", true, compile("Mara Vale")!).length,
    0,
  );
  assert.equal(findIn("Mara<br>Vale", true, compile("Mara Vale")!).length, 0);
  assert.equal(
    findIn("<p>Tom &amp; Jerry</p>", true, compile("Tom & Jerry")!).length,
    1,
  );
  // Selecting one occurrence by its ordinal.
  assert.equal(
    replaceInHTML("<p>a a</p><p>a</p>", compile("a")!, "b", {}, (i) => i === 2)
      .html,
    "<p>a a</p><p>b</p>",
  );
});

function fixture() {
  const p: Project = blank();
  p.title = "Ann's book";
  const s = outline(p)[0].scene;
  s.title = "Ann arrives";
  s.html = true;
  s.body =
    '<p>Ann meets <span data-codex="e-ann" class="reference" data-entry="e-ann">Ann</span> at the Annual fair.</p>';
  s.summary = "Ann and Anna";
  s.beats = "Ann waits";
  p.acts[0].chapters[0].recap = "Ann left";
  const ann = entry("Ann", ["Annie"], {
    id: "e-ann",
    tags: ["Ann"],
    body: "Ann is brave.",
    voice: "Ann speaks softly",
    knowledge: [{ id: "k1", scene: s.id, body: "Ann knows" }],
    progression: [{ id: "g1", scene: s.id, body: "Ann grows" }],
    fields: [{ id: "f1", name: "Nick", value: "Ann" }],
    relations: [{ id: "r1", other: "e-bo", description: "Ann's friend" }],
  });
  const bo = entry("Bo", [], { id: "e-bo", body: "Friend of Ann" });
  p.entries.push(ann, bo);
  p.connections = [
    {
      id: "c1",
      source: "e-ann",
      target: "e-bo",
      kind: "friend",
      note: "Ann trusts Bo",
    },
  ];
  p.snippets.push({
    id: "n1",
    title: "Ann idea",
    body: "Ann again",
    pinned: false,
    date: "2026-01-01",
  });
  p.events = [
    { id: "v1", title: "Ann born", when: "1", scene: s.id, body: "Ann" },
  ];
  p.promises = [{ id: "pr1", title: "Ann's secret", setup: s.id, payoff: "" }];
  p.maps = [{ id: "m1", title: "Ann's island", image: "", pins: [] }];
  const l = line(s.id);
  l.speaker = "Ann";
  l.text = "I am Ann";
  l.translations = { fr: "Je suis Ann" };
  l.translatedFrom = { fr: "I am Ann" };
  const c = choice();
  c.text = "Ask Ann";
  l.choices = [c];
  p.game = { ...freshGame(), lines: [l] };
  return p;
}

test("project search covers scenes, planning, Codex, world, snippets and dialogue", () => {
  const p = fixture();
  const keys = new Set(
    fields(p).map((f) => f.key.replace(/:[^:]*-[^:]*$/, "")),
  );
  assert.ok(keys.size > 20);
  const found = search(corpus(p), "Ann", { matchCase: true, wholeWord: true });
  const where = new Set(
    found.matches.map(
      (m) => m.field.split(":")[0] + ":" + m.field.split(":").at(-1),
    ),
  );
  for (const k of [
    "project:title",
    "chapter:recap",
    "scene:title",
    "scene:summary",
    "scene:beats",
    "entry:title",
    "entry:0",
    "entry:voice",
    "entry:body",
    "entry:k1",
    "entry:g1",
    "entry:f1",
    "entry:r1",
    "connection:note",
    "snippet:title",
    "snippet:body",
    "event:title",
    "event:body",
    "promise:title",
    "map:title",
    "line:speaker",
    "line:text",
    "line:fr",
    "choice:text",
  ])
    assert.ok(where.has(k), k);
  // Whole words: Anna, Annual and Annie are not matches.
  assert.ok(found.matches.every((m) => m.text === "Ann"));
  const body = found.matches.filter(
    (m) => m.field.endsWith(":body") && m.kind === "Scenes",
  );
  assert.equal(body.length, 2);
  assert.equal(body[0].after.startsWith(" meets"), true);
});

test("replace selected matches, skip changed fields and undo-friendly copies", () => {
  const p = fixture();
  const s = outline(p)[0].scene;
  const found = search(corpus(p), "Ann", { matchCase: true, wholeWord: true });
  const pick = new Set(
    found.matches.filter((m) => m.kind === "Scenes").map((m) => m.id),
  );
  const copy = structuredClone(p);
  const r = replaceAll(
    copy,
    "Ann",
    { matchCase: true, wholeWord: true },
    "Anne",
    { selected: pick },
  );
  assert.equal(r.count, pick.size);
  const scene = outline(copy)[0].scene;
  assert.equal(scene.title, "Anne arrives");
  assert.match(
    scene.body,
    /data-codex="e-ann"[^>]*>Anne<\/span> at the Annual fair/,
  );
  assert.equal(copy.entries[0].body, "Ann is brave.");
  assert.equal(s.title, "Ann arrives", "the original project is unchanged");
  assert.ok(schema.safeParse(copy).success);
  // A field edited after the preview is skipped.
  const stale = structuredClone(p);
  outline(stale)[0].scene.summary = "Ann and Anna, edited";
  const expected = new Map(corpus(p).map((f) => [f.key, f.value]));
  const r2 = replaceAll(
    stale,
    "Ann",
    { wholeWord: true, matchCase: true },
    "Anne",
    { expected },
  );
  assert.equal(r2.skipped, 1);
  assert.equal(outline(stale)[0].scene.summary, "Ann and Anna, edited");
  // Translations replaced with their source stay current.
  const all = structuredClone(p);
  replaceAll(all, "Ann", { wholeWord: true, matchCase: true }, "Anne");
  const l = all.game!.lines[0];
  assert.equal(l.text, "I am Anne");
  assert.equal(l.translations.fr, "Je suis Anne");
  assert.equal(l.translatedFrom!.fr, "I am Anne");
  assert.equal(all.entries[0].aliases[0], "Annie");
  assert.ok(schema.safeParse(all).success);
});

test("renaming an entry replaces whole-word mentions everywhere else", () => {
  const p = fixture();
  const preview = search(
    corpus(p, renameFilter("e-ann")),
    "Ann",
    renameOptions,
  );
  assert.ok(preview.matches.every((m) => m.field !== "entry:e-ann:title"));
  const copy = structuredClone(p);
  const r = rename(copy, "e-ann", "Anne");
  assert.equal(r.count, preview.total);
  assert.equal(copy.entries[0].title, "Anne");
  assert.equal(copy.entries[1].body, "Friend of Anne");
  assert.equal(outline(copy)[0].scene.summary, "Anne and Anna");
  assert.equal(copy.connections![0].note, "Anne trusts Bo");
  // Only selected mentions change when some are unchecked.
  const some = structuredClone(p);
  const one = preview.matches.find((m) => m.field === "entry:e-bo:body")!;
  rename(some, "e-ann", "Anne", new Set([one.id]));
  assert.equal(some.entries[1].body, "Friend of Anne");
  assert.equal(outline(some)[0].scene.summary, "Ann and Anna");
});

test("token estimates break a request down and respect model windows", () => {
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens(9), 3);
  const p = fixture();
  const s = outline(p)[0].scene;
  const second = newScene();
  second.body = "Bo waits. ".repeat(100);
  second.summary = "Earlier";
  p.acts[0].chapters[0].scenes.push(second);
  p.chats.push({
    id: "c",
    title: "Chat",
    date: "",
    pinned: false,
    messages: Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? ("assistant" as const) : ("user" as const),
      content: "x".repeat(40),
    })),
  });
  p.entries.push(
    entry("Zed", [], {
      id: "e-zed",
      body: "z".repeat(400),
      always: true,
      category: "Lore",
    }),
  );
  const q = {
    scene: second.id,
    scope: "Scene",
    prompt: "What does Ann want?",
    extra: ["n1"],
    auto: true,
    chat: "c",
    previous: true,
  };
  const script = scopeText(p, q, (x) => x.body);
  assert.match(script, /Bo waits/);
  assert.doesNotMatch(script, /Ann meets/);
  assert.match(
    scopeText(p, { ...q, scope: "Chapter" }, (x) => x.body),
    /Ann meets/,
  );
  assert.equal(
    scopeText(p, { ...q, scope: "None" }, (x) => x.body),
    "",
  );
  assert.match(
    scopeText(
      p,
      { ...q, scope: "Full manuscript", scene: s.id, future: false },
      (x) => x.body,
    ),
    /Ann meets/,
  );
  const mentioned = new Set(
    new NameMatcher(p.entries).find(script + "\n" + q.prompt),
  );
  const r = requestParts(p, q, script, mentioned);
  assert.deepEqual(r.entries.map((e) => e.title).sort(), ["Ann", "Bo", "Zed"]);
  assert.equal(r.snippets.length, 1);
  const part = (label: string) => r.parts.find((x) => x.label === label)!;
  assert.equal(part("Chat history").tokens, estimateTokens(8 * 48));
  assert.equal(part("Scene").tokens, estimateTokens(script));
  assert.ok(part("Codex entries").tokens >= 100);
  assert.ok(part("Summaries").tokens > 0);
  assert.equal(
    r.total,
    r.parts.reduce((n, x) => n + x.tokens, 0),
  );
  // Characters off drops character entries unless explicitly referenced.
  const lore = requestParts(p, { ...q, characters: false }, script, mentioned);
  assert.deepEqual(
    lore.entries.map((e) => e.title),
    ["Zed"],
  );
  // Ollama limits match the server's own size check.
  assert.deepEqual(contextWindow("llama3", 16384), {
    tokens: 16384,
    limit: 11388,
    known: true,
  });
  assert.equal(contextWindow("Claude · Sonnet").known, true);
  assert.equal(contextWindow("ChatGPT · Codex").known, false);
  assert.equal(contextWindow("API · local").tokens, 128000);
  assert.equal(assess(12000, "llama3", 16384).over, true);
  assert.equal(assess(12000, "Claude · Sonnet").over, false);
  assert.equal(assess(12000, "").over, false);
});

test("goal arithmetic: today, progress share, deadlines and pace", () => {
  const log = [
    { day: "2026-12-18", words: 400 },
    { day: "2026-12-17", words: -20 },
  ];
  assert.equal(todayWords(log, "2026-12-18", 25), 425);
  assert.equal(todayWords(log, "2026-12-19"), 0);
  assert.equal(share(50, 200), 0.25);
  assert.equal(share(500, 200), 1);
  assert.equal(share(-5, 200), 0);
  assert.equal(share(5, 0), 0);
  assert.equal(daysLeft("2026-12-18", "2026-12-18"), 1);
  assert.equal(daysLeft("2026-12-18", "2026-12-31"), 14);
  assert.ok(Number.isNaN(daysLeft("2026-12-18", "soon")));
  assert.equal(pace({ total: 1000, today: "2026-12-18" }), null);
  assert.deepEqual(pace({ total: 1000, target: 900, today: "2026-12-18" }), {
    remaining: 0,
    days: 0,
    perDay: 0,
    overdue: false,
  });
  // 9,000 to go over 10 days, with 1,000 already written today.
  assert.deepEqual(
    pace({
      total: 11000,
      target: 20000,
      deadline: "2026-12-27",
      today: "2026-12-18",
      writtenToday: 1000,
    }),
    { remaining: 9000, days: 10, perDay: 1000, overdue: false },
  );
  assert.equal(
    pace({ total: 0, target: 10, deadline: "2026-12-01", today: "2026-12-18" })!
      .overdue,
    true,
  );
  assert.ok(
    Number.isNaN(pace({ total: 0, target: 10, today: "2026-12-18" })!.perDay),
  );
  assert.equal(sessionWords(1200, 1000), 200);
  assert.equal(sessionWords(900, 1000), -100);
  assert.equal(signed(0), "0");
  assert.equal(signed(-5), "\u22125");
  assert.equal(signed(7), "+7");
});

test("schema accepts scene targets and manuscript deadlines", () => {
  const p = blank();
  outline(p)[0].scene.target = 1500;
  p.totalTarget = 80000;
  p.deadline = "2027-03-01";
  assert.ok(schema.safeParse(p).success);
  p.deadline = "March";
  assert.equal(schema.safeParse(p).success, false);
  p.deadline = "";
  outline(p)[0].scene.target = -1;
  assert.equal(schema.safeParse(p).success, false);
});

test("a revision keeps unchanged paragraphs' markup and applies chosen changes", () => {
  const original =
    '<p style="text-align: center">Chapter one</p><p></p><p><span data-codex="e1" class="reference" data-entry="e1">Mara</span> lit the <mark>lamp</mark>.</p><p>She waited’s end.</p><p>Gone soon.</p>';
  const before = splitBlocks(original);
  assert.deepEqual(
    before.map((b) => b.text),
    ["Chapter one", "Mara lit the lamp.", "She waited's end.", "Gone soon."],
  );
  assert.match(
    before[0].html,
    /<p><\/p>$/,
    "empty paragraphs travel with a neighbour",
  );
  const revised =
    "<p>Chapter one</p><p>Mara lit the lamp.</p><p>She waited's end.</p><p>Mara left the lamp burning.</p>";
  const hunks = planRevision(before, splitBlocks(revised));
  assert.deepEqual(
    hunks.map((h) => h.changed),
    [false, true],
  );
  const accepted = mergeRevision(hunks, () => true, original);
  assert.ok(
    accepted.startsWith(
      '<p style="text-align: center">Chapter one</p><p></p><p><span data-codex="e1"',
    ),
  );
  assert.match(
    accepted,
    /She waited’s end\./,
    "typography differences keep the original",
  );
  assert.match(
    accepted,
    /<p><span data-codex="e1" class="reference" data-entry="e1">Mara<\/span> left the <mark>lamp<\/mark> burning\.<\/p>$/,
  );
  assert.doesNotMatch(accepted, /Gone soon/);
  const rejected = mergeRevision(hunks, () => false, original);
  assert.equal(rejected, original);
  assert.deepEqual(
    phrases(original).map((x) => x.text),
    ["Mara", "lamp"],
  );
  // Links are not nested inside existing links or highlights.
  assert.equal(
    wrapPhrases('<p><a href="x">Mara</a> Mara</p>', phrases(original)),
    '<p><a href="x">Mara</a> <span data-codex="e1" class="reference" data-entry="e1">Mara</span></p>',
  );
});

test("only edits outside scene text redraw the workspace frame", () => {
  const p = blank();
  p.acts[0].chapters[0].scenes.push(newScene());
  // The shape of an edit to one scene: everything else keeps its identity.
  const edit = (change: Partial<Scene>): Project => ({
    ...p,
    acts: p.acts.map((a) => ({
      ...a,
      chapters: a.chapters.map((c) => ({
        ...c,
        scenes: c.scenes.map((x, i) => (i ? x : { ...x, ...change })),
      })),
    })),
  });
  assert(sameFrame(p, p));
  assert(sameFrame(p, edit({ body: "The tide came in.", html: true })));
  assert(!sameFrame(p, edit({ title: "Harbour" })));
  assert(
    !sameFrame(
      p,
      edit({ tracking: { author: "", date: "", body: "", html: true } }),
    ),
  );
  assert(!sameFrame(p, { ...p, title: "Tides" }));
  assert(!sameFrame(p, { ...p, goal: 500 }));
  const fewer = structuredClone(p);
  fewer.acts[0].chapters[0].scenes.pop();
  assert(!sameFrame(p, fewer));
});
