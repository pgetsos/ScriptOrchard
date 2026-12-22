import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { freshGame, line } from "../shared/game.ts";
import { audioKind, godotPlays, withVoiceFiles } from "../shared/voice.ts";
import type { Line } from "../shared/model.ts";
// The bridge modules are plain JavaScript, outside the type check.
const { syncGame, exchangeStoryboard } = await import(
  String("../sync-game.mjs")
);

const wav = (tail: string) =>
  new Uint8Array(Buffer.from("RIFF\0\0\0\0WAVEfmt " + tail));
const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const ref = (key: string) => "media:" + key.padEnd(32, "0");
function project(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "nw-godot-")));
  writeFileSync(join(root, "project.godot"), "config_version=5");
  const before = process.env.SCRIPT_ORCHARD_GODOT_DIR;
  process.env.SCRIPT_ORCHARD_GODOT_DIR = root;
  t.after(() => {
    if (before === undefined) delete process.env.SCRIPT_ORCHARD_GODOT_DIR;
    else process.env.SCRIPT_ORCHARD_GODOT_DIR = before;
    rmSync(root, { recursive: true, force: true });
  });
  const dir = join(root, "script_orchard_generated");
  return { root, dir, vo: join(dir, "vo") };
}
const spoken = (id: string, audio: string, text = "Hello"): Line => ({
  ...line("s"),
  id,
  speaker: "Mira",
  text,
  audio,
});
const story = (...lines: Line[]) => ({
  title: "Demo",
  game: { ...freshGame(), lines },
});
const media = (files: Record<string, Uint8Array>) => async (value: string) => {
  if (!files[value]) throw Error("Connection lost");
  return { bytes: files[value], mime: "audio/wav" };
};
const game = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
/** Every file below the folder with its content, except the import cache. */
const content = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .sort()
      .map((path) => [path, readFileSync(path, "latin1")]),
  );

test("a failed download keeps every file of the last sync", async (t) => {
  const { dir, vo } = project(t);
  const files = { [ref("a")]: wav("one"), [ref("b")]: wav("two") };
  const first = story(spoken("a", ref("a")), spoken("b", ref("b"), "Good day"));
  const done = await syncGame(first, 1, media(files));
  assert.equal(done.recordings, 2);
  assert.deepEqual(readdirSync(vo).sort(), ["a.default.wav", "b.default.wav"]);
  const before = content(dir);

  const next = structuredClone(first);
  next.game.lines[0].text = "Changed";
  await assert.rejects(
    syncGame(next, 2, media({ [ref("a")]: wav("one") })),
    (e: Error & { code?: string }) => {
      assert.equal(e.code, "GAME_INVALID");
      assert.match(e.message, /Not synced/);
      assert.match(e.message, /Mira · “Good day”/);
      return true;
    },
  );
  assert.deepEqual(content(dir), before);
  // A page served in place of the file, or an empty one, is not a recording.
  for (const bytes of [Buffer.from("<html>Sign in</html>"), new Uint8Array()])
    await assert.rejects(
      syncGame(next, 2, async () => ({ bytes, mime: "text/html" })),
      /recordings could not be read/,
    );
  assert.deepEqual(content(dir), before);
  await syncGame(next, 2, media(files));
  assert.equal(game(dir).lines[0].text, "Changed");
  assert.equal(game(dir).revision, 2);
});

test("recordings no longer used are removed, other files stay", async (t) => {
  const { dir, vo } = project(t);
  const files = {
    [ref("a")]: wav("one"),
    [ref("b")]: wav("two"),
    [ref("c")]: wav("three"),
  };
  await syncGame(
    story(spoken("a", ref("a")), spoken("b", ref("b")), spoken("c", ref("c"))),
    1,
    media(files),
  );
  writeFileSync(join(vo, "mine.default.wav"), "recorded by hand");
  writeFileSync(join(vo, "c.default.wav"), "mastered in the studio");
  const result = await syncGame(story(spoken("a", ref("a"))), 2, media(files));
  assert.deepEqual(readdirSync(vo).sort(), [
    "a.default.wav",
    "c.default.wav",
    "mine.default.wav",
  ]);
  assert.equal(result.kept, 1);
  assert.deepEqual(
    readdirSync(dir).filter((name) => /^\.sync-[0-9a-f]|lock/.test(name)),
    [],
  );
});

test("an export from before the manifest is recognised", async (t) => {
  const { dir, vo } = project(t);
  mkdirSync(vo, { recursive: true });
  writeFileSync(join(vo, "a_b.default.wav"), "old name");
  writeFileSync(join(vo, "gone.fr-CA.ogg"), "old take");
  writeFileSync(join(vo, "other.default.wav"), "not in the export");
  writeFileSync(
    join(dir, "game.json"),
    JSON.stringify({
      version: 1,
      lines: [
        { id: "a.b", audio: "vo/a_b.default.wav" },
        { id: "gone", takes: { "fr-CA": { audio: "vo/gone.fr-CA.ogg" } } },
        { id: "bad", audio: "vo/../../project.godot" },
      ],
    }),
  );
  await syncGame(
    story(spoken("a.b", ref("a"))),
    1,
    media({ [ref("a")]: wav("new") }),
  );
  const names = readdirSync(vo).sort();
  assert.equal(names.length, 2);
  assert(names.includes("other.default.wav"));
  assert(game(dir).lines[0].audio.startsWith("vo/a_b-"));
  assert(existsSync(join(dir, game(dir).lines[0].audio)));
  assert(existsSync(join(dir, "../project.godot")));
});

test("a linked folder is refused and nothing outside is deleted", async (t) => {
  const { root, dir, vo } = project(t);
  const outside = realpathSync.native(mkdtempSync(join(tmpdir(), "nw-out-")));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, "a.default.wav"), "precious");
  mkdirSync(dir);
  // A junction needs no special rights on Windows.
  symlinkSync(outside, vo, "junction");
  writeFileSync(
    join(dir, "game.json"),
    JSON.stringify({ lines: [{ id: "a", audio: "vo/a.default.wav" }] }),
  );
  const empty = story({ ...line("s"), id: "b", text: "No voice" });
  await assert.rejects(syncGame(empty, 1, media({})), /vo .*is a link/);
  assert.equal(
    readFileSync(join(outside, "a.default.wav"), "utf8"),
    "precious",
  );
  unlinkSync(vo);
  rmSync(dir, { recursive: true });
  symlinkSync(outside, dir, "junction");
  await assert.rejects(syncGame(empty, 1, media({})), /is a link/);
  await assert.rejects(exchangeStoryboard(null), /is a link/);
  assert.deepEqual(readdirSync(outside), ["a.default.wav"]);
  assert(existsSync(join(root, "project.godot")));
});

test("each recording gets its own stable file name", async () => {
  const ids = ["a.b", "a_b", "Ab", "ab", "con", "é", "è", "x".repeat(90)];
  const lines = ids.map((id) =>
    spoken(id, ref(id.replace(/\W|_/g, "") + ids.indexOf(id))),
  );
  lines[3].takes = Object.fromEntries(
    ["pt-BR", "pt-br", "pt_BR", "default", "../x"].map((code, i) => [
      code,
      { audio: ref("t" + i) },
    ]),
  );
  const read = async () => ({ bytes: wav("x"), mime: "audio/wav" });
  const out = await withVoiceFiles(story(...lines).game, read);
  const paths = Object.keys(out.files);
  assert.equal(paths.length, ids.length + 5);
  assert.equal(new Set(paths.map((p) => p.toLowerCase())).size, paths.length);
  for (const path of paths) assert.match(path, /^vo\/[\w-]+\.[\w-]+\.wav$/);
  // Ordinary IDs and language codes keep the names of earlier exports.
  assert(paths.includes("vo/ab.default.wav"));
  assert(paths.includes("vo/ab.pt-BR.wav"));
  assert(!paths.some((p) => p.startsWith("vo/con.")));
  // A name does not depend on the other lines.
  for (const l of lines) {
    const alone = await withVoiceFiles(story(l).game, read);
    const all = out.game.lines.find((x) => x.id === l.id)!;
    assert.equal(alone.game.lines[0].audio, all.audio);
  }
});

test("recordings Godot cannot play keep their real type", async (t) => {
  const { dir } = project(t);
  const opus = new Uint8Array(
    Buffer.from("OggS" + "\0".repeat(24) + "OpusHead"),
  );
  assert.equal(audioKind(opus), "opus");
  assert.equal(godotPlays(opus), false);
  const result = await syncGame(
    story(
      spoken("a", ref("a"), "Browser take"),
      spoken("b", ref("b")),
      spoken(
        "c",
        "data:audio/webm;base64," + Buffer.from(webm).toString("base64"),
      ),
    ),
    1,
    media({ [ref("a")]: webm, [ref("b")]: opus }),
  );
  const audio = game(dir).lines.map((l: Line) => l.audio);
  assert.deepEqual(audio, [
    "vo/a.default.webm",
    "vo/b.default.opus",
    "vo/c.default.webm",
  ]);
  assert.equal(result.unplayableCount, 3);
  assert.match(result.unplayable[0].label, /Mira · “Browser take”/);
});

test("studio WAV files get the label Godot reads, without losing sound", async () => {
  // 24-bit stereo PCM behind a note, labelled "extensible".
  const file = (plain: number, channels = 2) => {
    const b = Buffer.alloc(12 + 12 + 48 + 8 + 6, 7);
    b.write("RIFF", 0);
    b.write("WAVEJUNK", 8);
    b.writeUInt32LE(3, 16);
    b.write("fmt ", 24);
    b.writeUInt32LE(40, 28);
    b.writeUInt16LE(0xfffe, 32);
    b.writeUInt16LE(channels, 34);
    b.writeUInt16LE(24, 46);
    b.writeUInt16LE(plain, 56);
    return new Uint8Array(b);
  };
  const read = async (value: string) => ({
    bytes: file(Number(value.at(-1)), value.includes("wide") ? 6 : 2),
    mime: "audio/wav",
  });
  const out = await withVoiceFiles(
    story(spoken("a", "pcm1"), spoken("b", "alaw6"), spoken("c", "wide1")).game,
    read,
  );
  const [plain] = Object.values(out.files);
  const expected = file(1);
  expected.set([1, 0], 32);
  assert.deepEqual(plain, expected);
  assert.deepEqual(
    out.unplayable.map((p) => p.line),
    ["b", "c"],
  );
});

test("a left-over lock expires, one in use does not", async (t) => {
  const { dir } = project(t);
  mkdirSync(dir);
  const book = { version: 1, shots: [{ uid: "one", text: "Hello" }] };
  const file = join(dir, "storyboard.json"),
    lock = file + ".lock";
  const write = async () => {
    const { token } = await exchangeStoryboard(null);
    return exchangeStoryboard({ book, token });
  };
  // A crash of an earlier version left an empty file.
  writeFileSync(lock, "");
  await assert.rejects(write(), /Another sync/);
  const old = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(lock, old, old);
  assert((await write()).token);
  assert(!existsSync(lock));
  // The owner on this computer is gone.
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const owner = (fields: object) =>
    JSON.stringify({ host: hostname(), time: Date.now(), id: "x", ...fields });
  writeFileSync(lock, owner({ pid: gone }));
  assert((await write()).token);
  // A running owner keeps it.
  writeFileSync(lock, owner({ pid: process.ppid }));
  await assert.rejects(write(), /Another sync/);
  assert(existsSync(lock));
  writeFileSync(lock, owner({ pid: process.ppid, time: +old - 6e5 }));
  assert((await write()).token);
  assert(!existsSync(lock));
  // Only one of two simultaneous writers can hold it.
  const both = await Promise.allSettled([write(), write()]);
  assert(both.some((r) => r.status === "fulfilled" && r.value.token));
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), book);
  assert.deepEqual(
    readdirSync(dir).filter((n) => !/^storyboard\.json(\.previous)?$/.test(n)),
    [],
  );
});
