import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createDrafts,
  together,
  type Copy,
  type Sealed,
  type Shelf,
} from "../src/tabCopies.ts";
import { outline, type Project } from "../shared/model.ts";
import { copy, same } from "../shared/patch.ts";
import { random, sampleBook } from "./random.ts";

const phrase = "a long enough phrase",
  user = { name: "me", role: "owner" };
/** One browser: what is stored for a project, and which pages are open. */
function browser() {
  const stored = new Map<string, Sealed>(),
    pages = new Set<string>();
  const tails = new Map<string, string>();
  let broken = false;
  const shelf: Shelf = {
    all: async () => [...stored],
    async put(key, value, remove) {
      if (broken) throw Error("Local storage failed");
      stored.set(key, value);
      remove.forEach((k) => stored.delete(k));
    },
    clear: async () => stored.clear(),
    tail: {
      get: (key) => tails.get(key) ?? null,
      set: (key, text) => void tails.set(key, text),
      remove: (key) => void tails.delete(key),
    },
  };
  return {
    stored,
    tails,
    pages,
    shelf,
    fail: (value: boolean) => (broken = value),
    page: (key: string) =>
      createDrafts<Copy>(key, shelf, {
        hold: (k) => void pages.add(k),
        open: async () => new Set(pages),
      }),
  };
}
const base = sampleBook(random(2));
const scene = (p: Project, n: number) => outline(p)[n].scene;
const written = (n: number, text: string, from = base) => {
  const p = copy(from);
  scene(p, n).body = "<p>" + text + "</p>";
  return p;
};

test("text of two pages that closed offline comes together", async () => {
  const b = browser();
  const one = b.page("p#1"),
    two = b.page("p#2");
  await one.activate(phrase);
  await one.write({ project: written(0, "First tab."), base, rev: 5, user });
  await assert.rejects(two.activate("another passphrase"), /other open tab/);
  await two.activate(phrase);
  await two.write({ project: written(1, "Second tab."), base, rev: 5, user });
  assert.equal(b.stored.size, 2);
  b.pages.clear();

  const three = b.page("p#3");
  assert.equal(await three.stored(), "unsynced");
  await assert.rejects(three.activate(phrase), /Open your saved/);
  await assert.rejects(three.open("a wrong passphrase"), /doesn’t open/);
  await assert.rejects(three.open(phrase, "someone"), /another account/);
  const { copies, open, resume } = await three.open(phrase, "me");
  const all = together(copies, open);
  assert.equal(scene(all.project, 0).body, "<p>First tab.</p>");
  assert.equal(scene(all.project, 1).body, "<p>Second tab.</p>");
  assert.ok(same(all.base, base));
  assert.equal(all.rev, 5);

  // The old copies stay until the new one is really stored.
  assert.equal(three.unlocked(), false);
  resume();
  b.fail(true);
  await assert.rejects(three.write({ ...all, user }), /storage failed/);
  assert.equal(b.stored.size, 2);
  b.fail(false);
  await three.write({ ...all, user });
  assert.deepEqual([...b.stored.keys()], ["p#3"]);
});

test("a copy of an older revision keeps what the server had since", async () => {
  const later = written(2, "Saved since.");
  const all = together<Copy>([
    { project: written(0, "Old tab."), base, rev: 5, user },
    { project: later, rev: 9, user },
    { project: written(1, "New tab.", later), base: later, rev: 9, user },
  ]);
  assert.equal(all.rev, 9);
  assert.ok(same(all.base, later));
  assert.deepEqual(
    [0, 1, 2].map((n) => scene(all.project, n).body),
    ["<p>Old tab.</p>", "<p>New tab.</p>", "<p>Saved since.</p>"],
  );
  // The same sentence in two tabs is a question, not a guess.
  const both = together<Copy>([
    { project: written(0, "One."), base, rev: 5, user },
    { project: written(0, "Two."), base, rev: 5, user },
  ]).project;
  assert.equal(both.conflicts?.length, 1);
  assert.ok(JSON.stringify(both).includes("One."));
  assert.ok(JSON.stringify(both).includes("Two."));
});

test("a page that is still open keeps its copy and sends it itself", async () => {
  const b = browser();
  const one = b.page("p#1");
  await one.activate(phrase);
  await one.write({ project: written(0, "Still open."), base, rev: 5, user });
  const two = b.page("p#2");
  assert.equal(await two.stored(), "paused");
  const { copies, open, resume } = await two.open(phrase);
  assert.equal(copies.length, 0);
  const all = together(copies, open);
  assert.ok(same(all.project, base));
  assert.equal(all.base, undefined);
  resume();
  await two.write({ ...all, user });
  assert.deepEqual([...b.stored.keys()].sort(), ["p#1", "p#2"]);
});

test("copies from before pages had their own still open", async () => {
  const b = browser();
  const old = b.page("p");
  await old.activate(phrase);
  await old.write({ project: written(0, "Long ago."), base, rev: 3, user });
  b.pages.clear();
  const page = b.page("p#1");
  const { copies, resume } = await page.open(phrase, "me");
  assert.equal(scene(copies[0].project, 0).body, "<p>Long ago.</p>");
  resume();
  await page.write({ project: base, rev: 4, user });
  assert.deepEqual([...b.stored.keys()], ["p#1"]);
  assert.equal(b.stored.get("p#1")!.pending, false);
});

test("the text of two accounts is never brought together", async () => {
  const b = browser();
  for (const name of ["me", "you"]) {
    const page = b.page("p#" + name);
    await page.activate(phrase);
    const project = written(0, "By " + name + ".");
    const role = "editor";
    await page.write({ project, base, rev: 5, user: { name, role } });
  }
  b.pages.clear();
  const page = b.page("p#1");
  const { copies, resume } = await page.open(phrase);
  assert.deepEqual(
    copies.map((c) => c.user!.name),
    ["me"],
  );
  resume();
  await page.write({ ...copies[0], user });
  assert.deepEqual([...b.stored.keys()].sort(), ["p#1", "p#you"]);
  assert.equal(await page.stored(), "unsynced");
});

test("a removed copy doesn't come back", async () => {
  const b = browser();
  const page = b.page("p#1"),
    other = b.page("p#2");
  await page.activate(phrase);
  await other.activate(phrase);
  await other.write({ project: base, rev: 5, user });
  const writing = page.write({ project: base, rev: 5, user });
  await page.forget();
  await writing;
  assert.equal(b.stored.size, 0);
  // The other page hears of it.
  other.lock();
  await other.write({ project: base, rev: 5, user });
  assert.equal(b.stored.size, 0);
  assert.equal(other.unlocked(), false);
});

test("the last words of a closing page are kept, and can't be read", async () => {
  const b = browser();
  const page = b.page("p#1");
  await page.activate(phrase);
  page.hurry({ project: written(0, "Too early."), rev: 5 });
  assert.equal(b.tails.size, 0);
  await page.write({ project: base, rev: 5, user });
  assert.equal(b.stored.get("p#1")!.pending, false);
  const last = written(0, "Last words.");
  page.hurry({ project: written(0, "Last wor"), rev: 5 });
  const first = b.tails.get("p#1")!;
  page.hurry({ project: last, rev: 5 });
  const second = b.tails.get("p#1")!;
  // Each use takes new bytes of the pad.
  assert.notEqual(JSON.parse(first)[0].from, JSON.parse(second)[0].from);
  for (const text of [first, second])
    assert.ok(!atob(JSON.parse(text)[0].text).includes("Last"));
  b.pages.clear();

  const next = b.page("p#2");
  assert.equal(await next.stored(), "unsynced");
  const { copies, resume } = await next.open(phrase);
  assert.equal(scene(copies[0].project, 0).body, "<p>Last words.</p>");
  assert.ok(same(copies[0].base, base));
  resume();
  await next.write(copies[0]);
  assert.equal(b.tails.size, 0);
  // A page that stays open after all stores a copy, and the note is over.
  next.hurry({ ...copies[0], project: written(3, "Hidden.", last) });
  assert.equal(b.tails.size, 1);
  await next.write(copies[0]);
  assert.equal(b.tails.size, 0);

  // The page closes while a newer copy is on its way to the disk.
  const more = written(1, "More.", last);
  const writing = next.write({ ...copies[0], project: more });
  await new Promise((r) => setTimeout(r, 50));
  next.hurry({ ...copies[0], project: written(2, "Even more.", more) });
  await writing;
  b.pages.clear();
  // A damaged note costs only itself.
  const good = b.tails.get("p#2");
  const open = async () => (await b.page("p#3").open(phrase)).copies[0].project;
  if (good) {
    assert.equal(scene(await open(), 2).body, "<p>Even more.</p>");
    b.tails.set("p#2", good.replaceAll("A", "B"));
  }
  assert.equal(scene(await open(), 1).body, "<p>More.</p>");
});

test("the last words fit whichever copy reached the disk", async () => {
  for (const arrives of [true, false]) {
    const b = browser();
    const page = b.page("p#1");
    await page.activate(phrase);
    await page.write({ project: base, rev: 5, user });
    const { put } = b.shelf;
    let store = () => {};
    b.shelf.put = async (...args) => {
      await new Promise<void>((r) => (store = r));
      if (arrives) await put(...args);
      // The page is gone, so nobody hears of it.
      await new Promise(() => {});
    };
    const newer = written(0, "Newer.");
    void page.write({ project: newer, base, rev: 5, user });
    await new Promise((r) => setTimeout(r, 100));
    page.hurry({ project: written(1, "Last.", newer), base, rev: 5 });
    store();
    await new Promise((r) => setTimeout(r, 10));
    b.pages.clear();
    b.shelf.put = put;
    const [found] = (await b.page("p#2").open(phrase)).copies;
    assert.equal(scene(found.project, 0).body, "<p>Newer.</p>");
    assert.equal(scene(found.project, 1).body, "<p>Last.</p>");
  }
});
