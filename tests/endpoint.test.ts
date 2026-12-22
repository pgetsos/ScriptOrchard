import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { openai } from "../server/openai.ts";

process.env.LOG_LEVEL = "error";
async function connect(answer: RequestListener) {
  const server = createServer(answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const api = openai(db, "secret", {
    OPENAI_BASE_URL: base + "/v1",
    OPENAI_API_KEY: "key",
  });
  return {
    base,
    list: () => api.list(true),
    chat: (delta?: (text: string) => void) =>
      api.complete(
        "m",
        [{ role: "user", content: "Hi" }],
        [],
        AbortSignal.timeout(20000),
        delta,
      ),
    stop() {
      server.closeAllConnections();
      server.close();
      db.close();
    },
  };
}

test("a redirect is reported and never followed", async () => {
  const seen: string[] = [];
  const api = await connect((req, res) => {
    seen.push(req.url!);
    res.writeHead(req.method === "GET" ? 302 : 307, { Location: "/elsewhere" });
    res.end("moved");
  });
  try {
    await assert.rejects(api.list(), /redirects to another address/);
    assert.match((await api.chat()).error!, /redirects to another address/);
    assert.deepEqual(seen, ["/v1/models", "/v1/chat/completions"]);
  } finally {
    api.stop();
  }
});

test("a page instead of data is named, and its text stays away", async () => {
  const api = await connect((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<h1>Router login SECRET</h1>");
  });
  try {
    await assert.rejects(api.list(), /answered with a page or file/);
    const { error, content } = await api.chat();
    assert.match(error!, /answered with a page or file/);
    assert.ok(!error!.includes("SECRET") && content === undefined);
  } finally {
    api.stop();
  }
});

test("JSON is read whatever a service calls it", async () => {
  for (const type of [
    "",
    "text/plain",
    "application/vnd.api+json",
    "application/json",
  ]) {
    const api = await connect((req, res) => {
      if (type) res.setHeader("Content-Type", type);
      res.end(
        JSON.stringify(
          req.method === "GET"
            ? { data: [{ id: "m" }] }
            : { choices: [{ message: { content: "Hello" } }] },
        ),
      );
    });
    try {
      assert.deepEqual(await api.list(), ["m"], type);
      assert.equal((await api.chat()).content, "Hello", type);
    } finally {
      api.stop();
    }
  }
});

test("an answer without end is cut off", async () => {
  let sent = 0;
  const api = await connect((req, res) => {
    const chat = req.method === "POST";
    res.writeHead(chat ? 200 : 500, {
      "Content-Type": chat ? "text/event-stream" : "text/plain",
    });
    const part = Buffer.alloc(256 * 1024, "x");
    const more = () => {
      if (res.destroyed) return;
      sent += part.length;
      if (res.write(part)) setImmediate(more);
      else res.once("drain", more);
    };
    more();
  });
  try {
    await assert.rejects(api.list(), /returned 500/);
    assert.ok(sent < 8e6, "read " + sent);
    sent = 0;
    assert.match((await api.chat()).error!, /interrupted/);
    assert.ok(sent < 20e6, "read " + sent);
  } finally {
    api.stop();
  }
});
