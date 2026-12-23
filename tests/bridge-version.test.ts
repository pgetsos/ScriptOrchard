import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { freePort } from "./ports.ts";
import { ownerPassword, serve, testFolder, writerPassword } from "./serve.ts";

test("a Bridge learns the version of a server on another computer from its owner", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(join(dir, "data"));
  // Never the programs that are installed and signed in on this computer.
  const tools = join(dir, "tools");
  mkdirSync(tools);
  for (const name of ["codex", "claude"])
    writeFileSync(join(tools, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const port = await freePort();
  const bridge = spawn(process.execPath, ["bridge.mjs"], {
    env: {
      PATH: tools + delimiter + "/bin",
      SystemRoot: process.env.SystemRoot,
      HOME: dir,
      USERPROFILE: dir,
      LOCALAPPDATA: dir,
      APPDATA: dir,
      DATA_DIR: join(dir, "bridge"),
      BRIDGE_PORT: String(port),
      WRITER_APP_URL: s.base,
      OLLAMA_URL: "http://127.0.0.1:1",
      // What the launcher leaves when /health does not tell the version.
      WRITER_SERVER_VERSION: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (bridge.exitCode === null) {
      bridge.kill();
      await once(bridge, "exit");
    }
    await s.close();
    remove();
  });
  const ended = once(bridge, "exit").then(() => {
    throw Error("The Bridge ended.");
  });
  await Promise.race([once(bridge.stdout, "data"), ended]);
  ended.catch(() => {});
  const url = "http://127.0.0.1:" + port + "/api/";
  const headers = { "X-Writer": "1", "Content-Type": "application/json" };
  const signIn = async (body: object) => {
    const r = await fetch(url + "login", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 200);
    return r.headers.get("set-cookie")!.split(";")[0];
  };
  const status = async (cookie: string) =>
    (
      await fetch(url + "providers", { headers: { ...headers, cookie } })
    ).json();
  const owner = await signIn({ password: ownerPassword });
  assert.equal(((await status(owner)) as any).serverVersion, pkg.version);

  await s.add(await s.login(), "mara");
  const mara = await signIn({ name: "mara", password: writerPassword });
  assert.equal(((await status(mara)) as any).serverVersion, undefined);
});
