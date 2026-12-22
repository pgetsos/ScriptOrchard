import { freePort } from "./ports.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { openai, normalizeBase, prefix } from "../server/openai.ts";
import { outline } from "../shared/model.ts";
import { migrate } from "../server/migrate.ts";

type Seen = { path: string; auth?: string; body?: any; closed?: boolean };
// A small OpenAI-compatible server: a model list and streamed completions.
async function fakeEndpoint(key = "") {
  const seen: Seen[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const entry: Seen = {
      path: req.url || "",
      auth: req.headers.authorization,
    };
    seen.push(entry);
    if (key && req.headers.authorization !== "Bearer " + key) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
    }
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "fake-1" },
            { id: "fake-2" },
            { id: "text-embedding-small" },
          ],
        }),
      );
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      entry.body = JSON.parse(raw);
      const model = entry.body.model;
      if (model === "broken") {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({ error: { message: "Unknown model broken" } }),
        );
      }
      if (model === "json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            choices: [
              { message: { content: "Whole reply" }, finish_reason: "length" },
            ],
          }),
        );
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (data: unknown) =>
        res.write("data: " + JSON.stringify(data) + "\n\n");
      res.write(": keep-alive comment\n\n");
      send({ choices: [{ delta: { role: "assistant" } }] });
      send({ choices: [{ delta: { content: "Hello" } }] });
      if (model === "slow") {
        res.on("close", () => (entry.closed = true));
        return;
      }
      send({ choices: [{ delta: { content: " world" } }] });
      send({ choices: [{ delta: {}, finish_reason: "stop" }] });
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base =
    "http://127.0.0.1:" + (server.address() as { port: number }).port;
  return { server, seen, base };
}
const messages = [
  { role: "system", content: "Be brief." },
  { role: "user", content: "Say hello" },
];

test("base URLs are normalized and unsafe addresses are refused", () => {
  assert.equal(
    normalizeBase("http://127.0.0.1:1234"),
    "http://127.0.0.1:1234/v1",
  );
  assert.equal(
    normalizeBase(" https://openrouter.ai/api/v1/ "),
    "https://openrouter.ai/api/v1",
  );
  for (const bad of [
    "ftp://example.com/v1",
    "http://user:pw@example.com/v1",
    "http://example.com/v1?key=1",
    "not a url",
  ])
    assert.throws(() => normalizeBase(bad), bad);
});

test("environment settings, allowlist, roles and streamed replies", async () => {
  const fake = await fakeEndpoint("test-key");
  const db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  try {
    const api = openai(db, "x".repeat(20), {
      OPENAI_BASE_URL: fake.base + "/v1",
      OPENAI_API_KEY: "test-key",
      OPENAI_MODELS: "fake-2, missing",
    });
    assert.deepEqual(await api.models("owner"), [prefix + "fake-2"]);
    assert.deepEqual(await api.models("editor"), []);
    api.save({ editors: true, baseUrl: "http://elsewhere.test/v1" });
    assert.equal(api.describe().baseUrl, fake.base + "/v1");
    assert.deepEqual(await api.models("editor"), [prefix + "fake-2"]);
    assert.deepEqual(await api.models("viewer"), []);
    const deltas: string[] = [];
    const reply = await api.complete(
      "fake-2",
      messages,
      ["Source"],
      AbortSignal.timeout(5000),
      (d) => deltas.push(d),
    );
    assert.deepEqual(reply, {
      content: "Hello world",
      sources: ["Source"],
      truncated: false,
    });
    assert.deepEqual(deltas, ["Hello", " world"]);
    const sent = fake.seen.find((x) => x.body)!;
    assert.equal(sent.auth, "Bearer test-key");
    assert.equal(sent.body.stream, true);
    assert.deepEqual(sent.body.messages, messages);
    assert.match(
      (await api.complete("fake-1", messages, [], AbortSignal.timeout(5000)))
        .error!,
      /allowed list/,
    );
    const wrong = openai(db, "x".repeat(20), {
      OPENAI_BASE_URL: fake.base,
      OPENAI_API_KEY: "wrong",
    });
    await assert.rejects(
      wrong.list(true),
      /401: Invalid API key\. Check the API key/,
    );
  } finally {
    db.close();
    fake.server.close();
  }
});

test("saved settings keep the key private and report upstream errors", async () => {
  const fake = await fakeEndpoint();
  const db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  try {
    const api = openai(db, "first-secret-value");
    assert.equal(api.describe().source, "none");
    assert.deepEqual(await api.models("owner"), []);
    const saved = api.save({
      baseUrl: fake.base,
      apiKey: "sk-private-123",
      models: "",
    });
    assert.equal(saved.baseUrl, fake.base + "/v1");
    assert.equal(saved.keySaved, true);
    assert.ok(!JSON.stringify(saved).includes("sk-private-123"));
    const row = db.prepare("SELECT value FROM settings").get();
    assert.ok(!String(row?.value).includes("sk-private-123"));
    // Embedding models are left out of the chat model list.
    assert.deepEqual(await api.list(true), ["fake-1", "fake-2"]);
    assert.equal(fake.seen.at(-1)!.auth, "Bearer sk-private-123");
    const broken = await api.complete(
      "broken",
      messages,
      [],
      AbortSignal.timeout(5000),
    );
    assert.equal(
      broken.error,
      "The AI endpoint returned 400: Unknown model broken.",
    );
    assert.deepEqual(
      await api.complete("json", messages, [], AbortSignal.timeout(5000)),
      { content: "Whole reply", sources: [], truncated: true },
    );
    // Stopping a reply closes the upstream request.
    const ctl = new AbortController();
    const pending = api.complete("slow", messages, [], ctl.signal, () =>
      ctl.abort(),
    );
    await assert.rejects(pending, { name: "AbortError" });
    for (let i = 0; i < 40 && !fake.seen.at(-1)!.closed; i++) await wait(25);
    assert.ok(fake.seen.at(-1)!.closed);
    // A different WRITER_PASSWORD cannot read the stored key.
    const rotated = openai(db, "second-secret-value");
    assert.equal(rotated.describe().keyUnreadable, true);
    assert.match(
      (
        await rotated.complete(
          "fake-1",
          messages,
          [],
          AbortSignal.timeout(5000),
        )
      ).error!,
      /API key again/,
    );
    // Moving to another host drops the key instead of sending it there.
    assert.equal(
      api.save({ baseUrl: "http://127.0.0.1:9/v1" }).keySaved,
      false,
    );
    assert.equal(api.save({ baseUrl: "" }).source, "none");
    const offline = await api.complete(
      "fake-1",
      messages,
      [],
      AbortSignal.timeout(5000),
    );
    assert.match(offline.error!, /Connect an OpenAI-compatible endpoint/);
  } finally {
    db.close();
    fake.server.close();
  }
});

test("the server offers API models by role, streams chat and runs queued jobs", async () => {
  const fake = await fakeEndpoint("test-key");
  const dir = mkdtempSync(join(tmpdir(), "nw-openai-")),
    password = randomBytes(18).toString("hex"),
    port = await freePort();
  const child = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      OLLAMA_URL: "http://127.0.0.1:1",
      OPENAI_BASE_URL: fake.base + "/v1",
      OPENAI_API_KEY: "test-key",
      BACKUP_SCHEDULE: "off",
      SEED_PATH: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(child.stdout!, "data");
    const call = (path: string, cookie = "", data?: unknown, method?: string) =>
      fetch("http://127.0.0.1:" + port + "/api/" + path, {
        method: method || (data === undefined ? "GET" : "POST"),
        headers: {
          cookie,
          "X-Writer": "1",
          "Content-Type": "application/json",
          "Accept-Encoding": "gzip",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: AbortSignal.timeout(8000),
      });
    const login = async (name: string) =>
      (await call("login", "", { name, password })).headers
        .get("set-cookie")!
        .split(";")[0];
    const owner = await login("owner");
    for (const [name, role] of [
      ["editor", "editor"],
      ["viewer", "viewer"],
    ])
      assert.ok((await call("accounts", owner, { name, password, role })).ok);
    const editor = await login("editor"),
      viewer = await login("viewer");
    const models = async (cookie: string) =>
      (await (await call("models", cookie)).json()) as string[];
    assert.deepEqual(await models(owner), [
      prefix + "fake-1",
      prefix + "fake-2",
    ]);
    assert.deepEqual(await models(editor), []);
    const settings = await call("ai-endpoint", owner);
    const text = await settings.text();
    assert.ok(!text.includes("test-key"));
    assert.equal(JSON.parse(text).source, "environment");
    assert.equal((await call("ai-endpoint", editor)).status, 403);
    assert.equal(
      (await call("ai-endpoint", editor, { editors: true }, "PUT")).status,
      403,
    );
    const { rev, project } = (await (
      await call("workspace", owner)
    ).json()) as any;
    const input = {
      rev,
      scene: outline(project)[0].scene.id,
      chat: "",
      scope: "None",
      extra: [],
      auto: false,
      prompt: "Synthetic check",
      model: prefix + "fake-1",
      stream: true,
    };
    assert.equal((await call("chat", editor, input)).status, 403);
    assert.ok((await call("ai-endpoint", owner, { editors: true }, "PUT")).ok);
    assert.deepEqual(await models(editor), [
      prefix + "fake-1",
      prefix + "fake-2",
    ]);
    assert.deepEqual(await models(viewer), []);
    const streamed = await call("chat", editor, input);
    assert.equal(streamed.headers.get("content-type"), "application/x-ndjson");
    assert.equal(streamed.headers.get("content-encoding"), null);
    const lines = (await streamed.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.deepEqual(lines, [
      { delta: "Hello" },
      { delta: " world" },
      { result: { content: "Hello world", sources: [], truncated: false } },
    ]);
    const upstream = fake.seen.findLast((x) => x.body)!;
    assert.equal(upstream.body.model, "fake-1");
    assert.ok(
      JSON.stringify(upstream.body.messages).includes("Synthetic check"),
    );

    assert.ok(
      (
        await call("jobs", owner, {
          action: "enqueue",
          model: prefix + "fake-2",
          tasks: [
            {
              scene: input.scene,
              type: "Review",
              label: "Check",
              prompt: "Queued check",
            },
          ],
        })
      ).ok,
    );
    let job: any;
    for (let i = 0; i < 60; i++) {
      job = ((await (await call("jobs", owner)).json()) as any).jobs[0];
      if (job.state !== "queued" && job.state !== "working") break;
      await wait(100);
    }
    assert.equal(job.state, "ready");
    assert.equal(job.answer, "Hello world");
  } finally {
    child.kill();
    await once(child, "exit");
    fake.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
