import { after, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./inProcess.ts";
import { png, written } from "./manuscripts.ts";

const app = await startApp();
after(() => app.stop());
const owner = await app.login();
const picture = (id: string) =>
  `<figure><img src="/api/media/${id}" alt="x"></figure>`;
const add = (id: string) =>
  app.store.db
    .prepare("INSERT OR REPLACE INTO media VALUES('main',?,?,?,?)")
    .run(id, "Picture", "image/png", Buffer.concat([png, Buffer.from(id)]));
/** A scene with a picture in its text, and others only writers know about. */
function project() {
  const p = written("Tides", "<p>One</p>" + picture("shown-0001"));
  const [scene] = p.acts[0].chapters[0].scenes;
  scene.tracking = {
    author: "Ann",
    date: "2026",
    body: scene.body,
    html: true,
  };
  scene.body += picture("suggested-1");
  scene.drafts = [
    { id: "d", title: "Old", body: picture("draft-0001"), html: true },
  ];
  return p;
}
for (const id of ["shown-0001", "suggested-1", "draft-0001", "unused-001"])
  add(id);

test("readers see the pictures of the text they can read, and no others", async () => {
  app.store.save(app.store.latest(), project(), "Autosave");
  const viewer = await app.person("reader", "viewer");
  const status = async (id: string, cookie: string) =>
    (await app.call("/api/media/" + id, cookie)).status;
  assert.equal(await status("shown-0001", viewer), 200);
  for (const id of ["suggested-1", "draft-0001", "unused-001"]) {
    assert.equal(await status(id, viewer), 404, id);
    assert.equal(await status(id, owner), 200, id);
  }
  const list = await (await app.call("/api/media", viewer)).json();
  assert.deepEqual(
    list.map((x: { id: string }) => x.id),
    ["shown-0001"],
  );
});

test("a portable file carries the pictures of scenes and drafts", async () => {
  const p = project();
  // Copied from another project: nothing to carry, and no reason to fail.
  p.acts[0].chapters[0].scenes[0].body += picture("elsewhere-1");
  app.store.save(app.store.latest(), p, "Autosave");
  const file = await (await app.call("/api/portable", owner)).json();
  const ids = file.media.map((x: { id: string }) => x.id).sort();
  assert.deepEqual(ids, ["draft-0001", "shown-0001", "suggested-1"]);
  const { unpack } = await import("../server/portable.ts");
  assert.equal(unpack(file).files.length, 3);
  // Files made before pictures were carried still open.
  assert.equal(unpack({ ...file, media: [] }).files.length, 0);
  assert.throws(() =>
    unpack({ ...file, media: [...file.media, file.media[0]] }),
  );
  const stray = { ...file.media[0], id: "unused-001" };
  assert.throws(() => unpack({ ...file, media: [stray] }));
});
