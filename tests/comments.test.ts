import test from "node:test";
import assert from "node:assert/strict";
import { signed } from "../server/authors.ts";
import { keepComments, type Note } from "../shared/comments.ts";
import { reconcile } from "../shared/merge.ts";
import { blank, newScene, type Project } from "../shared/model.ts";
import { copy, diff } from "../shared/patch.ts";
import { commenterProject, readerProject } from "../shared/reader.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

const note = (id: string, more: Partial<Note> = {}): Note => ({
  id,
  author: "ann",
  body: "Words of " + id,
  quote: "",
  from: 0,
  resolved: false,
  ...more,
});
const first = (p: Project) => p.acts[0].chapters[0].scenes[0];
const withNotes = (...comments: Note[]) => {
  const p = blank();
  first(p).comments = comments;
  return p;
};
const ids = (p: Project) => first(p).comments?.map((n) => n.id);

test("a save never takes a comment or a reply away", () => {
  const reply = (id: string) => ({ id, author: "ben", at: "", body: id });
  const stored = withNotes(
    note("a"),
    note("b", { replies: [reply("r1"), reply("r2")] }),
    note("c"),
  );
  assert.equal(keepComments(stored, stored), stored);
  const same = copy(stored);
  assert.equal(keepComments(same, stored), same, "nothing to add");
  const late = copy(stored);
  first(late).comments = [
    note("a", { resolved: true }),
    note("b", { replies: [reply("r2"), reply("r3")] }),
    note("d"),
  ];
  const kept = keepComments(late, stored);
  assert.deepEqual(ids(kept), ["a", "b", "c", "d"]);
  assert.equal(first(kept).comments![0].resolved, true);
  assert.deepEqual(
    first(kept).comments![1].replies!.map((r) => r.id),
    ["r1", "r2", "r3"],
  );
  // Also when the tab has no comments at all, and in the trash.
  const none = copy(stored);
  delete first(none).comments;
  assert.deepEqual(ids(keepComments(none, stored)), ["a", "b", "c"]);
  const trashed = copy(none);
  trashed.acts[0].chapters[0].scenes.push(newScene());
  const [scene] = trashed.acts[0].chapters[0].scenes.splice(0, 1);
  trashed.trash = [
    { id: "t", kind: "Scene", parent: "", index: 0, item: scene },
  ];
  const item = keepComments(trashed, stored).trash![0].item as typeof scene;
  assert.equal(item.comments!.length, 3);
});

test("replies are signed like comments", () => {
  const reply = (id: string, author: string, body = id) => ({
    id,
    author,
    at: "2026-01-01T00:00:00.000Z",
    body,
  });
  const old = withNotes(
    note("a", {
      at: "2026-01-01T00:00:00.000Z",
      replies: [reply("r1", "ann")],
    }),
    note("b"),
  );
  const next = copy(old);
  const [a, b] = first(next).comments!;
  a.at = "1999-01-01T00:00:00.000Z";
  a.replies![0].body = "changed";
  a.replies!.push(reply("r2", "ann", "made up"), reply("r3", "ben", "mine"));
  b.at = "1999-01-01T00:00:00.000Z";
  const [x, y] = first(signed(next, [old], "ben")).comments!;
  assert.equal(x.at, "2026-01-01T00:00:00.000Z");
  assert.ok(!("at" in y));
  assert.deepEqual(
    x.replies!.map((r) => [r.author, r.body]),
    [
      ["ann", "r1"],
      ["ben", "made up"],
      ["ben", "mine"],
    ],
  );
});

test("a date that can't be true becomes today", () => {
  const old = withNotes();
  const next = copy(old);
  first(next).comments = [
    note("future", { author: "ben", at: "9999-01-01T00:00:00.000Z" }),
    note("words", { author: "ben", at: "yesterday" }),
    note("undated", { author: "ben" }),
    note("fine", { author: "ben", at: "2026-01-01T00:00:00.000Z" }),
  ];
  const before = new Date().toISOString();
  const [a, b, c, d] = first(signed(next, [old], "ben")).comments!;
  for (const { at } of [a, b])
    assert.ok(at! >= before && at! <= new Date().toISOString());
  assert.equal(c.at, undefined);
  assert.equal(d.at, "2026-01-01T00:00:00.000Z");
});

test("merging keeps replies that two people wrote at the same time", () => {
  const base = withNotes(note("a"));
  const at = "2026-01-01T00:00:00.000Z";
  const mine = copy(base),
    theirs = copy(base);
  first(mine).body = "New text";
  first(mine).comments![0].replies = [
    { id: "r1", author: "ann", at, body: "One" },
  ];
  first(theirs).comments![0].replies = [
    { id: "r2", author: "ben", at, body: "Two" },
  ];
  first(theirs).comments!.push(note("b", { at }));
  const both = reconcile(base, mine, theirs);
  assert.equal(first(both).body, "New text");
  assert.deepEqual(ids(both), ["a", "b"]);
  assert.deepEqual(
    first(both)
      .comments![0].replies!.map((r) => r.id)
      .sort(),
    ["r1", "r2"],
  );
});

test("a commenter's copy has open comments and no hidden words", () => {
  const p = withNotes(
    note("open", { quote: "Accepted text", from: 4 }),
    note("done", { resolved: true }),
    note("hidden", { quote: "suggested words", from: 9 }),
    note("across", { quote: "text\nSecond" }),
  );
  Object.assign(first(p), {
    html: true,
    body: "<p>Accepted text with suggested words</p><p>Second</p>",
    tracking: {
      author: "ann",
      date: "2026-01-01",
      body: "<p>Accepted text</p><p>Second</p>",
      html: true,
    },
  });
  const seen = first(commenterProject(p));
  assert.deepEqual(
    seen.comments!.map((n) => [n.id, n.quote, n.from]),
    [
      ["open", "Accepted text", 4],
      ["hidden", "", 0],
      ["across", "text\nSecond", 0],
    ],
  );
  assert.ok(!JSON.stringify(seen).includes("suggested"));
  assert.equal(first(readerProject(p)).comments, undefined);
});

type Sent = { status: number; error?: string } & Record<string, any>;
async function send(
  app: RunningApp,
  cookie: string,
  body: object,
): Promise<Sent> {
  const r = await app.call("/api/comments", cookie, body);
  return { status: r.status, ...(await r.json()) };
}
const stored = (app: RunningApp) => first(app.store.head()!.project);
async function studio() {
  const app = await startApp();
  const p = blank();
  Object.assign(first(p), {
    id: "s1",
    html: true,
    body: "<p>The lantern went out.</p>",
  });
  app.store.save(app.store.latest(), p, "Autosave");
  const person = async (name: string, role: string) => {
    const cookie = await app.person(name, "viewer");
    app.services.access.assign(name, "main", role);
    return cookie;
  };
  return {
    app,
    owner: await app.login(),
    ann: await person("ann", "editor"),
    cleo: await person("cleo", "commenter"),
    carl: await person("carl", "commenter"),
    vera: await person("vera", "viewer"),
  };
}
const add = (body: string, more: object = {}) => ({
  action: "add",
  scene: "s1",
  body,
  ...more,
});

test("the server decides who wrote a comment, when, and about what", async () => {
  const { app, owner, cleo, vera } = await studio();
  try {
    const before = Date.now();
    const sent = await send(
      app,
      cleo,
      add("  Why?  ", {
        quote: "lantern went",
        from: 5,
        author: "owner",
        at: "1999-01-01",
        resolved: true,
        name: "The owner",
      }),
    );
    assert.equal(sent.status, 200);
    const [saved] = stored(app).comments!;
    assert.deepEqual(
      [saved.author, saved.body, saved.quote, saved.from, saved.resolved],
      ["cleo", "Why?", "lantern went", 5, false],
    );
    assert.ok(Date.parse(saved.at!) >= before);
    assert.deepEqual(sent.mine, [saved.id]);
    assert.equal(first(sent.project).comments!.length, 1);
    // The owner writes under a name of their own.
    await send(app, owner, add("Because.", { name: " Pen  Name " }));
    assert.equal(stored(app).comments![1].author, "Pen Name");
    const missing = await send(app, cleo, add("x", { quote: "dragon" }));
    assert.equal(missing.status, 409);
    assert.match(missing.error!, /Select it again/);
    for (const [body, status] of [
      [add(""), 400],
      [add("   "), 400],
      [add("x".repeat(5001)), 400],
      [add("x", { quote: "x".repeat(2001) }), 400],
      [add("x", { scene: "none" }), 404],
      [add("x", { from: -1 }), 400],
      [{ action: "burn" }, 400],
      [{}, 400],
      [{ action: "reply", id: "none", body: "x" }, 404],
      [{ action: "seen", seen: { a: "yesterday" } }, 400],
    ] as const)
      assert.equal(
        (await send(app, cleo, body)).status,
        status,
        JSON.stringify(body).slice(0, 80),
      );
    assert.equal((await send(app, vera, add("x"))).status, 403);
    assert.equal(stored(app).comments!.length, 2);
    // The log names the person and not what they wrote.
    const log = JSON.stringify(
      app.store.db.prepare("SELECT * FROM audit").all(),
    );
    assert.ok(log.includes("Comment #") && !log.includes("Because"));
  } finally {
    await app.stop();
  }
});

test("sending a comment twice adds it once", async () => {
  const { app, ann, cleo } = await studio();
  try {
    const key = crypto.randomUUID();
    const one = await send(app, cleo, add("Once", { key })),
      two = await send(app, cleo, add("Once", { key }));
    assert.deepEqual([one.id, two.id], [key, key]);
    assert.equal(one.rev, two.rev);
    assert.equal(stored(app).comments!.length, 1);
    const reply = { action: "reply", id: key, body: "Yes" };
    const again = { ...reply, key: crypto.randomUUID() };
    await send(app, ann, again);
    await send(app, ann, again);
    assert.equal(stored(app).comments![0].replies!.length, 1);
    // Somebody else's key takes nothing over.
    assert.equal((await send(app, ann, add("Mine", { key }))).status, 409);
    assert.equal((await send(app, ann, add("Mine", { key: "x" }))).status, 400);
    assert.equal(stored(app).comments![0].body, "Once");
  } finally {
    await app.stop();
  }
});

test("resolved comments leave room for new ones", async () => {
  const { app, owner, ann, cleo } = await studio();
  try {
    const fill = (open: number, resolved: number) => {
      const p = copy(app.store.head()!.project);
      first(p).comments = Array.from({ length: open + resolved }, (_, i) =>
        note("n" + i, { resolved: i >= open }),
      );
      // Under any other label a save takes no comment away.
      app.store.save(app.store.latest(), p, "Comment");
    };
    fill(1997, 2001);
    for (const who of [cleo, ann, owner])
      assert.equal((await send(app, who, add("Fits"))).status, 200);
    for (const who of [cleo, ann, owner]) {
      const full = await send(app, who, add("One too many"));
      assert.equal(full.status, 409);
      assert.match(full.error!, /too many open comments. Resolve some/);
    }
    await send(app, ann, { action: "resolve", id: "n0", resolved: true });
    assert.equal((await send(app, cleo, add("Fits again"))).status, 200);

    // Together they have a limit too, and resolving doesn't help there.
    fill(5, 9994);
    assert.equal((await send(app, cleo, add("The last"))).status, 200);
    for (const who of [cleo, ann, owner]) {
      const full = await send(app, who, add("One too many"));
      assert.equal(full.status, 409);
      assert.match(full.error!, /10,000 comments.*owner can delete resolved/);
    }
    await send(app, owner, { action: "delete", id: "n9000" });
    assert.equal((await send(app, cleo, add("Fits"))).status, 200);
  } finally {
    await app.stop();
  }
});

test("people change their own comments, writers resolve and leads delete", async () => {
  const { app, owner, ann, cleo, carl } = await studio();
  try {
    const { id } = await send(app, cleo, add("From Cleo"));
    const { id: reply } = await send(app, carl, {
      action: "reply",
      id,
      body: "From Carl",
    });
    const status = async (cookie: string, body: object) =>
      (await send(app, cookie, body)).status;
    // Of somebody else
    assert.equal(await status(carl, { action: "edit", id, body: "x" }), 403);
    assert.equal(
      await status(cleo, { action: "edit", id, reply, body: "x" }),
      403,
    );
    assert.equal(await status(carl, { action: "delete", id }), 403);
    assert.equal(await status(ann, { action: "delete", id }), 403);
    assert.equal(
      await status(carl, { action: "resolve", id, resolved: true }),
      403,
    );
    // Deleting it would take Carl's answer along.
    assert.equal(await status(cleo, { action: "delete", id }), 409);
    // Their own
    assert.equal(await status(cleo, { action: "edit", id, body: "New" }), 200);
    assert.equal(
      await status(carl, { action: "edit", id, reply, body: "Better" }),
      200,
    );
    assert.deepEqual(
      [
        stored(app).comments![0].body,
        stored(app).comments![0].replies![0].body,
      ],
      ["New", "Better"],
    );
    assert.equal(
      await status(ann, { action: "resolve", id, resolved: true }),
      200,
    );
    // It is out of a commenter's sight now, and out of reach.
    const seen = await (await app.call("/api/project", cleo)).json();
    assert.deepEqual(first(seen.project).comments, []);
    assert.equal(await status(cleo, { action: "edit", id, body: "x" }), 404);
    assert.equal(
      await status(ann, { action: "resolve", id, resolved: false }),
      200,
    );
    assert.equal(await status(carl, { action: "delete", id, reply }), 200);
    assert.equal(await status(cleo, { action: "delete", id }), 200);
    assert.deepEqual(stored(app).comments, []);
    const { id: other } = await send(app, carl, add("Rude"));
    assert.equal(await status(owner, { action: "delete", id: other }), 200);
    assert.deepEqual(stored(app).comments, []);
  } finally {
    await app.stop();
  }
});

test("comments from before there were dates belong to their author", async () => {
  const { app, owner, ann, cleo } = await studio();
  try {
    const p = copy(app.store.head()!.project);
    first(p).comments = [note("a"), note("pen", { author: "Pen name" })];
    app.store.save(app.store.latest(), p, "Autosave");
    const about = async (cookie: string) =>
      (await app.call("/api/comments", cookie)).json();
    assert.deepEqual((await about(ann)).mine, ["a"]);
    assert.deepEqual((await about(owner)).mine, ["pen"]);
    assert.deepEqual((await about(cleo)).mine, []);
    assert.equal(
      (await send(app, ann, { action: "edit", id: "a", body: "New" })).status,
      200,
    );
    assert.ok(!("at" in stored(app).comments![0]));
    // A new account under an old name does not get what the old one wrote.
    const { id } = await send(app, ann, add("Dated"));
    app.services.users.remove("ann");
    const again = await app.person("ann", "viewer");
    app.services.access.assign("ann", "main", "commenter");
    assert.ok(!(await about(again)).mine.includes(id));
  } finally {
    await app.stop();
  }
});

test("each person has their own unread marks", async () => {
  const { app, ann, cleo, carl } = await studio();
  try {
    const { id } = await send(app, cleo, add("One"));
    const seen = async (cookie: string) =>
      (await (await app.call("/api/comments", cookie)).json()).seen;
    assert.deepEqual(Object.keys(await seen(cleo)), [id]);
    assert.deepEqual(await seen(ann), {});
    const rev = app.store.latest();
    const { at } = stored(app).comments![0];
    const r = await send(app, ann, {
      action: "seen",
      seen: { [id]: at, "made up": at },
    });
    assert.equal(r.status, 200);
    assert.equal(r.project, undefined);
    assert.equal(app.store.latest(), rev, "looking is not a change");
    assert.deepEqual(await seen(ann), { [id]: at });
    assert.deepEqual(await seen(carl), {});
    // An older tab doesn't bring marks back, and nobody reads the future.
    for (const when of ["2020-01-01T00:00:00.000Z", "9999-01-01T00:00:00.000Z"])
      await send(app, ann, { action: "seen", seen: { [id]: when } });
    assert.ok((await seen(ann))[id] >= at!);
    assert.ok((await seen(ann))[id] <= new Date().toISOString());
    await send(app, carl, { action: "reply", id, body: "Two" });
    const last = first(app.store.head()!.project).comments![0].replies![0].at;
    assert.ok((await seen(ann))[id] <= last);
    assert.ok((await seen(carl))[id] >= last);
  } finally {
    await app.stop();
  }
});

test("typing, commenting and resolving at the same time lose nothing", async () => {
  const { app, owner, ann, cleo, carl } = await studio();
  try {
    const known = (await send(app, cleo, add("Resolve me"))).id;
    /** An editor's tab: saves its text, and merges like src/store.ts does. */
    let { rev, project: saved } = app.store.head()!;
    let local = saved;
    let conflicts = 0;
    async function autosave(word: string) {
      local = copy(local);
      const scene = first(local);
      scene.body = scene.body.replace("</p>", " " + word + "</p>");
      for (;;) {
        const r = await app.call(
          "/api/project",
          ann,
          { rev, patch: diff(saved, local), label: "Autosave" },
          "PUT",
        );
        const reply = await r.json();
        if (r.ok) {
          rev = reply.rev;
          saved = local = reply.project ?? local;
          return;
        }
        assert.equal(r.status, 409);
        conflicts++;
        const now = await (await app.call("/api/project", ann)).json();
        local = reconcile(saved, local, now.project);
        saved = now.project;
        rev = now.rev;
      }
    }
    const words = Array.from({ length: 25 }, (_, i) => "word" + i);
    const typing = (async () => {
      for (const word of words) await autosave(word);
    })();
    const talking = [cleo, carl].map(async (cookie, who) => {
      for (let i = 0; i < 12; i++) {
        const { id, status } = await send(app, cookie, add(`c${who}-${i}`));
        assert.equal(status, 200);
        const r = await send(app, cookie, { action: "reply", id, body: "r" });
        assert.equal(r.status, 200);
      }
    });
    const resolving = (async () => {
      for (let i = 0; i < 11; i++)
        await send(app, owner, {
          action: "resolve",
          id: known,
          resolved: i % 2 === 0,
        });
    })();
    await Promise.all([typing, resolving, ...talking]);
    const scene = stored(app);
    for (const word of words) assert.ok(scene.body.includes(word), word);
    const bodies = scene.comments!.map((n) => n.body).sort();
    assert.equal(bodies.length, 25);
    assert.equal(new Set(bodies).size, 25);
    assert.equal(
      scene.comments!.filter((n) => n.replies?.length === 1).length,
      24,
    );
    assert.equal(scene.comments!.find((n) => n.id === known)!.resolved, true);
    assert.ok(conflicts > 0, "they did meet");
  } finally {
    await app.stop();
  }
});

test("a tab that kept its draft, a restore and an old tab keep comments", async () => {
  const { app, owner, ann, cleo } = await studio();
  try {
    const old = copy(app.store.head()!.project);
    await send(app, cleo, add("Still here"));
    for (const [label, cookie] of [
      ["Snapshot", ann],
      ["Restore", owner],
      ["Autosave", ann],
    ] as const) {
      // The whole project as it was before the comment.
      const r = await app.call(
        "/api/project",
        cookie,
        { rev: app.store.latest(), project: old, label },
        "PUT",
      );
      assert.equal(r.status, 200, label);
      // The answer tells the tab about the comment it did not have.
      assert.equal(first((await r.json()).project).comments!.length, 1, label);
      assert.equal(stored(app).comments![0].body, "Still here", label);
    }
    // A tab from before the update adds comments with the project.
    const now = copy(app.store.head()!);
    first(now.project).comments!.push(note("late", { author: "someone" }));
    await app.call("/api/project", ann, { ...now, label: "Autosave" }, "PUT");
    assert.deepEqual(
      stored(app).comments!.map((n) => n.author),
      ["cleo", "ann"],
    );
  } finally {
    await app.stop();
  }
});

test("a deleted project takes its comment records along", async () => {
  const { app, cleo } = await studio();
  try {
    const { id } = await send(app, cleo, add("One"));
    app.store.create("Other");
    app.store.remove("main");
    for (const table of ["comment_authors", "comment_seen"])
      assert.equal(
        app.store.db
          .prepare(`SELECT count(*) AS n FROM ${table} WHERE id=?`)
          .get(id)!.n,
        0,
        table,
      );
  } finally {
    await app.stop();
  }
});

test("many comments don't push older versions out of the history", async () => {
  const { app, cleo } = await studio();
  try {
    const p = copy(app.store.head()!.project);
    for (let i = 0; i < 30; i++) {
      first(p).title = "Title " + i;
      app.store.save(app.store.latest(), p, "Autosave");
    }
    const saves = () =>
      app.store.db
        .prepare("SELECT count(*) AS n FROM revisions WHERE label='Autosave'")
        .get()!.n;
    const before = saves();
    for (let i = 0; i < 60; i++)
      assert.equal((await send(app, cleo, add("Note " + i))).status, 200);
    app.store.prune("main");
    assert.equal(saves(), before);
    assert.equal(stored(app).comments!.length, 60);
  } finally {
    await app.stop();
  }
});
