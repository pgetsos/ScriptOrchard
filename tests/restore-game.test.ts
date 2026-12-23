import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import {
  gameChanges,
  looseEnds,
  projectAround,
} from "../shared/gameChanges.ts";
import { packGame, placeRecordings, readGame } from "../shared/gameFile.ts";
import { choice, freshGame, line } from "../shared/game.ts";
import { blank, type Game } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { sha256 } from "../shared/sha256.ts";
import { nasty, within } from "./hostileFiles.ts";
import { random, type Random } from "./random.ts";
import { build } from "./schema-walk.ts";

const wav = (n: number) => {
  const bytes = new Uint8Array(60 + n);
  bytes.set(strToU8("RIFF"));
  bytes.set(strToU8("WAVEfmt "), 8);
  bytes.set([16, 0, 0, 0, 1, 0, 1, 0], 16);
  bytes.set([16, 0], 34);
  bytes[50] = n;
  return bytes;
};
/** Recordings as the server keeps them, by reference. */
function shelf() {
  const kept = new Map<string, Uint8Array>();
  return {
    kept,
    add(bytes: Uint8Array) {
      const name = "media:" + crypto.randomUUID();
      kept.set(name, bytes);
      return name;
    },
    async read(name: string) {
      const bytes = kept.get(name);
      if (!bytes) throw Error("Missing media");
      return { bytes, mime: "audio/wav" };
    },
  };
}
type Shelf = ReturnType<typeof shelf>;
/** What the Game JSON button saves. */
async function exported(title: string, game: Game, from: Shelf) {
  const { json, files } = await packGame(title, game, from.read);
  return Object.keys(files).length
    ? zipSync(
        { "game.json": strToU8(json), ...files },
        { mtime: new Date(1980, 0, 1) },
      )
    : strToU8(json);
}
function restored(bytes: Uint8Array, to: Shelf) {
  const file = readGame(bytes);
  const stored = new Map(
    [...file.recordings].map(([name, x]) => [name, to.add(x.bytes)]),
  );
  return { file, game: placeRecordings(file.game, stored) };
}
/** A game with every field there is, and awkward text in all of them. */
function everyField(r: Random, media: Shelf) {
  let n = 0;
  const p = build({
    text(path, limited) {
      const own = "-" + ++n;
      if (/(^|\.)(id|dependsOn)$/.test(path)) return nasty(r, 3) + own;
      if (path.endsWith(".key") && limited) return "key_" + n;
      if (path === "language") return "en";
      if (path === "deadline") return "";
      if (path.endsWith("imageId")) return crypto.randomUUID();
      if (limited && path.endsWith("audio"))
        return r.chance(0.2) && media.kept.size
          ? r.pick([...media.kept.keys()])
          : media.add(wav(r.below(20)));
      if (limited && /portrait|cover$/.test(path)) return "media:12345678";
      if (path !== "title" && !path.startsWith("game")) return "x" + n;
      return r.chance(0.1) ? "" : nasty(r);
    },
    number: (path) =>
      r.pick(
        /\.(initial|value|from|until)$/.test(path)
          ? [0, -1, 7, 0.1, 1e21, 12.345]
          : path.startsWith("game")
            ? [0, 1, 2.5]
            : [1],
      ),
    boolean: () => r.chance(0.5),
    many: (path) =>
      path.startsWith("game") && !path.endsWith(".any") ? r.below(4) : 1,
    keep: () => r.chance(0.8),
    pick: r.pick,
  });
  p.game ??= freshGame();
  return p;
}
/** The same data with its keys in another order, as an edit can leave them. */
function shuffled<T>(value: T, r: Random): T {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((x) => shuffled(x, r)) as T;
  const parts = Object.entries(value).map(([k, v]) => [k, shuffled(v, r)]);
  for (let i = parts.length - 1; i > 0; i--) {
    const j = r.below(i + 1);
    [parts[i], parts[j]] = [parts[j], parts[i]];
  }
  return Object.fromEntries(parts);
}

test("A restored game gives the same file again, byte for byte", async () => {
  const used = new Set<string>();
  let recordings = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed);
    const [first, second] = [shelf(), shelf()];
    const p = everyField(r, first);
    const sample = schema.safeParse(p);
    assert.ok(sample.success, String(sample.error).slice(0, 500));
    const g = p.game!;
    const file = await exported(p.title, g, first);
    const back = restored(file, second);
    assert.deepEqual(back.file.lost, []);
    assert.deepEqual(back.file.silent, []);
    recordings += back.file.recordings.size;
    const project = projectAround(back.file.title, back.game);
    const checked = schema.safeParse(JSON.parse(JSON.stringify(project)));
    assert.ok(checked.success, String(checked.error));
    const game = shuffled(checked.data.game!, r);
    const title = p.title.trim() ? project.title : p.title;
    assert.deepEqual(await exported(title, game, second), file, "Game " + seed);
    // The writer reads that nothing changes.
    const { parts, moved } = gameChanges(g, back.game);
    assert.deepEqual([parts, moved], [[], false]);
    assert.deepEqual(looseEnds(project, back.game).renamed, []);
    for (const l of g.lines) for (const key of Object.keys(l)) used.add(key);
    for (const key of Object.keys(g)) used.add(key);
  }
  assert.ok(recordings > 300);
  for (const key of "quests schedule scenarios speakers trigger sequence cue animation audio takes translations approvals translatedFrom requirements position".split(
    " ",
  ))
    assert.ok(used.has(key), key + " was never tested");
});

test("Another recording under the same name is another revision", async () => {
  const media = shelf();
  const g = freshGame();
  g.lines = [{ ...line(""), id: "a", audio: media.add(wav(1)) }];
  const read = async (game: Game) =>
    JSON.parse((await packGame("T", game, media.read)).json).revision;
  const one = await read(g);
  g.lines[0].audio = media.add(wav(1));
  assert.equal(await read(g), one, "the same sound in another file");
  g.lines[0].audio = media.add(wav(2));
  assert.notEqual(await read(g), one);
});

function story() {
  const g = freshGame();
  g.lines = [
    {
      ...line("s1"),
      id: "a",
      speaker: "Mira",
      character: "mira",
      text: "Hello",
      choices: [{ ...choice(), id: "c", text: "Hi" }],
    },
    { ...line("s1"), id: "b", speaker: "Ivo", text: "Goodbye" },
  ];
  g.variables = [
    { id: "v", title: "Coins", kind: "Item", initial: 1, character: "" },
  ];
  return g;
}
test("The summary names what changes, and what the project lacks", () => {
  const [before, after] = [story(), story()];
  after.lines[0].choices[0].text = "Hey";
  after.lines[1].id = "new";
  after.variables = [];
  const { parts } = gameChanges(before, after);
  assert.deepEqual(parts, [
    {
      name: "Lines",
      added: ["Ivo · Goodbye"],
      changed: ["Mira · Hello"],
      removed: ["Ivo · Goodbye"],
    },
    { name: "Variables", added: [], changed: [], removed: ["Coins"] },
  ]);
  const turned = story();
  turned.lines.reverse();
  assert.deepEqual(gameChanges(before, turned).parts, []);
  assert.equal(gameChanges(before, turned).moved, true);
  const p = blank();
  assert.deepEqual(looseEnds(p, before), {
    scenes: ["Mira · Hello", "Ivo · Goodbye"],
    characters: ["Mira · Hello"],
    renamed: [],
  });
  const made = projectAround("T", before);
  assert.deepEqual(looseEnds(made, before), {
    scenes: [],
    characters: [],
    renamed: [],
  });
  made.entries[0].title = "Mira Vance";
  assert.deepEqual(looseEnds(made, before).renamed, [
    "Mira becomes Mira Vance",
  ]);
  // One id for a scene and a character can't be used twice.
  before.lines[0].character = "s1";
  assert.equal(projectAround("T", before).entries.length, 0);
});

const { json } = await packGame("T", story(), shelf().read);
const file = (change: (raw: any) => void) => {
  const raw = JSON.parse(json);
  change(raw);
  return strToU8(JSON.stringify(raw));
};
test("A file from a newer version says what would be lost", () => {
  const newer = readGame(
    file((raw) => {
      raw.version = 2;
      raw.weather = "rain";
      raw.lines[0].cameraMood = "dark";
      raw.lines[1].cameraMood = "light";
    }),
  );
  assert.deepEqual(newer.lost, [
    "camera mood in 2 lines of dialogue",
    "weather",
  ]);
  assert.throws(
    () =>
      readGame(
        file((raw) => {
          raw.version = 2;
          raw.lines[0].text = { en: "Hello" };
        }),
      ),
    /newer version/,
  );
});
test("Recordings that are missing or no sound are named", () => {
  const raw = (g: any) => {
    g.lines[0].audio = "vo/a.default.wav";
    g.lines[1].audio = "vo/../../secret.wav";
    g.lines[1].takes = { el: { audio: "vo/b.el.wav" } };
  };
  const alone = readGame(file(raw));
  assert.deepEqual(alone.silent, [
    "Mira · Hello",
    "Ivo · Goodbye",
    "Ivo · Goodbye (el)",
  ]);
  assert.equal(JSON.stringify(alone.game).includes("audio"), false);
  // Somebody unpacked the ZIP, looked at it and packed the folder.
  const zip = readGame(
    zipSync({
      "__MACOSX/export/._game.json": strToU8("x"),
      "export/game.json": file(raw),
      "export/vo/a.default.wav": wav(3),
      "export/vo/b.el.wav": strToU8("not a sound"),
      "export/vo/unused.default.wav": wav(4),
    }),
  );
  assert.deepEqual(zip.silent, ["Ivo · Goodbye", "Ivo · Goodbye (el)"]);
  assert.deepEqual(
    [...zip.recordings.values()].map((x) => x.path),
    ["vo/a.default.wav"],
  );
});
test("Files that are no game, damaged or without end are refused in time", () => {
  const refuse = (bytes: Uint8Array, reason: RegExp) =>
    within(4000, String(reason), () =>
      assert.throws(() => readGame(bytes), reason),
    );
  refuse(strToU8(""), /not a game file/);
  refuse(strToU8("null"), /not a game file/);
  refuse(strToU8("[]"), /not a game file/);
  refuse(strToU8("<html>"), /not a game file/);
  refuse(strToU8('{"lines":[1]}'), /not a game file/);
  refuse(strToU8('{"lines":[1],"variables":[],"quests":[]}'), /lines → 0/);
  refuse(strToU8("[".repeat(5_000_000)), /not a game file/);
  refuse(strToU8(JSON.stringify(blank())), /whole project/);
  refuse(Uint8Array.of(0xff, 0xfe, 0x7b), /damaged/);
  refuse(
    file((raw) => (raw.lines[1].id = "a")),
    /Duplicate/,
  );
  refuse(
    file((raw) => (raw.lines[0].text = 5)),
    /lines → 0 → text/,
  );
  refuse(zipSync({ "other.json": strToU8("{}") }), /not a game file/);
  refuse(
    zipSync({ "game.json": new Uint8Array(33 * 1024 * 1024) }),
    /larger than 32 MiB/,
  );
  const deep = file((raw) => (raw.lines[0].extra = 1));
  const nested = strToU8(
    new TextDecoder()
      .decode(deep)
      .replace('"extra":1', '"extra":' + "[".repeat(1e5) + "]".repeat(1e5)),
  );
  within(4000, "nested", () => {
    assert.deepEqual(readGame(nested).lost, ["extra in 1 line of dialogue"]);
  });
  // A byte order mark, as Windows programs add.
  assert.equal(
    readGame(strToU8("\ufeff" + new TextDecoder().decode(file(() => {})))).game
      .lines.length,
    2,
  );
});
test("The checksum is the same as that of the server", () => {
  const r = random(3);
  for (let size = 0; size < 300; size++) {
    const bytes = Uint8Array.from({ length: size }, () => r.below(256));
    assert.equal(
      sha256(bytes),
      createHash("sha256").update(bytes).digest("hex"),
    );
  }
});
