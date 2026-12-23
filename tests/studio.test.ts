import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blank,
  id,
  newScene,
  outline,
  type Entry,
  type Project,
} from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { reconcile } from "../shared/merge.ts";
import { context } from "../server/ai.ts";
import { openStore } from "../server/storage.ts";
import { word } from "../server/word.ts";
import { fromWord } from "../server/read-word.ts";
import { importer } from "../server/imports/worker.ts";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  choice,
  line,
  advance,
  start,
  available,
  continuity,
  freshGame,
  parseBranches,
  dialogueCsv,
} from "../shared/game.ts";
const character = (): Entry => ({
  id: id(),
  title: "Mira",
  category: "Characters",
  always: false,
  manual: false,
  tags: [],
  aliases: [],
  body: "Keeper of the gate",
  shared: true,
});
test("linked universes share only published data and preserve separate progression and history", () => {
  const db = openStore(":memory:");
  try {
    const e = character(),
      p = blank();
    e.progression = [
      { id: id(), scene: outline(p)[0].scene.id, body: "Betrays Rowan" },
    ];
    p.entries.push(e, { ...character(), shared: false });
    db.save(1, p, "Snapshot");
    const second = db.create("Two", "main"),
      third = db.create("Three");
    const read = db.load(undefined, second)!;
    assert.equal(read.project.entries.length, 1);
    assert.equal(read.project.entries[0].progression, undefined);
    assert.equal(db.load(1, second), undefined);
    read.project.entries[0].title = "Mira II";
    db.save(read.rev, read.project, "Autosave", second);
    assert.equal(db.load()!.project.entries[0].title, "Mira II");
    assert.deepEqual(db.load()!.project.entries[0].progression, e.progression);
    assert.equal(db.load(undefined, third)!.project.entries.length, 0);
    assert.equal(db.history().length, 3);
  } finally {
    db.close();
  }
});
test("progression, cast, previous summary and future-scene exclusion", () => {
  const p = blank(),
    a = outline(p)[0].scene,
    b = newScene(),
    e = character();
  a.body = "Mira speaks";
  a.summary = "Lost the key";
  b.body = "Future scene";
  b.cast = [e.id];
  p.acts[0].chapters[0].scenes.push(b);
  e.progression = [{ id: id(), scene: b.id, body: "Betrays Rowan" }];
  p.entries = [e];
  const q = {
    scene: a.id,
    rev: 1,
    chat: "",
    prompt: "Help",
    model: "m",
    scope: "Outline + scene" as const,
    extra: [],
    auto: true,
    previous: true,
    future: false,
  };
  assert.doesNotMatch(JSON.stringify(context(p, q)), /Betrays|Future/);
  const then = context(p, { ...q, scene: b.id, scope: "Scene" });
  assert.match(JSON.stringify(then), /Betrays/);
  assert.match(JSON.stringify(then), /Lost the key/);
  assert.doesNotMatch(
    JSON.stringify(context(p, { ...q, characters: false })),
    /Keeper/,
  );
});
test("concurrent edits merge disjoint changes and flag overlapping text", () => {
  const p = blank();
  const s = outline(p)[0].scene;
  s.body = "<p>Alpha left. Zulu stayed.</p>";
  s.html = true;
  const a = structuredClone(p),
    b = structuredClone(p);
  outline(a)[0].scene.body = "<p>Beta left. Zulu stayed.</p>";
  outline(b)[0].scene.body = "<p>Alpha left. Tango stayed.</p>";
  b.author = "Writer";
  const next = reconcile(p, a, b);
  assert.equal(outline(next)[0].scene.body, "<p>Beta left. Tango stayed.</p>");
  assert.equal(next.author, "Writer");
  outline(b)[0].scene.body = "<p>Gamma left. Zulu stayed.</p>";
  assert.throws(() => reconcile(p, a, b), /Overlapping/);
});
test("Codex edit times merge independently without hiding conflicting edits", () => {
  const p = blank();
  p.entries.push(character());
  const a = structuredClone(p),
    b = structuredClone(p);
  a.entries[0].title = "Ren";
  a.entries[0].edited = "2026-01-02T00:00:00.000Z";
  b.entries[0].body = "Archivist";
  b.entries[0].edited = "2026-01-01T00:00:00.000Z";
  for (const merged of [reconcile(p, a, b), reconcile(p, b, a)]) {
    assert.deepEqual(merged.entries[0], { ...a.entries[0], body: "Archivist" });
  }
  b.entries[0].title = "Sol";
  assert.throws(() => reconcile(p, a, b), /Overlapping/);
});

test("undo reinserts deleted items in order while preserving later edits", () => {
  const before = blank();
  before.entries = Array.from({ length: 5 }, character);
  const after = structuredClone(before);
  after.entries = [after.entries[1], after.entries[4]];
  const now = structuredClone(after);
  now.entries[0].body = "Later edit";
  const restored = reconcile(after, before, now);
  assert.deepEqual(
    restored.entries.map((e) => e.id),
    before.entries.map((e) => e.id),
  );
  assert.equal(restored.entries[1].body, "Later edit");
});

test("Word title, chapter structure and script text round trip", async () => {
  const p = blank();
  p.title = "One";
  p.author = "Writer";
  p.acts[0].title = "Arrival";
  const r = outline(p)[0];
  r.chapter.title = "The gate";
  r.scene.title = "Dawn";
  r.scene.body = "Hello **friend**";
  r.chapter.scenes.push({ ...newScene(), body: "Γεια" });
  const result = await fromWord(await word(p));
  assert.equal(result.title, p.title);
  assert.equal(result.author, p.author);
  assert.equal(result.acts[0].title, "Arrival");
  assert.equal(outline(result).length, 2);
  assert.equal(
    outline(result)[0].scene.body,
    "<p>Hello <strong>friend</strong></p>",
  );
  assert.equal(outline(result)[1].scene.body, "<p>Γεια</p>");
});
/** Reads a Word file the way the server does, in a worker. */
async function importWord(
  file: Uint8Array,
  resourceLimits?: { maxOldGenerationSizeMb: number },
): Promise<Project> {
  const files = importer(resourceLimits && { resourceLimits });
  try {
    const found = await files.read(file, { type: "docx" });
    return JSON.parse(Buffer.from(found).toString()).project;
  } finally {
    await files.close();
  }
}
test("crafted Word files can't exhaust the server", async () => {
  const p = blank();
  p.title = "One";
  const parts = unzipSync(await word(p));
  // Pictures are skipped, so they don't count towards the limit.
  const illustrated = zipSync({
    ...parts,
    "word/media/image1.png": new Uint8Array(45_000_000),
  });
  assert.equal((await importWord(Buffer.from(illustrated))).title, "One");

  // The archive claims its 60 MB document has 10 bytes.
  const bomb = Buffer.from(
    zipSync({ ...parts, "word/document.xml": new Uint8Array(60_000_000) }),
  );
  let at = bomb.indexOf("PK\x01\x02", 0, "latin1");
  for (; at >= 0; at = bomb.indexOf("PK\x01\x02", at + 4, "latin1"))
    bomb.writeUInt32LE(10, at + 24);
  await assert.rejects(fromWord(bomb), { code: "ERR_BUFFER_TOO_LARGE" });
  await assert.rejects(importWord(bomb));

  // A small file that needs a lot of memory only ends its own worker.
  const body = strFromU8(parts["word/document.xml"]).replace(
    /<w:body>[^]*<\/w:body>/,
    "<w:body>" + "<w:p/>".repeat(500_000) + "</w:body>",
  );
  const dense = Buffer.from(
    zipSync({ ...parts, "word/document.xml": strToU8(body) }),
  );
  await assert.rejects(importWord(dense, { maxOldGenerationSizeMb: 48 }), {
    code: "ERR_WORKER_OUT_OF_MEMORY",
  });
  // The next import still works.
  assert.equal((await importWord(await word(p))).title, "One");
});
test("branches, quest prerequisites, relationship rewards, localization, validation and exports", () => {
  const p = blank(),
    g = (p.game = freshGame());
  const a = line(""),
    b = line(""),
    c = choice(),
    d = choice();
  g.lines.push(a, b);
  a.choices.push(c);
  b.choices.push(d);
  a.text = '=1,"two"';
  a.translations.el = "Καλημέρα";
  g.variables.push({
    id: "friend",
    kind: "Friendship",
    character: "",
    title: "Trust",
    initial: 0,
  });
  c.effects.push({ variable: "friend", op: "add", value: 2 });
  c.target = b.id;
  const q = {
    title: "Arrival",
    id: "arrive",
    objectives: "",
    requirements: "",
    rewards: "Badge",
    conditions: [],
    effects: [],
    dependencies: [],
  };
  g.quests.push(q, {
    ...q,
    id: "stay",
    dependencies: [q.id],
    effects: [{ op: "add", variable: "friend", value: 5 }],
  });
  c.quest = q.id;
  d.quest = "stay";
  d.conditions.push({ variable: "friend", op: ">=", value: 2 });
  assert(!available(g, start(g), d));
  const first = advance(g, start(g), c);
  assert(available(g, first, d));
  const last = advance(g, first, d);
  assert.equal(last.values.friend, 7);
  assert.equal(last.at, "");
  assert.deepEqual(last.done, ["arrive", "stay"]);
  assert.match(dialogueCsv(g), /Καλημέρα/);
  assert.match(dialogueCsv(g), /'=1,""two""/);
  assert.deepEqual(schema.parse(p).game, g);
  assert.deepEqual(continuity(p), []);
  assert.throws(() =>
    parseBranches(
      '[{"text":"Hello","consequence":"Wait","variable":"missing"}]',
      g,
    ),
  );
  assert.equal(
    parseBranches(
      '[{"text":"Hi","consequence":"Wave","variable":"friend","delta":3}]',
      g,
    )[0].effects[0].value,
    3,
  );
  g.quests[0].dependencies = ["stay"];
  assert.match(continuity(p).join(), /Circular/);
});
