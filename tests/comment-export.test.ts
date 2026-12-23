import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { word } from "../server/word.ts";
import { fromWord } from "../server/read-word.ts";
import { startApp } from "./inProcess.ts";
import { written } from "./manuscripts.ts";

const parts = (file: Uint8Array) => {
  const files = unzipSync(file);
  return (name: string) => (files[name] ? strFromU8(files[name]) : "");
};

test("Word files keep replies with their comment, and dates", async () => {
  const p = written("Notes", "<p>The gate was open.</p>");
  const reply = (id: string, author: string) => ({
    id,
    author,
    at: "2026-03-02T10:00:00.000Z",
    body: "Reply " + id,
  });
  p.acts[0].chapters[0].scenes[0].comments = [
    {
      id: "a",
      quote: "gate",
      from: 5,
      body: "Which?",
      author: "Ann",
      resolved: false,
      at: "2026-03-01T10:00:00.000Z",
      replies: [reply("one", "Ben"), reply("two", "Cleo (guest)")],
    },
    {
      id: "b",
      quote: "open",
      from: 14,
      body: "Older",
      author: "Ann",
      resolved: false,
    },
  ];
  const file = await word(p, { comments: true }),
    read = parts(file);
  const comments = read("word/comments.xml");
  assert.equal(comments.match(/<w:comment /g)!.length, 4);
  assert.match(comments, /w:date="2026-03-01T10:00:00/);
  assert.match(comments, /w:author="Cleo \(guest\)"/);
  // Word shows a reply under its comment when it names the parent.
  const extended = read("word/commentsExtended.xml");
  assert.equal(extended.match(/w15:paraIdParent=/g)!.length, 2);
  const body = read("word/document.xml");
  assert.equal(body.match(/<w:commentReference /g)!.length, 4);
  assert.equal((await fromWord(file)).acts.length, 1);
});

test("each person's export has the comments they may see", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    await app.person("ann", "editor");
    const cleo = await app.person("cleo", "viewer"),
      vera = await app.person("vera", "viewer");
    app.services.access.assign("cleo", "main", "commenter");
    const p = written("Notes", "<p>The gate was open.</p>"),
      scene = p.acts[0].chapters[0].scenes[0].id;
    app.store.save(app.store.latest(), p, "Import");
    for (const body of ["Open question", "Settled matter"]) {
      const r = await app.call("/api/comments", owner, {
        action: "add",
        scene,
        body,
      });
      const { id } = (await r.json()) as { id: string };
      if (body.startsWith("Settled"))
        await app.call("/api/comments", owner, {
          action: "resolve",
          id,
          resolved: true,
        });
    }
    // One after the other, so that a stored file of one could reach another.
    for (const ask of [
      (cookie: string) => app.call("/api/word?comments=1", cookie),
      (cookie: string) =>
        app.call("/api/export", cookie, { format: "word", comments: true }),
    ]) {
      const seen = [];
      for (const cookie of [owner, cleo, vera, cleo, owner]) {
        const r = await ask(cookie);
        assert.equal(r.status, 200);
        const xml = parts(new Uint8Array(await r.arrayBuffer()))(
          "word/comments.xml",
        );
        assert.ok(!xml.includes("Settled"));
        seen.push(xml.includes("Open question"));
      }
      assert.deepEqual(seen, [true, true, false, true, true]);
    }
  } finally {
    await app.stop();
  }
});
