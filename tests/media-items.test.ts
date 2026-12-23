import test from "node:test";
import assert from "node:assert/strict";
import { freshGame, line } from "../shared/game.ts";
import { itemsWith, mediaItems } from "../shared/mediaItems.ts";
import { itemsText } from "../src/mediaNames.ts";
import { id, outline, type Entry } from "../shared/model.ts";
import { discard } from "../shared/trash.ts";
import { mediaIds, scenePictures } from "../server/media.ts";
import { templateProject } from "../server/projects.ts";
import { startApp } from "./inProcess.ts";

const file = (n: number) => "0123456789abcde" + n;
const entry = (title: string, more: Partial<Entry>): Entry => ({
  id: id(),
  title,
  category: "Character",
  aliases: [],
  tags: [],
  always: false,
  manual: false,
  body: "",
  ...more,
});

test("every stored file has the name of what shows it", () => {
  const p = templateProject("novel");
  p.publishing = { ...p.publishing, cover: "media:" + file(0) } as never;
  const original = id(),
    drawing = id();
  p.entries = [
    entry("Ada", { portrait: "media:" + file(1), imageId: original }),
    entry("Ben", { portrait: "media:" + file(2) }),
    entry("Cy", { portrait: "data:image/png;base64,iVBORw0KGgo=" }),
  ];
  discard(p, p.entries[1].id);
  p.maps = [{ id: id(), title: "", image: drawing, pins: [] }];
  p.game = freshGame();
  p.game.lines = [
    {
      ...line(""),
      text: "Who goes there? ".repeat(9),
      audio: "media:" + file(3),
      takes: { de: { audio: "media:" + file(4) } },
    },
  ];
  const { scene } = outline(p)[0];
  Object.assign(scene, {
    title: "Dusk",
    html: true,
    body: `<p><img src="/api/media/${file(5)}"></p>`,
  });
  p.conflicts = [
    { id: id(), mine: `{"portrait":"media:${file(6)}"}`, theirs: "" },
  ] as never;

  const all = mediaItems(p);
  // The server knows of the same files.
  assert.deepEqual(
    [...all.keys()].sort(),
    [...mediaIds(p), ...scenePictures(p)].sort(),
  );
  const items = itemsWith(p, all.keys());
  assert.deepEqual(
    items.map((x) => x.kind),
    ["cover", "portrait", "portrait", "map", "recording", "picture", "edit"],
  );
  assert.equal(
    itemsText(items),
    `the cover, the portrait of “Ada”, the portrait of “Ben”, the map “Untitled”, the recording of “${"Who goes there? ".repeat(9).slice(0, 60)}…”, and 2 more`,
  );
  assert.equal(
    itemsText(itemsWith(p, [file(5), file(6), "strange"])),
    "a picture in “Dusk”, an edit that waits for a decision, and a picture or recording",
  );
  assert.equal(
    itemsText(items.slice(1, 2), 30),
    "the portrait of “Ada” and 29 more",
  );
});

test("an imported copy of the open project gets the files that are still there", async (t) => {
  const app = await startApp();
  t.after(() => app.stop());
  const owner = await app.login("owner"),
    { store } = app;
  const here = file(1),
    shown = file(2),
    gone = file(3);
  for (const id of [here, shown])
    store.db
      .prepare("INSERT INTO media VALUES('main',?,?,?,?)")
      .run(id, "Picture", "image/png", Buffer.from(id));
  const project = store.load()!.project;
  project.entries = [
    entry("Ada", { portrait: "media:" + here }),
    entry("Ben", { portrait: "media:" + gone }),
  ];
  Object.assign(outline(project)[0].scene, {
    html: true,
    body: `<p><img src="/api/media/${shown}"></p>`,
  });
  const data = { format: "ScriptOrchard/1", project, media: [] };
  const send = (more: object) =>
    app.call("/api/projects/portable", owner, { ...data, ...more });
  assert.equal((await send({})).status, 400);
  const made = await send({ incomplete: true });
  assert.equal(made.status, 200);
  const { id: book } = await made.json();
  assert.deepEqual(
    store.db
      .prepare("SELECT id,CAST(body AS TEXT) AS body FROM media WHERE book=?")
      .all(book)
      .map((x) => [x.id, x.body])
      .sort(),
    [
      [here, here],
      [shown, shown],
    ],
  );
});
