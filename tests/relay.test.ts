import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { desktop } from "../server/relay.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
test("paired desktop accepts only its compute key and returns streamed local results", async () => {
  const root = mkdtempSync(join(tmpdir(), "nw-relay-")),
    app = express();
  const relay = desktop(app, root, true);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const endpoint =
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/api/compute/";
    const send = (op: string, data: object) =>
      fetch(endpoint + op, {
        method: "POST",
        headers: {
          "X-Compute": readFileSync(join(root, "compute.key"), "utf8"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      });
    assert.equal(
      (await fetch(endpoint + "pull", { method: "POST" })).status,
      403,
    );
    await send("pull", { models: ["local"] });
    assert.deepEqual(relay.models(), ["local"]);
    const chunks: string[] = [];
    const result = relay.run({ kind: "chat" }, AbortSignal.timeout(3000), (s) =>
      chunks.push(s),
    );
    const { id } = (await (
      await send("pull", { models: ["local"] })
    ).json()) as { id: string };
    await send("result", { id, chunk: "ok" });
    await send("result", { id, reply: { content: "ok" } });
    assert.deepEqual(chunks, ["ok"]);
    assert.equal((await result).content, "ok");
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
