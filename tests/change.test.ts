import { test } from "node:test";
import assert from "node:assert/strict";
import { change } from "../shared/change.ts";
import { updateCast } from "../shared/conversations.ts";
import { outline, type Project } from "../shared/model.ts";
import { copy, same, share } from "../shared/patch.ts";
import { random, randomEdit, sampleBook } from "./random.ts";

/** Fails on any change to what others still show. */
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}

test("a change gives what changing a full copy gives", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    const base = freeze(sampleBook(r));
    const whole = structuredClone(base);
    let next = base;
    for (let i = 0; i < 4; i++) {
      const n = r.below(1e9);
      // New ids are random, so both sides get the same edited copy.
      const edited = copy(next) as Project;
      randomEdit(edited, random(n));
      const recipe = (p: Project) => {
        for (const key of new Set([...Object.keys(p), ...Object.keys(edited)]))
          if (!(key in edited)) delete (p as any)[key];
          else if (!same((p as any)[key], (edited as any)[key]))
            (p as any)[key] = copy((edited as any)[key]);
      };
      recipe(whole);
      updateCast(whole);
      const before = next;
      next = freeze(change(before, recipe));
      assert.ok(same(next, whole), "seed " + seed);
      // Stored text must not depend on how the draft was opened.
      assert.deepEqual(JSON.parse(JSON.stringify(next)), whole);
      // Everything that is the same is still the same object.
      const shared = share(before, copy(next)) as Project;
      for (const key of Object.keys(shared) as (keyof Project)[])
        assert.equal(
          next[key] === before[key],
          shared[key] === before[key],
          "seed " + seed + " " + key,
        );
    }
  }
});

test("only the changed path is new", () => {
  const base = freeze(sampleBook(random(3)));
  const line = base.game!.lines[1].id;
  const next = change(base, (p) => {
    p.game!.lines.find((l) => l.id === line)!.text = "New";
  });
  assert.equal(next.game!.lines[1].text, "New");
  assert.equal(next.game!.lines[0], base.game!.lines[0]);
  assert.equal(next.game!.lines[1].choices, base.game!.lines[1].choices);
  assert.equal(next.game!.quests, base.game!.quests);
  assert.equal(next.acts, base.acts);
  assert.equal(next.entries, base.entries);

  // Nothing really changed, so nothing is new and nothing needs saving.
  assert.equal(
    change(base, (p) => {
      p.title = String(base.title);
      p.entries = p.entries.map((e) => ({ ...e }));
      p.game!.lines.reverse().reverse();
      outline(p)[0].scene.body += "";
    }),
    base,
  );
  assert.notEqual(
    change(base, (p) => (p.goal = undefined)),
    base,
  );

  // Moving an item keeps the others, and itself.
  const moved = change(base, (p) => p.entries.push(p.entries.shift()!));
  assert.equal(moved.entries.at(-1), base.entries[0]);
  assert.equal(moved.entries[0], base.entries[1]);
});

test("parts can be replaced, removed, added and cloned in a draft", () => {
  const base = freeze(sampleBook(random(4)));
  const next = change(base, (p) => {
    const clone = structuredClone(p.game!.lines[0]);
    p.game!.lines.push({ ...clone, id: crypto.randomUUID() });
    p.game = { ...p.game!, quests: [] };
    delete p.trash;
    p.snippets = [];
    p.goal = 500;
    Object.assign(p, { author: "Someone" });
  });
  assert.equal(next.game!.lines.length, base.game!.lines.length + 1);
  assert.deepEqual(next.game!.quests, []);
  assert.equal("trash" in next, false);
  assert.deepEqual(
    [next.snippets, next.goal, next.author],
    [[], 500, "Someone"],
  );
  const without = change(base, (p) => delete p.game);
  assert.equal(without.game, undefined);
  assert.equal(without.acts, base.acts);
});

test("lines follow the name of their character", () => {
  const base = sampleBook(random(5));
  const [entry] = base.entries,
    [line] = base.game!.lines;
  line.character = entry.id;
  line.speaker = entry.title;
  freeze(base);
  const next = change(base, (p) => (p.entries[0].title = "Renamed"));
  assert.equal(next.game!.lines[0].speaker, "Renamed");
  assert.equal(next.game!.lines[1], base.game!.lines[1]);
});

test("a keystroke in a big game doesn't wait for the whole project", () => {
  const base = sampleBook(random(6)),
    [line] = base.game!.lines;
  for (let i = 0; i < 8000; i++)
    base.game!.lines.push({ ...copy(line), id: crypto.randomUUID() });
  const median = (run: () => unknown) => {
    const times = Array.from({ length: 9 }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    });
    return times.sort((a, b) => a - b)[4];
  };
  const whole = median(() => structuredClone(base));
  const title = median(() => change(base, (p) => (p.title += "x")));
  const entry = median(() => change(base, (p) => (p.entries[0].body += "x")));
  // Compared with each other, because a busy PC makes everything slower.
  assert.ok(title < whole / 10, title + " against " + whole);
  assert.ok(entry < whole / 4, entry + " against " + whole);
});
