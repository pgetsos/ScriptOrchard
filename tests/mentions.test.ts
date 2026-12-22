import { test } from "node:test";
import assert from "node:assert/strict";
import { foldCase, mentioned } from "../shared/mentions.ts";
import { blank, mentions, type Entry } from "../shared/model.ts";
import { context } from "../server/ai.ts";

const entry = (id: string, title: string, aliases: string[] = []): Entry => ({
  id,
  title,
  aliases,
  category: "Characters",
  body: "",
  tags: [],
  manual: false,
  always: false,
});
/** How names were matched when each had its own pattern. */
const pattern = (e: Pick<Entry, "title" | "aliases">, body: string) =>
  [e.title, ...e.aliases].some(
    (s) =>
      s.trim() &&
      new RegExp(
        "(?<![\\p{L}\\p{N}])" +
          s.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&") +
          "(?![\\p{L}\\p{N}])",
        "iu",
      ).test(body),
  );
let seed = 5;
const next = (n: number) =>
  ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
const some = (list: string[], most: number) => {
  let text = "";
  for (let n = next(most) + 1; n; n--) text += list[next(list.length)];
  return text;
};

test("a text names the same entries as with one pattern for each name", () => {
  const letters = [
    ..."aAbsSkKiIıİſKßẞ1٣ς σΣοΟόΌπμµάΆ你好 -.’'(*[]\\^+? \n\t",
    " ",
    " ",
    "\u0301",
    "\u0345",
    "😀",
    "\ud83d",
    "\ude00",
    "\u1fd3",
    "\u0390",
  ];
  const words =
    "Mara mara MARA Vale vale the The Salt House salt Μαρία ΜΑΡΊΑ Μαρια Θράσος ΘΡΆΣΟΣ θράσοσ O'Neil o’neil St. Dr 7 No.7 !kung [X] 小明 - , . ’s"
      .split(" ")
      .flatMap((x) => [x, x + " ", " " + x, x + " "]);
  let hits = 0;
  for (const list of [letters, words])
    for (let i = 0; i < 1500; i++) {
      const size = list === words ? 3 : 4;
      const entries = Array.from({ length: 5 }, (_, k) =>
        entry(String(k), some(list, size), [some(list, size), some(list, 2)]),
      );
      const text = some(list, 24);
      const expected = entries.filter((e) => pattern(e, text)).map((e) => e.id);
      hits += expected.length;
      const found = mentioned(entries, text);
      assert.deepEqual(
        entries.map((e) => e.id).filter((id) => found.has(id)),
        expected,
        JSON.stringify({ entries, text }),
      );
    }
  assert.ok(hits > 1500);
});

test("letters are compared without case exactly as patterns compare them", () => {
  const kept = (c: string) => /[\p{L}\p{N}]/iu.test(c);
  for (let code = 1; code < 0x1ffff; code++) {
    if (code >= 0xd800 && code < 0xe000) continue;
    const c = String.fromCodePoint(code),
      folded = foldCase(c);
    if (folded === c && c.toUpperCase() === c && c.toLowerCase() === c)
      continue;
    const same = RegExp("^\\u{" + code.toString(16) + "}$", "iu");
    assert.ok(same.test(folded), c + " became " + folded);
    assert.equal(/[\p{L}\p{N}]/u.test(folded), kept(c), c);
    for (const other of [
      c.toUpperCase(),
      c.toLowerCase(),
      c.toUpperCase().toLowerCase(),
    ])
      if ([...other].length === 1)
        assert.equal(foldCase(other) === folded, same.test(other), c + other);
  }
});

test("names are found by whole words, in any case, and may overlap", () => {
  const entries = [
    entry("mara", "Mara", ["The Keeper"]),
    entry("vale", "Mara Vale"),
    entry("house", "Vale House"),
    entry("maria", "Μαρία"),
    entry("thrasos", "ΘΡΆΣΟΣ"),
    entry("blank", " ", [""]),
  ];
  const ids = (text: string) => [...mentioned(entries, text)].sort();
  assert.deepEqual(ids("MARA VALE HOUSE stood."), ["house", "mara", "vale"]);
  assert.deepEqual(ids("Marasmus, Kmara and Mara2."), []);
  assert.deepEqual(ids("the keeper’s coat"), ["mara"]);
  // An accent is part of a name.
  assert.deepEqual(ids("Η Μαρια και ο Θράσος."), ["thrasos"]);
  assert.deepEqual(ids("ΜΑΡΊΑ"), ["maria"]);
  assert.equal(mentions(entries[1], "Then Mara Vale left."), true);
  // A renamed entry is found by its new name.
  entries[0].title = "Leo";
  assert.deepEqual(ids("Leo and Mara."), ["mara"]);
});

test("a long manuscript with a large Codex is read in one pass", () => {
  const p = blank();
  const word = (n: number) =>
    "x" + n.toString(26).replace(/\d/g, (d) => "qrstuvwxyz"[+d]);
  p.entries = Array.from({ length: 500 }, (_, i) =>
    entry("e" + i, "Name " + word(i), [word(i + 900), "Of " + word(i + 1900)]),
  );
  const scene = p.acts[0].chapters[0].scenes[0];
  scene.body = Array.from({ length: 120_000 }, (_, i) =>
    i % 400 ? word(next(800)) : p.entries[(i / 400) % 250].aliases[0],
  ).join(" ");
  const start = process.cpuUsage();
  const { sources } = context(p, {
    rev: 1,
    scene: scene.id,
    chat: "",
    model: "",
    prompt: "Hello",
    scope: "Full manuscript",
    extra: [],
    auto: true,
  });
  const { user, system } = process.cpuUsage(start);
  assert.equal(sources.length, 250);
  assert.ok((user + system) / 1000 < 1500);
});
