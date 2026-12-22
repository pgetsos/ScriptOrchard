import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { unzipSync } from "fflate";
import * as Y from "yjs";
import { can } from "../server/access.ts";
import { startApp, until, type RunningApp } from "./inProcess.ts";
import { fullProject, media, open, secret } from "./readerProject.ts";

const png = (text: string) =>
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    randomBytes(16),
    Buffer.from(text),
  ]);
/** A workspace whose only project has text in every field. */
async function fill(app: RunningApp) {
  const add = app.store.db.prepare("INSERT INTO media VALUES('main',?,?,?,?)");
  for (const [name, id] of Object.entries(media)) {
    const seen = name !== "trashed" && name !== "unused";
    const text = seen ? open : secret;
    add.run(id, text + " " + name, "image/png", png(text));
  }
  const rev = app.store.save(app.store.latest(), fullProject(), "Autosave")!;
  // A shared draft of the first scene.
  const doc = new Y.Doc();
  doc.getText("t").insert(0, secret);
  app.store.db
    .prepare("INSERT INTO rooms VALUES('main','s1',?,?)")
    .run(String(rev), Buffer.from(Y.encodeStateAsUpdate(doc)));
  return rev;
}
/** Everything in an answer that can hold text, also inside archives. */
function readable(body: Buffer) {
  if (body.subarray(0, 2).toString() !== "PK") return body.toString("latin1");
  return Object.values(unzipSync(body))
    .map((x) => Buffer.from(x).toString())
    .join("\n");
}

test("no route tells a viewer what belongs to the writers", async () => {
  const app = await startApp();
  try {
    const rev = await fill(app);
    const viewer = await app.person("reader", "viewer"),
      editor = await app.person("writer", "editor");
    app.store.db
      .prepare("INSERT INTO audit VALUES(?,'main','writer','Uploaded',?)")
      .run(Date.now(), secret);
    // Every address that answers a GET, so a new route is covered as well.
    const routes = (app.app.router.stack as any[])
      .filter(
        (layer) =>
          layer.route && (layer.route.methods.get || layer.route.methods._all),
      )
      .flatMap((layer) => [layer.route.path].flat() as string[]);
    assert.ok(routes.length > 25, "found " + routes.length);
    const answers: Record<string, number> = {};
    let leaks = 0;
    for (const route of routes) {
      if (route === "/api/changes") continue;
      const paths = route.includes("/media/:id")
        ? Object.values(media).map((id) => route.replace(":id", id))
        : [
            route
              .replace(":scene", "s1")
              .replace(":id", String(rev))
              .replace(":name", "x"),
          ];
      for (const path of paths)
        for (const query of ["", "?rev=0&client=x"]) {
          const r = await app.call(path + query, viewer);
          const text = readable(Buffer.from(await r.arrayBuffer()));
          assert.ok(!text.includes(secret), path + query);
          answers[path] = r.status;
          const all = await app.call(path + query, editor);
          if (readable(Buffer.from(await all.arrayBuffer())).includes(secret))
            leaks++;
        }
    }
    assert.ok(leaks > 10, "editors still get everything");
    for (const path of [
      "/api/history",
      "/api/history/" + rev,
      "/api/backup",
      "/api/portable",
      "/api/room/s1",
      "/api/activity",
      "/api/audit",
      "/api/copies",
      "/api/backup-health",
      "/api/accounts",
      "/api/jobs",
      "/api/ai-endpoint",
    ])
      assert.equal(answers[path], 403, path);
    for (const path of [
      "/api/project",
      "/api/workspace",
      "/api/live",
      "/api/projects",
      "/api/media",
      "/api/pdf",
      "/api/epub",
      "/api/word",
      "/api/manuscript",
    ])
      assert.equal(answers[path], 200, path);
    for (const [name, id] of Object.entries(media))
      assert.equal(
        answers["/api/media/" + id],
        name === "trashed" || name === "unused" ? 404 : 200,
        name,
      );
    const list = await (await app.call("/api/media", viewer)).json();
    assert.equal(list.length, Object.keys(media).length - 2);
    const text = await (await app.call("/api/manuscript", viewer)).text();
    assert.ok(text.includes(open + " accepted text"));
    // Nothing can be changed, and search over the writers' notes is closed.
    for (const [method, path] of [
      ["PUT", "/api/project"],
      ["POST", "/api/recall"],
      ["POST", "/api/passages"],
      ["POST", "/api/room/s1"],
      ["POST", "/api/media"],
      ["POST", "/api/chat"],
      ["POST", "/api/prompt"],
      ["HEAD", "/api/history"],
    ])
      assert.equal(
        (
          await app.call(
            path,
            viewer,
            method === "HEAD" ? undefined : { rev, query: "x" },
            method,
          )
        ).status,
        403,
        path,
      );
  } finally {
    await app.stop();
  }
});

test("live streams and presence keep the writers' desk from viewers", async () => {
  const app = await startApp();
  try {
    const rev = await fill(app);
    const viewer = await app.person("reader", "viewer"),
      editor = await app.person("writer", "editor");
    const [seen, full] = [await app.listen(viewer), await app.listen(editor)];
    const doc = new Y.Doc();
    doc.getText("t").insert(0, secret);
    const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
    const r = await app.call("/api/room/s1", editor, {
      base: String(rev),
      update,
    });
    assert.equal(r.status, 200);
    await until(() => full.text.includes("event: room"));
    app.services.live.changed("main");
    await until(
      () =>
        seen.text.includes("data: changed") &&
        full.text.includes("data: changed"),
    );
    assert.ok(!seen.text.includes("room"));
    assert.ok(!seen.text.includes(update));

    const live = (cookie: string, query: string) =>
      app.call("/api/live?" + query, cookie).then((x) => x.json());
    await live(editor, "client=a&scene=s1&from=3&to=9&rev=" + rev);
    const forViewer = await live(viewer, "client=b&scene=s1&from=1&to=2&rev=0");
    assert.deepEqual(forViewer.names, ["writer"]);
    assert.deepEqual(forViewer.cursors, []);
    assert.equal(forViewer.role, "viewer");
    assert.equal(forViewer.project.chats.length, 0);
    const forEditor = await live(editor, "client=a&scene=s1&rev=" + rev);
    assert.deepEqual(forEditor.names, ["reader"]);
    assert.deepEqual(forEditor.cursors, []);
    assert.equal(forEditor.project, undefined);
    seen.close();
    full.close();
  } finally {
    await app.stop();
  }
});

test("only roles that work on a project have the desk", () => {
  assert.deepEqual(
    (["viewer", "editor", "owner"] as const).map((role) => can(role, "desk")),
    [false, true, true],
  );
});

test("streams end at once when somebody loses their access", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const other = app.store.create("Other");
    const change = (body: object) =>
      app.call("/api/accounts", owner, { project: "main", ...body });
    const ends = async (stream: { ended: boolean }) => {
      const start = Date.now();
      await until(() => stream.ended, 3000);
      assert.ok(Date.now() - start < 3000);
    };
    const [ann, ben, cleo, dora] = await Promise.all(
      ["ann", "ben", "cleo", "dora"].map((name) => app.person(name, "editor")),
    );
    app.services.access.assign("dora", other, "editor");
    const streams = {
      ann: await app.listen(ann),
      ben: await app.listen(ben),
      cleo: await app.listen(cleo),
      dora: await app.listen(dora, other),
      owner: await app.listen(owner),
    };
    assert.equal((await change({ name: "ann", remove: true })).status, 200);
    await ends(streams.ann);
    // An editor who becomes a reader opens a new stream, without shared drafts.
    assert.equal(
      (await change({ name: "ben", permission: "viewer" })).status,
      200,
    );
    await ends(streams.ben);
    assert.equal((await app.call("/api/logout", cleo, {})).status, 200);
    await ends(streams.cleo);
    assert.equal(
      (
        await app.call(
          "/api/projects/" + other,
          owner,
          { title: "Other" },
          "DELETE",
        )
      ).status,
      200,
    );
    await ends(streams.dora);
    assert.equal(streams.owner.ended, false);
    const again = await app.listen(ben);
    assert.equal(again.status, 200);
    app.services.live.send("main", "room", { scene: "s" }, "desk");
    app.services.live.changed("main");
    await until(
      () =>
        again.text.includes("changed") &&
        streams.owner.text.includes("changed"),
    );
    assert.ok(streams.owner.text.includes("event: room"));
    assert.ok(!again.text.includes("event: room"));
    again.close();
    streams.owner.close();
  } finally {
    await app.stop();
  }
});
