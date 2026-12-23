import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createApp } from "../server/app.ts";
import { openStore } from "../server/storage.ts";
import { languages, proofLimit } from "../shared/languages.ts";

const password = "a throw-away password",
  every = languages.map((l) => l.code),
  // Every rule and every dictionary has something to look at here.
  long = "@ aΑ. teh 你好 ' they was ab. c "
    .repeat(proofLimit / 20)
    .slice(0, proofLimit);
const dir = mkdtempSync(join(tmpdir(), "writer-proof-http-"));
const store = openStore(join(dir, "writer.sqlite"), "");
const { app, stop } = createApp({
  store,
  dir,
  backupDir: join(dir, "backups"),
  password,
});
let server: Server, base: string;
before(async () => {
  server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
after(async () => {
  await stop();
  server.closeAllConnections();
  server.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = (path: string, body: unknown, cookie = "", signal?: AbortSignal) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Writer": "1", cookie },
    body: JSON.stringify(body),
    signal,
  });
async function signIn(name: string, secret: string) {
  const res = await post("/api/login", { name, password: secret });
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

test("proofreading over HTTP never holds up other requests", async () => {
  const owner = await signIn("owner", password);
  const secret = "another throw-away password";
  await post(
    "/api/accounts",
    { name: "leo", password: secret, role: "editor" },
    owner,
  );
  const leo = await signIn("leo", secret);

  const plain = await post(
    "/api/proof",
    { text: "She saw teh boat. Mara Vale left.", ignore: ["Mara Vale"] },
    owner,
  );
  assert.equal(plain.status, 200);
  const found = await plain.json();
  assert.deepEqual(found.languages, ["en"]);
  assert.deepEqual(
    found.findings.map((x: { word: string }) => x.word),
    ["teh"],
  );
  const word = await post(
    "/api/proof/word",
    { word: "lighthosue", lang: "en" },
    leo,
  );
  assert.equal((await word.json())[0], "lighthouse");

  let busy = true,
    slowest = 0;
  const checks = Promise.all(
    [owner, leo, owner, leo].map((who) =>
      post("/api/proof", { text: long, languages: every }, who),
    ),
  ).finally(() => (busy = false));
  while (busy) {
    const start = performance.now();
    assert.equal((await fetch(base + "/health")).status, 200);
    slowest = Math.max(slowest, performance.now() - start);
    await wait(10);
  }
  for (const res of await checks) {
    assert.equal(res.status, 200);
    assert.ok((await res.json()).findings.length);
  }
  assert.ok(slowest < 1000, "another request took " + Math.round(slowest));

  // Someone who goes on writing cancels the checks before. They run one by one,
  // so the rest still waits when the first is ready.
  const ctl = new AbortController();
  const left = Array.from({ length: 8 }, () =>
    post("/api/proof", { text: long, languages: every }, owner, ctl.signal),
  );
  await Promise.race(left);
  ctl.abort();
  const cancelled = (await Promise.allSettled(left)).filter(
    (x) => x.status === "rejected",
  );
  assert.ok(cancelled.length);
  for (const { reason } of cancelled) assert.equal(reason.name, "AbortError");
  assert.equal((await post("/api/proof", { text: "ok" }, leo)).status, 200);

  // This text is still on its way when the server stops.
  const body = JSON.stringify({ text: "She saw teh boat." });
  const late = request(base + "/api/proof", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": body.length,
      "X-Writer": "1",
      cookie: leo,
    },
  });
  late.write(body.slice(0, 10));

  // Stopping the server answers the checks that still wait.
  const last = [owner, leo, owner, leo, owner, leo].map((who) =>
    post("/api/proof", { text: long, languages: every }, who),
  );
  await Promise.race(last);
  const start = performance.now();
  await stop();
  const answers = await Promise.all(last);
  assert.ok(performance.now() - start < 3000, "stopping took too long");
  assert.ok(answers.some((x) => x.status === 503));
  for (const res of answers)
    if (res.status === 503)
      assert.match((await res.json()).error, /restarting/);

  late.end(body.slice(10));
  const [answer] = await once(late, "response");
  let text = "";
  for await (const part of answer) text += part;
  assert.equal(answer.statusCode, 503);
  assert.equal(answer.headers.connection, "close");
  assert.match(text, /restarting/);
});
