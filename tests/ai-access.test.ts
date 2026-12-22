import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../server/migrate.ts";
import { recall } from "../server/memory.ts";
import { aiAccess } from "../server/usage.ts";
import { outline } from "../shared/model.ts";
import { serve, testFolder, writerPassword } from "./serve.ts";

test("the owner decides who uses AI, how often, and sees who did", async (t) => {
  let asked = 0;
  const model = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET")
      return res.end(JSON.stringify({ data: [{ id: "fake" }] }));
    asked++;
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "Hello" }, finish_reason: "stop" }],
      }),
    );
  }).listen(0, "127.0.0.1");
  await once(model, "listening");
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    model.close();
    remove();
  });
  s.services.endpoint.save({
    baseUrl: "http://127.0.0.1:" + (model.address() as AddressInfo).port,
    editors: true,
  });
  const owner = await s.login();
  await s.add(owner, "mara");
  await s.add(owner, "ivo", "viewer");
  const mara = await s.login("mara", writerPassword),
    ivo = await s.login("ivo", writerPassword);
  const { rev, project } = await s.json("workspace", owner);
  const ask = (cookie: string, path = "chat") =>
    s.call(path, cookie, {
      rev,
      scene: outline(project)[0].scene.id,
      chat: "",
      model: "API · fake",
      prompt: "Hello",
      scope: "None",
      extra: [],
      auto: false,
    });
  const set = (data: unknown, cookie = owner) =>
    s.call("ai-access", cookie, data, "PUT");

  // Nothing changes for an existing workspace.
  assert.deepEqual(await s.json("ai-access", owner), {
    roles: { editor: true },
    daily: 0,
    usage: [],
  });
  assert.equal((await ask(mara)).status, 200);
  assert.deepEqual(await s.json("ai-access", mara), {
    allowed: true,
    daily: 0,
    used: 1,
  });
  assert.equal((await s.json("ai-access", ivo)).allowed, false);
  assert.equal((await set({ daily: 1 }, mara)).status, 403);
  for (const daily of [-1, 1.5, "7", 1e9, null])
    assert.equal((await set({ daily })).status, 400, String(daily));

  assert.equal((await set({ daily: 2 })).status, 200);
  // At the same moment only as many as are left get through.
  const results = await Promise.all([ask(mara), ask(mara), ask(mara)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429, 429]);
  const refused = results.find((r) => r.status === 429)!;
  assert.match(
    ((await refused.json()) as any).error,
    /today’s limit of 2 AI requests\./,
  );
  assert.equal((await ask(mara, "prompt")).status, 200, "a preview is free");
  for (let i = 0; i < 3; i++) assert.equal((await ask(owner)).status, 200);
  assert.equal(asked, 5);
  assert.deepEqual((await s.json("ai-access", owner)).usage, [
    { name: "owner", today: 3, week: 3, month: 3 },
    { name: "mara", today: 2, week: 2, month: 2 },
  ]);

  assert.equal((await set({ roles: { editor: false } })).status, 200);
  assert.deepEqual(await s.json("models", mara), []);
  assert.deepEqual(await s.json("models", owner), ["API · fake"]);
  assert.equal((await ask(mara)).status, 403);
  assert.equal(asked, 5);
  assert.deepEqual((await s.json("ai-access", owner)).daily, 2, "kept");
  const audit = JSON.stringify(await s.json("audit", owner));
  assert.match(audit, /Owner only · 2 requests a day/);

  await s.call("accounts", owner, { name: "mara", remove: true });
  assert.equal((await s.json("ai-access", owner)).usage.length, 1);
});

test("usage counts days, weeks and months, and old days are forgotten", () => {
  using db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  const ai = aiAccess(db);
  const day = (back: number) =>
    new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  for (const [back, n] of [
    [0, 1],
    [6, 10],
    [7, 100],
    [29, 1000],
    [30, 10000],
    [91, 5],
  ])
    db.prepare("INSERT INTO ai_usage VALUES('mara',?,?)").run(day(back), n);
  assert.deepEqual(
    ai.usage().map((x) => ({ ...x })),
    [{ name: "mara", today: 1, week: 11, month: 1111 }],
  );
  assert.equal(db.prepare("SELECT count(*) n FROM ai_usage").get()!.n, 5);
});

test("search falls back to words when AI is off for a writer", async () => {
  const corpus = [{ text: "A lantern in the rain", label: "Scene" }];
  assert.deepEqual(
    await recall(
      corpus as any,
      "lantern",
      new AbortController().signal,
      [],
      false,
    ),
    { mode: "keyword", hits: corpus },
  );
});
