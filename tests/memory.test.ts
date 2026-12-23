import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempDisposableSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blank, newScene, outline } from "../shared/model.ts";
import { freeze } from "../shared/schema.ts";

// A stand-in for the embedding model: texts with the same words are close.
let available = true,
  sent: string[] = [],
  budget = Infinity;
const vector = (text: string) => {
  const v = Array(24).fill(0.01);
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    let h = 7;
    for (const c of word) h = (h * 31 + c.codePointAt(0)!) % 9973;
    v[h % 24] += 1;
  }
  const length = Math.hypot(...v);
  return v.map((x) => x / length);
};
const model = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const { input } = JSON.parse(body) as { input: string[] };
  if (!available || sent.length + input.length > budget)
    return res.writeHead(500).end();
  sent.push(...input);
  res.end(JSON.stringify({ embeddings: input.map(vector) }));
});
let memory: typeof import("../server/memory.ts");
before(async () => {
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const { port } = model.address() as AddressInfo;
  process.env.OLLAMA_URL = "http://127.0.0.1:" + port;
  memory = await import("../server/memory.ts");
});
after(() => {
  memory.closeIndex();
  model.close();
  model.closeAllConnections();
});
const reset = (on: boolean) => {
  available = on;
  sent = [];
  budget = Infinity;
};
const { signal } = new AbortController();
const item = (text: string, i = 0) => ({ scene: "s" + i, label: "", text });
const texts = (found: { hits: { text: string }[] }) =>
  found.hits.map((h) => h.text);

test("short names are found by words, and only as words", async () => {
  reset(false);
  const corpus = [
    "The pivot turned and the divot flew.",
    "Ivo waited by the harbour.",
    "The harbour was quiet and the harbour was cold.",
    "Room 42 stayed locked.",
    "In 1942 the lamp went out.",
    "李明在等。",
    "राम घर गया।",
  ].map(item);
  const find = async (query: string, names?: string[]) => {
    const found = await memory.recall(corpus, query, signal, names);
    assert.equal(found.mode, "keyword");
    return texts(found);
  };
  assert.deepEqual(await find("Where is Ivo?"), [corpus[1].text]);
  assert.deepEqual(await find("where is ivo?"), []);
  assert.deepEqual(await find("where is ivo?", ["Ivo Marsh"]), [
    corpus[1].text,
  ]);
  assert.deepEqual(await find("room 42"), [corpus[3].text]);
  assert.deepEqual(await find("李明"), [corpus[5].text]);
  assert.deepEqual(await find("राम"), [corpus[6].text]);
  // One rare word says more than a common one at the start of a sentence.
  assert.equal((await find("The quiet harbour"))[0], corpus[2].text);
  assert.equal((await find("The lamp"))[0], corpus[4].text);
  assert.deepEqual(await find("a of (.*)+ $"), []);
  assert.deepEqual(await memory.recall(corpus, "  ", signal), {
    hits: [],
    mode: "empty",
  });
});

test("a manuscript of seven thousand passages is searched by meaning", async (t) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-memory-"));
  reset(true);
  const db = memory.useIndex(join(dir.path, "memory.sqlite"));
  try {
    const corpus = Array.from({ length: 7000 }, (_, i) =>
      item("Passage " + i.toString(36) + " about winter roads", i),
    );
    corpus[6543] = item("Mara hides the brass key under the lighthouse", 6543);
    const query = "Mara hides brass key lighthouse";
    const exec = t.mock.method(db, "exec");
    const found = await memory.recall(corpus, query, signal);
    // Each write waits for the disk, which can take a tenth of a second.
    const writes = exec.mock.calls.filter((c) => c.arguments[0] === "COMMIT");
    assert.ok(writes.length > 0 && writes.length < 20, writes.length + "");
    assert.equal(found.mode, "semantic");
    assert.equal(found.hits[0].scene, "s6543");
    assert.deepEqual([found.indexed, found.total], [7000, 7000]);
    // The next search only needs the question.
    sent = [];
    const again = await memory.recall(corpus, query, signal);
    assert.deepEqual(again, found);
    assert.deepEqual(sent, [query]);
    // Vectors from another model are not mixed in.
    db.exec("UPDATE embeddings SET vector=zeroblob(8) WHERE rowid<=5");
    sent = [];
    assert.deepEqual(await memory.recall(corpus, query, signal), found);
    assert.equal(sent.length, 6);
  } finally {
    memory.closeIndex();
  }
});

test("a search that can't finish uses what it has and goes on next time", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-memory-"));
  reset(true);
  memory.useIndex(join(dir.path, "memory.sqlite"));
  try {
    const corpus = Array.from({ length: 200 }, (_, i) =>
      item("Passage " + i.toString(36) + " about winter roads", i),
    );
    corpus[180] = item("Mara hides the brass key under the lighthouse", 180);
    budget = 1 + 64;
    const first = await memory.recall(corpus, "Mara lighthouse", signal);
    assert.equal(first.mode, "semantic");
    assert.equal(first.indexed, 64);
    assert.equal(first.hits[0].scene, "s180", "shared words go first");
    budget = Infinity;
    const second = await memory.recall(corpus, "Mara lighthouse", signal);
    assert.equal(second.indexed, 200);
    assert.equal(sent.length, 202);
    const stopped = AbortSignal.abort();
    await assert.rejects(memory.recall(corpus, "Mara", stopped));
  } finally {
    memory.closeIndex();
  }
});

test("vectors of edited and deleted scenes can be removed", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-memory-"));
  reset(true);
  assert.equal(memory.pruneIndex([]), 0);
  const db = memory.useIndex(join(dir.path, "memory.sqlite"));
  try {
    const p = blank();
    outline(p)[0].scene.body = "First version";
    p.acts[0].chapters[0].scenes.push({ ...newScene(), body: "Kept scene" });
    await memory.recall(memory.passages(p), "scene", signal);
    outline(p)[0].scene.body = "Second version";
    await memory.recall(memory.passages(p), "scene", signal);
    const count = () =>
      db.prepare("SELECT count(*) AS n FROM embeddings").get();
    assert.equal(count()!.n, 3);
    assert.equal(memory.pruneIndex([p, undefined]), 1);
    assert.equal(count()!.n, 2);
    // A frozen scene is cut up once, a changed copy again.
    const frozen = freeze(structuredClone(p));
    assert.deepEqual(memory.passages(frozen), memory.passages(p));
    assert.equal(memory.passages(frozen)[0].text, "Second version");
    const next = {
      ...frozen,
      acts: structuredClone(frozen.acts),
    };
    outline(next)[0].scene.body = "Third version";
    assert.equal(memory.passages(next)[0].text, "Third version");
    assert.equal(memory.pruneIndex([]), 2);
  } finally {
    memory.closeIndex();
  }
});
