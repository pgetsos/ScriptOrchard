import { freePorts } from "./ports.ts";
import { outline } from "../shared/model.ts";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { desktop } from "../server/relay.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";

const [port] = await freePorts(1);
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

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
test("only an owner can discover and use paired subscription models", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-pair-")),
    password = randomUUID();
  const child = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      DESKTOP_COMPUTE: "1",
      OLLAMA_URL: "http://127.0.0.1:1",
      SEED_PATH: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(child.stdout, "data");
    const key = readFileSync(join(dir, "compute.key"), "utf8");
    const request = (path: string, cookie = "", data?: object) =>
      fetch(`http://127.0.0.1:${port}/api/` + path, {
        method: data ? "POST" : "GET",
        headers: {
          cookie,
          "X-Writer": "1",
          "Content-Type": "application/json",
          ...(path.startsWith("compute/") ? { "X-Compute": key } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
        signal: AbortSignal.timeout(6000),
      });
    const login = async (name: string) =>
      (await request("login", "", { name, password })).headers
        .get("set-cookie")!
        .split(";")[0];
    const owner = await login("owner");
    assert.equal((await request("compute/check", "", {})).status, 204);
    assert.equal(
      ((await (await request("providers", owner)).json()) as any).relay,
      "waiting",
    );
    assert.ok(
      (
        await request("accounts", owner, {
          name: "editor",
          password,
          role: "editor",
        })
      ).ok,
    );
    const editor = await login("editor");
    const models = ["Claude \u00b7 Sonnet", "ChatGPT \u00b7 Codex"];
    const pull = async (more = {}) =>
      (
        await request("compute/pull", "", {
          models: [],
          local: false,
          subscriptions: {
            chatgpt: true,
            anthropic: true,
            models,
            version: "0.8.1",
          },
          ...more,
        })
      ).json() as Promise<any>;
    await pull();
    assert.equal((await request("models")).status, 401);
    assert.deepEqual(await (await request("models", owner)).json(), models);
    assert.deepEqual(await (await request("models", editor)).json(), []);
    assert.deepEqual(await (await request("providers", editor)).json(), {
      bridge: false,
    });
    assert.equal(
      ((await (await request("providers", owner)).json()) as any).remote,
      true,
    );
    const { rev, project } = (await (
      await request("workspace", owner)
    ).json()) as any;
    for (const model of models) {
      const input = {
        rev,
        scene: outline(project)[0].scene.id,
        chat: "",
        scope: "None",
        extra: [],
        auto: false,
        prompt: "Synthetic check",
        model,
      };
      await request("chat", editor, input);
      assert.equal(await pull(), null);
      const pending = request("chat", owner, input);
      let job;
      for (let i = 0; i < 30 && !job; i++) {
        await wait(25);
        job = await pull();
      }
      assert.equal(job?.work.model, model);
      assert.ok(JSON.stringify(job.work.messages).includes(input.prompt));
      await request("compute/result", "", {
        id: job.id,
        reply: { content: "Ready" },
      });
      assert.deepEqual(await (await pending).json(), { content: "Ready" });
      assert.deepEqual(await pull({ active: job.id, busy: true }), {
        cancel: job.id,
      });
    }
    await request("compute/pull", "", { models: [] });
    assert.equal(
      ((await (await request("providers", owner)).json()) as any).relay,
      "local-only",
    );
    assert.deepEqual(await (await request("models", owner)).json(), []);
  } finally {
    child.kill();
    await once(child, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});
