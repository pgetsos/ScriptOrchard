import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../shared/conflicts.ts";
import { mend } from "../shared/mend.ts";
import { merge3 } from "../shared/merge.ts";
import { blank, outline, type Project, type Scene } from "../shared/model.ts";
import { noteParts } from "../shared/noteParts.ts";
import { schema } from "../shared/schema.ts";
import { accepted } from "../shared/reader.ts";
import { recover, restoreWords } from "../shared/recover.ts";
import { discard } from "../shared/trash.ts";
import { read } from "../server/imports/read.ts";

const scene = (id: string, body = id): Scene => ({
  id,
  title: id,
  summary: "",
  body: "<p>" + body + "</p>",
  html: true,
});
const chapter = (id: string, ...scenes: Scene[]) => ({ id, title: id, scenes });
/** Chapter c1 with scenes s1 and s2, chapter c2 with s3. */
function book(): Project {
  const p = blank();
  p.acts = [
    {
      id: "a1",
      title: "",
      chapters: [
        chapter("c1", scene("s1"), scene("s2")),
        chapter("c2", scene("s3")),
      ],
    },
  ];
  return p;
}
const edit = (p: Project, change: (p: Project) => unknown) => {
  const next = structuredClone(p);
  change(next);
  return next;
};
const chapters = (p: Project) => p.acts[0].chapters;
const scenes = (p: Project) => outline(p).map((r) => r.scene);
/** The outline in short: "c1: s1 s2, c2: s3". */
const shape = (p: Project) =>
  chapters(p)
    .map((c) => c.title + ": " + c.scenes.map((s) => s.title).join(" "))
    .join(", ");
/** Everything comes back that isn't there, and the project can be stored. */
function back(p: Project, item: string) {
  const t = p.trash!.find((x) => x.item.id === item)!;
  const done = recover(p, t.id);
  schema.parse(p);
  return done!;
}

test("a deleted chapter comes back as it was", () => {
  const p = book();
  chapters(p)[0].scenes[1].comments = [
    { id: "n1", quote: "", body: "?", author: "", from: 0, resolved: false },
  ];
  const before = structuredClone(p);
  discard(p, "c1");
  assert.deepEqual(back(p, "c1"), {
    name: "“c1”",
    back: true,
    still: [],
    second: [],
    untied: false,
  });
  assert.deepEqual(p, { ...before, trash: [] });
});

test("a scene that somebody moved away doesn't come back twice", () => {
  const base = book();
  const deleted = edit(base, (p) => discard(p, "c1"));
  const moved = edit(base, (p) =>
    chapters(p)[1].scenes.push(chapters(p)[0].scenes.pop()!),
  );
  for (const [mine, theirs] of [
    [deleted, moved],
    [moved, deleted],
  ]) {
    const p = structuredClone(merge3(base, mine, theirs).project);
    assert.deepEqual(back(p, "c1").still, ["“s2”"]);
    assert.equal(shape(p), "c1: s1, c2: s3 s2");
  }
  // Nothing is left of the chapter but its title.
  const both = edit(base, (p) =>
    chapters(p)[1].scenes.push(...chapters(p)[0].scenes.splice(0)),
  );
  const [c1] = base.acts[0].chapters;
  both.acts[0].chapters.shift();
  both.trash = [{ id: "t", kind: "Chapter", parent: "a1", index: 0, item: c1 }];
  back(both, "c1");
  assert.equal(shape(both), "c1: , c2: s3 s1 s2");
});

test("a scene that changed since comes back next to the new version", () => {
  const p = book();
  const [s1, s2] = chapters(p)[0].scenes;
  const note = crypto.randomUUID();
  s1.dependsOn = ["s2"];
  s2.body = `<p>Old.<span data-footnote="${note}">N.</span></p>`;
  s2.drafts = [{ id: "d1", title: "", body: "", html: true }];
  const now = structuredClone(s2);
  now.body = now.body.replace("Old", "New");
  discard(p, "c1");
  chapters(p)[0].scenes.push(now);
  assert.deepEqual(back(p, "c1").second, ["“s2”"]);
  assert.equal(shape(p), "c1: s1 s2, c2: s3 s2");
  const [first, copy, , kept] = scenes(p);
  assert.equal(kept, now);
  assert.match(copy.body, /Old/);
  // The parts of a chapter still belong together, and no id is there twice.
  assert.notEqual(copy.id, "s2");
  assert.deepEqual(first.dependsOn, [copy.id]);
  assert.notEqual(copy.drafts![0].id, "d1");
  assert.ok(!copy.body.includes(note));
});

test("a scene that was kept and moved can still be recovered", () => {
  const base = book();
  const deleted = edit(base, (p) => discard(p, "s2"));
  const written = edit(base, (p) => (scenes(p)[1].body = "<p>s2 and more</p>"));
  const p = structuredClone(merge3(base, deleted, written).project);
  for (const c of structuredClone(p.conflicts!))
    decide(p, c.id, c.mine === undefined ? "theirs" : "mine");
  chapters(p)[1].scenes.push(...chapters(p)[0].scenes.splice(1, 1));
  assert.deepEqual(back(p, "s2").second, ["“s2”"]);
  assert.equal(shape(p), "c1: s1 s2, c2: s3 s2");
});

test("what two people deleted comes back once", () => {
  const base = book();
  base.entries = [
    {
      id: "e1",
      title: "Ada",
      category: "characters",
      tags: [],
      aliases: [],
      body: "A.",
      always: false,
      manual: false,
    },
  ];
  for (const target of ["s2", "e1"]) {
    const gone = () => edit(base, (p) => discard(p, target));
    const p = structuredClone(merge3(base, gone(), gone()).project);
    const [one, two] = p.trash!;
    assert.equal(recover(p, one.id)!.back, true);
    const once = structuredClone(p);
    assert.equal(recover(p, two.id)!.back, false);
    // Nothing happened, so it can still be recovered or purged.
    assert.deepEqual(p, once);
    schema.parse(p);
  }
});

test("a recovered scene never closes a circle", () => {
  const p = book();
  const [s1, s2, s3] = scenes(p);
  s2.dependsOn = ["s1"];
  s3.dependsOn = ["s2"];
  discard(p, "s2");
  // Nothing speaks against it while the scene in between is gone.
  s1.dependsOn = ["s3"];
  schema.parse(p);
  assert.equal(back(p, "s2").untied, true);
  assert.deepEqual(
    scenes(p).map((s) => s.dependsOn),
    [["s3"], [], ["s2"]],
  );
});

test("an earlier version of a scene brings back its words and nothing else", () => {
  const p = book();
  const old = { ...scene("s1", "Earlier."), title: "Then", dependsOn: ["s2"] };
  const [s1, s2] = scenes(p);
  const since = {
    drafts: [{ id: "d", title: "Better", body: "Since.", html: false }],
    comments: [
      { id: "c", quote: "", body: "?", author: "", from: 0, resolved: false },
    ],
    status: "Done",
  };
  Object.assign(s1, since, { summary: "Newer" });
  // The version on its own is fine. With this it would close a circle.
  s2.dependsOn = ["s1"];
  restoreWords(p, old);
  schema.parse(p);
  assert.deepEqual(scenes(p)[0], {
    ...since,
    ...scene("s1", "Earlier."),
    title: "Then",
  });
  assert.throws(() => restoreWords(p, scene("gone")), /was removed/);
});

test("a version with undecided changes comes back with them", () => {
  const p = book();
  const before = { body: "<p>Rain.</p>", html: true };
  const old = {
    ...scene("s1", "Rain. More."),
    tracking: { ...before, author: "ann", date: "2026-12-01" },
  };
  restoreWords(p, old);
  schema.parse(p);
  // Readers get the text from before the suggestions, as they did then.
  assert.equal(accepted(scenes(p)[0]).body, before.body);
  restoreWords(p, scene("s1", "Sun."));
  assert.equal(accepted(scenes(p)[0]).body, "<p>Sun.</p>");
});

test("a scene that comes back never repeats the id of a footnote", () => {
  const note = '<span data-footnote="note-0001">Why.</span>';
  const p = book();
  const ids = () =>
    scenes(p).flatMap((s) => noteParts(s.body).map((x) => x.id));
  scenes(p)[0].body = `<p>One${note}</p>`;
  const old = structuredClone(scenes(p)[0]);
  discard(p, "s1");
  // Somebody had copied the passage, or kept the scene.
  scenes(p)[0].body = `<p>Two${note}</p>`;
  back(p, "s1");
  assert.equal(new Set(ids()).size, 2);
  scenes(p)[0].body = "<p>One</p>";
  scenes(p)[1].body = `<p>Two${note}</p>`;
  restoreWords(p, old);
  assert.equal(new Set(ids()).size, 2);
  assert.match(scenes(p)[1].body, /Why\./);
});

test("an item without its parent goes to the open chapter", () => {
  const p = book();
  discard(p, "s1");
  const [t] = p.trash!;
  t.parent = "gone";
  recover(p, t.id, "s3");
  assert.equal(shape(p), "c1: s2, c2: s1 s3");
  assert.equal(recover(p, "unknown"), undefined);
});

test("a project with an id used twice is put right", async () => {
  const p = book();
  assert.equal(mend(p), p);
  chapters(p)[1].scenes.push(scene("s2", "Newer text."));
  scenes(p)[0].dependsOn = ["s3", "s3"];
  scenes(p)[2].dependsOn = ["s1"];
  const fixed = mend(p);
  schema.parse(fixed);
  assert.deepEqual(
    scenes(fixed).map((s) => s.body),
    scenes(p).map((s) => s.body),
  );
  assert.equal(scenes(fixed)[1], scenes(p)[1]);
  // The copy somebody downloaded when saving failed opens again.
  const file = Buffer.from(JSON.stringify(p));
  const { project } = await read(file, { type: "json" });
  assert.equal(shape(project), shape(p));
});
