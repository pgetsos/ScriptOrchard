import test from "node:test";
import assert from "node:assert/strict";
import { signed } from "../server/authors.ts";
import { presence } from "../server/live.ts";
import { blank, newScene, type Project, type Scene } from "../shared/model.ts";
import { copy } from "../shared/patch.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

type Note = NonNullable<Scene["comments"]>[number];
const note = (id: string, author: string, body = "Words of " + id): Note => ({
  id,
  author,
  body,
  quote: "",
  from: 0,
  resolved: false,
});
const first = (p: Project) =>
  p.acts[0].chapters[0].scenes[0] as Scene & { comments: Note[] };
const tracked = (author: string, date = "2026-01-01") => ({
  author,
  date,
  body: "Before",
  html: false,
});
function sample() {
  const p = blank();
  first(p).comments = [note("ann", "Ann"), note("ben", "Ben")];
  first(p).tracking = tracked("Ann");
  return p;
}
/** The first scene after Ben stored a changed copy of the sample. */
function store(change: (scene: Scene, p: Project) => void, brought = false) {
  const old = sample(),
    next = copy(old);
  change(first(next), next);
  return first(signed(next, [old], "Ben", brought));
}

test("comments keep their author and new ones get the signed-in name", () => {
  const scene = store((x) => {
    x.comments![0] = { ...x.comments![0], author: "Ben", body: "Changed" };
    x.comments![1].body = "My own, better";
    x.comments!.push(note("new", "Ann"), note("mine", "Ben"));
  });
  assert.deepEqual(
    scene.comments!.map((n) => [n.id, n.author, n.body]),
    [
      ["ann", "Ann", "Words of ann"],
      ["ben", "Ben", "My own, better"],
      ["new", "Ben", "Words of new"],
      ["mine", "Ben", "Words of mine"],
    ],
  );
});

test("anybody who can edit may resolve and move a comment", () => {
  const old = sample(),
    next = copy(old);
  Object.assign(first(next).comments![0], { resolved: true, from: 12 });
  assert.equal(signed(next, [old], "Ben"), next);
});

test("tracked changes belong to whoever starts them", () => {
  assert.equal(
    store((x) => (x.tracking!.author = "Ben")).tracking!.author,
    "Ann",
  );
  // Accepting some changes moves the starting point and keeps the author.
  const accepted = store((x) => (x.tracking!.body = "Later"));
  assert.deepEqual(
    [accepted.tracking!.author, accepted.tracking!.body],
    ["Ann", "Later"],
  );
  const restarted = store((x) => (x.tracking = tracked("Ann", "2026-02-02")));
  assert.equal(restarted.tracking!.author, "Ben");
});

test("undo, moved and copied scenes keep the names in their comments", () => {
  const old = sample(),
    without = copy(old);
  first(without).comments = [];
  delete first(without).tracking;
  // Undo brings back what an earlier version had.
  assert.equal(signed(old, [without, old], "Ben"), old);
  // To the trash and back, to another chapter.
  const trashed = copy(old);
  trashed.acts[0].chapters[0].scenes.push(newScene());
  const [scene] = trashed.acts[0].chapters[0].scenes.splice(0, 1);
  trashed.trash = [
    { id: "t", kind: "Scene", parent: "", index: 0, item: scene },
  ];
  assert.equal(signed(trashed, [old], "Ben"), trashed);
  assert.equal(signed(copy(old), [trashed], "Ben").trash, undefined);
  assert.equal(
    first(signed(copy(old), [trashed], "Ben")).comments![0].author,
    "Ann",
  );
  const doubled = copy(old);
  doubled.acts[0].chapters[0].scenes.push({
    ...newScene(),
    comments: [note("copy", "Ann", "Words of ann")],
  });
  assert.equal(signed(doubled, [old], "Ben"), doubled);
});

test("comments from a file name their author and who brought them", () => {
  const scene = store((x) => {
    x.comments!.push(note("new", "Cleo"), note("none", ""));
    x.tracking = tracked("Cleo", "2025-05-05");
  }, true);
  assert.deepEqual(
    scene.comments!.slice(2).map((n) => n.author),
    ["Cleo (added by Ben)", "Ben"],
  );
  assert.equal(scene.tracking!.author, "Cleo (added by Ben)");
  const again = store(
    (x) => x.comments!.push(note("new", "Cleo (added by Ben)")),
    true,
  );
  assert.equal(again.comments![2].author, "Cleo (added by Ben)");
});

const read = async (app: RunningApp, cookie: string) =>
  (await app.call("/api/project", cookie)).json();
test("the server signs the comments of editors and trusts the owner", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      ben = await app.person("ben", "editor");
    const put = async (cookie: string, body: unknown) =>
      (await app.call("/api/project", cookie, body, "PUT")).json();
    const names = (p: Project) => first(p).comments!.map((n) => n.author);
    let now = await read(app, owner);
    first(now.project).comments = [note("one", "Pen name")];
    const { rev } = await put(owner, now);
    now = await read(app, ben);
    assert.deepEqual(names(now.project), ["Pen name"]);
    first(now.project).comments[0].body = "Changed";
    first(now.project).comments.push(note("two", "Pen name"));
    const saved = await put(ben, { ...now, rev });
    assert.deepEqual(names(saved.project), ["Pen name", "ben"]);
    now = await read(app, owner);
    assert.deepEqual(now.project, saved.project);
    assert.equal(first(now.project).comments[0].body, "Words of one");
    // Nothing to correct, so the answer is short.
    first(now.project).comments[0].resolved = true;
    assert.deepEqual(Object.keys(await put(ben, now)), ["rev"]);
  } finally {
    await app.stop();
  }
});

test("a tab cannot take the place of somebody else's", () => {
  const peers = presence(3);
  const at = (name: string) => ({
    name,
    book: "main",
    scene: "s",
    from: 1,
    to: 2,
  });
  peers.seen("session-a", "tab", at("Ann"));
  peers.seen("session-b", "tab", at("Ben"));
  const seen = peers.others("main", "session-c", "tab");
  assert.deepEqual(seen.names.sort(), ["Ann", "Ben"]);
  assert.equal(new Set(seen.cursors.map((c) => c.id)).size, 2);
  assert.ok(!JSON.stringify(seen).includes("session"));
  // Your own other tab counts, this one does not.
  assert.deepEqual(peers.others("main", "session-a", "tab").names, ["Ben"]);
  // Making up tab names does not fill the list.
  for (let i = 0; i < 50; i++) peers.seen("session-b", "t" + i, at("Ben"));
  assert.equal(peers.others("main", "session-c", "tab").names.length, 4);
  assert.deepEqual(
    peers.others("main", "session-c", "tab", Date.now() + 60000).names,
    [],
  );
});
