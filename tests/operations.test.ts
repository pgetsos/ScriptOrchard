import { png } from "./manuscripts.ts";
import { freePort } from "./ports.ts";
import { openStore } from "../server/storage.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { describe } from "../server/log.ts";
import { graceful } from "../server/shutdown.ts";
import { accounts, schedule } from "../server/accounts.ts";
import { createQueue } from "../server/jobs.ts";
import { migrate, auditSave, auditLog } from "../server/migrate.ts";
import { factors, totp } from "../server/factors.ts";
import { blank, outline } from "../shared/model.ts";
import { readRevision } from "../server/storage.ts";
function exitCode() {
  let resolve!: (code: number) => void;
  const promise = new Promise<number>((r) => (resolve = r));
  return { promise, resolve };
}

test("error details keep the cause and never exceed their limits", () => {
  const error = describe(
    Object.assign(
      Error("outer " + "x".repeat(900), { cause: Error("inner") }),
      {
        code: "E_TEST",
      },
    ),
  );
  assert.equal(error.code, "E_TEST");
  assert.equal((error.message as string).length, 500);
  assert.equal((error.cause as { message: string }).message, "inner");
  assert.deepEqual(describe("plain"), { message: "plain" });
  let parse: unknown;
  try {
    JSON.parse('{"scene": "secret line\nmore secret');
  } catch (e) {
    parse = e;
  }
  assert.ok(!JSON.stringify(describe(parse)).includes("secret"));
  assert.ok(
    !JSON.stringify(
      describe(Error("fetch http://me:hunter2-password@host/v1 failed")),
    ).includes("hunter2"),
  );
});

test("graceful shutdown drains requests, stops work and closes storage in order", async () => {
  const steps: string[] = [];
  const server = createServer((_req, res) => {
    // A request still running when the signal arrives finishes first.
    setTimeout(() => {
      steps.push("request done");
      res.end("ok");
    }, 150);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const exited = exitCode();
  const lifecycle = graceful(server, {
    stop: async () => {
      steps.push("stop");
    },
    close: () => {
      steps.push("close");
    },
    exit: (code) => exited.resolve(code),
    drain: 500,
  });
  try {
    const port = (server.address() as { port: number }).port;
    const received = once(server, "request");
    const pending = fetch("http://127.0.0.1:" + port);
    await received;
    void lifecycle.shutdown("SIGTERM");
    assert.equal(lifecycle.stopping, true);
    assert.equal(await (await pending).text(), "ok");
    assert.equal(await exited.promise, 0);
    assert.deepEqual(steps, ["stop", "request done", "close"]);
    assert.equal(server.listening, false);
  } finally {
    lifecycle.dispose();
    server.close();
  }
});

test("a failing shutdown step still closes storage and exits with an error", async () => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let closed = false;
  const exited = exitCode();
  const lifecycle = graceful(server, {
    stop: () => {
      throw Error("stuck");
    },
    close: () => {
      closed = true;
    },
    exit: (code) => exited.resolve(code),
  });
  try {
    void lifecycle.shutdown("SIGINT");
    assert.equal(await exited.promise, 1);
    assert.ok(closed);
  } finally {
    lifecycle.dispose();
  }
});

test("password changes keep the account and old passwords stop working", async () => {
  const db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  try {
    const users = accounts(db),
      first = randomBytes(12).toString("hex"),
      second = randomBytes(12).toString("hex");
    await users.add("writer", first, "viewer");
    await assert.rejects(users.setPassword("writer", "short"));
    await assert.rejects(users.setPassword("nobody", second));
    await users.setPassword("writer", second);
    assert.equal(await users.verify("writer", first), null);
    assert.equal((await users.verify("writer", second))?.role, "viewer");
    assert.ok(users.exists("writer"));
  } finally {
    db.close();
  }
});

test("autosaves share an hourly entry and never crowd out account events", () => {
  using db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  const start = Date.now();
  const save = (rev: number, changed: string[], minute: number, who = "mara") =>
    auditSave(
      db,
      "main",
      who,
      "Autosave",
      rev,
      changed,
      start + minute * 60000,
    );
  db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(
    start,
    "*",
    "mara",
    "Sign in",
    "editor",
  );
  save(2, ["Scene 1.1 Dock"], 0);
  for (let i = 3; i < 300; i++) save(i, ["Scene 1.1 Dock"], i / 10);
  save(300, ["Scene 1.1 Dock", "Codex Nell · ab12cd"], 35);
  save(301, [], 36);
  save(302, ["Scene 1.2 Pier"], 36, "ivo");
  save(303, ["Codex Nell · ab12cd"], 61);
  const list = auditLog(db, "main");
  assert.deepEqual(
    list.map((x) => [x.actor, x.action, x.detail]),
    [
      ["mara", "Autosave #303", "Codex Nell · ab12cd"],
      ["ivo", "Autosave #302", "Scene 1.2 Pier"],
      ["mara", "Autosave #2–#300", "Scene 1.1 Dock · Codex Nell · ab12cd"],
      ["mara", "Sign in", "editor"],
    ],
  );
  assert.deepEqual(
    auditLog(db, "main", "account").map((x) => x.action),
    ["Sign in"],
  );
  assert.equal(auditLog(db, "main", "edits").length, 3);
  assert.equal(auditLog(db, "main", "", Number(list[1].id)).length, 2);
  // Before grouped saves, shared Codex edits had no revision number.
  db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(
    start,
    "main",
    "mara",
    "Universe",
    "Shared Codex update",
  );
  assert.equal(auditLog(db, "main", "edits")[0].action, "Universe");
  assert.deepEqual(
    auditLog(db, "main", "account").map((x) => x.action),
    ["Sign in"],
  );
});

test("wrong two-step codes lock the account, whatever address they come from", () => {
  using db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  const secret = randomBytes(20),
    recovery = "0123456789abcdef";
  db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
    "mara",
    secret,
    -1,
    JSON.stringify([createHash("sha256").update(recovery).digest("hex")]),
  );
  const auth = factors(db, "test-key");
  const fresh = () => totp(secret, Math.floor(Date.now() / 30000));
  const wrong = () =>
    String((Number(fresh()) + 500000) % 1000000).padStart(6, "0");
  // Signing in without a code asks for one and is not a guess.
  for (let i = 0; i < 9; i++) assert.ok(!auth.verify("mara", ""));
  for (let i = 0; i < 4; i++) assert.ok(!auth.verify("mara", wrong()));
  assert.equal(auth.refusal("mara").status, 403);
  assert.ok(!auth.verify("mara", wrong()));
  assert.equal(auth.refusal("mara").status, 429);
  assert.match(auth.refusal("mara").error, /15 minutes/);
  assert.ok(!auth.verify("mara", fresh()), "even the right code waits");
  // The lock is stored, so a restart does not clear it.
  assert.equal(factors(db, "test-key").refusal("mara").status, 429);
  // Guessing on after the wait doubles the next one.
  db.exec("UPDATE lockouts SET until=0");
  for (let i = 0; i < 5; i++) auth.verify("mara", wrong());
  assert.match(auth.refusal("mara").error, /30 minutes/);
  assert.equal(
    auditLog(db, "main", "account").filter((x) =>
      /locked/.test(String(x.action)),
    ).length,
    2,
  );
  // A recovery code lets the writer in and clears the count.
  assert.ok(auth.verify("mara", recovery));
  assert.ok(!auth.verify("mara", recovery), "only once");
  assert.ok(auth.verify("mara", fresh()));
  assert.equal(db.prepare("SELECT count(*) n FROM lockouts").get()!.n, 0);
});

test("scheduled backups honour the retention count and stop cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nw-schedule-"));
  const { db } = openStore(join(dir, "source.sqlite"));
  try {
    db.exec("CREATE TABLE t(x)");
    const folder = join(dir, "copies");
    mkdirSync(folder);
    for (const day of ["2020-01-01", "2020-01-02", "2020-01-03"])
      writeFileSync(join(folder, "writer-" + day + ".sqlite"), "old");
    const job = schedule(db, folder, 2);
    await job.run();
    await job.stop();
    const files = readdirSync(folder).sort();
    assert.equal(files.length, 2);
    assert.equal(files[0], "writer-2020-01-03.sqlite");
    assert.match(files[1], /^writer-\d{4}-\d\d-\d\d\.sqlite$/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("closing the queue returns an interrupted job to the queue", async () => {
  const db = new DatabaseSync(":memory:"),
    p = blank();
  migrate(db, ":memory:");
  let started = false;
  const q = createQueue(db, (_model, _messages, signal) => {
    started = true;
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  try {
    q.perform(
      "main",
      {
        action: "enqueue",
        model: "test",
        tasks: [
          {
            scene: outline(p)[0].scene.id,
            type: "Review",
            label: "test",
            prompt: "hi",
          },
        ],
      },
      p,
    );
    for (let i = 0; i < 40 && !started; i++) await wait(50);
    assert.ok(started);
    await q.close();
    const [job] = q.list("main").jobs;
    assert.equal(job.state, "queued");
    assert.equal(job.problem, "");
    assert.equal(q.list("main").stats.length, 0);
  } finally {
    db.close();
  }
});

// Starts the real server with a small static build in a temporary folder.
async function launch(env: Record<string, string> = {}) {
  const port = await freePort();
  const root = mkdtempSync(join(tmpdir(), "nw-ops-")),
    data = join(root, "data"),
    password = randomBytes(18).toString("hex");
  mkdirSync(join(root, "dist", "assets"), { recursive: true });
  writeFileSync(
    join(root, "dist", "index.html"),
    "<!doctype html><title>Script Orchard</title>",
  );
  writeFileSync(join(root, "dist", "sw.js"), "self.x=1;");
  writeFileSync(
    join(root, "dist", "assets", "app-abc123.js"),
    "console.log('orchard');\n".repeat(400),
  );
  mkdirSync(join(data, "backups"), { recursive: true });
  for (let i = 0; i < 22; i++)
    writeFileSync(
      join(data, "backups", "writer-manual-" + (1700000000000 + i) + ".sqlite"),
      "old",
    );
  const logs: string[] = [];
  const child = spawn(process.execPath, [resolve("server/main.ts")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: data,
      WRITER_PASSWORD: password,
      OLLAMA_URL: "http://127.0.0.1:1",
      SEED_PATH: "",
      LOG_LEVEL: "info",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (d) => logs.push(String(d)));
  child.stderr!.on("data", (d) => logs.push(String(d)));
  await Promise.race([
    once(child.stdout!, "data"),
    once(child, "exit").then(() => {
      throw Error("The server did not start: " + logs.join(""));
    }),
  ]);
  const base = "http://127.0.0.1:" + port;
  const call = (
    path: string,
    cookie = "",
    data?: unknown,
    method = data === undefined ? "GET" : "POST",
    headers: Record<string, string> = {},
  ) =>
    fetch(base + path, {
      method,
      headers: {
        cookie,
        "X-Writer": "1",
        "Content-Type": "application/json",
        ...headers,
      },
      body:
        data === undefined
          ? undefined
          : typeof data === "string"
            ? data
            : JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
  const login = async (name: string, secret: string) => {
    const r = await call("/api/login", "", { name, password: secret });
    return r.ok ? r.headers.get("set-cookie")!.split(";")[0] : "";
  };
  return { root, data, password, child, logs, base, call, login };
}
async function stop(child: ChildProcess, root: string) {
  if (child.exitCode === null) {
    child.kill();
    await once(child, "exit");
  }
  rmSync(root, { recursive: true, force: true });
}

test("server caching, compression, request ids and error responses", async () => {
  const s = await launch();
  try {
    const owner = await s.login("owner", s.password);
    assert.ok(owner);
    const asset = await s.call("/assets/app-abc123.js", "", undefined, "GET", {
      "Accept-Encoding": "gzip",
    });
    assert.equal(asset.status, 200);
    assert.equal(
      asset.headers.get("cache-control"),
      "public, max-age=31536000, immutable",
    );
    assert.equal(asset.headers.get("content-encoding"), "gzip");
    assert.equal(asset.headers.get("x-content-type-options"), "nosniff");
    assert.match(asset.headers.get("content-security-policy")!, /default-src/);
    assert.ok((await asset.text()).includes("orchard"));
    for (const path of ["/", "/sw.js", "/index.html", "/api/models"]) {
      const r = await s.call(path, owner);
      assert.equal(r.headers.get("cache-control"), "no-store", path);
      assert.match(r.headers.get("x-request-id")!, /^[\w-]{8,}$/, path);
      await r.arrayBuffer();
    }
    const traced = await s.call("/health", "", undefined, "GET", {
      "X-Request-Id": "trace-1234567",
    });
    assert.equal(traced.headers.get("x-request-id"), "trace-1234567");

    // Live update streams are never compressed or buffered.
    const ctl = new AbortController();
    const stream = await fetch(s.base + "/api/changes", {
      headers: { cookie: owner, "Accept-Encoding": "gzip" },
      signal: ctl.signal,
    });
    assert.match(stream.headers.get("content-type")!, /^text\/event-stream/);
    assert.equal(stream.headers.get("content-encoding"), null);
    ctl.abort();

    const bad = await s.call("/api/chat", owner, "{bad json");
    assert.equal(bad.status, 400);
    const body = (await bad.json()) as { error: string; requestId: string };
    assert.equal(body.requestId, bad.headers.get("x-request-id"));
    assert.match(body.error, /JSON/);

    const { rev, project } = (await (
      await s.call("/api/workspace", owner)
    ).json()) as any;
    const missing = await s.call("/api/chat", owner, {
      rev,
      scene: "no-such-scene",
      chat: "",
      model: "anything",
      prompt: "Hello",
      scope: "None",
      extra: [],
      auto: false,
    });
    assert.equal(missing.status, 404);
    assert.ok(outline(project).length);

    // Media ids never change content. Browsers ask again after an hour.
    const png = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      randomBytes(32),
    ]);
    const upload = await fetch(s.base + "/api/media?title=Test", {
      method: "POST",
      headers: {
        cookie: owner,
        "X-Writer": "1",
        "Content-Type": "application/octet-stream",
      },
      body: png,
    });
    const { id } = (await upload.json()) as { id: string };
    const media = await s.call("/api/media/" + id + "?book=main", owner);
    assert.equal(
      media.headers.get("cache-control"),
      "private, max-age=3600, must-revalidate",
    );
    const tag = media.headers.get("etag")!;
    assert.ok(tag);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), png);
    const again = await s.call(
      "/api/media/" + id + "?book=main",
      owner,
      undefined,
      "GET",
      // fetch adds no-cache to manual conditional requests unless told otherwise.
      { "If-None-Match": tag, "Cache-Control": "max-age=0" },
    );
    assert.equal(again.status, 304);
    assert.ok(
      s.logs.join("").includes('"type":"entity.parse.failed"'),
      "malformed JSON is logged by type",
    );
  } finally {
    await stop(s.child, s.root);
  }
});

test("password change, reset, session revocation and failed sign-in audit", async () => {
  const s = await launch();
  try {
    const owner = await s.login("owner", s.password);
    const first = randomBytes(12).toString("hex"),
      second = randomBytes(12).toString("hex"),
      third = randomBytes(12).toString("hex");
    assert.ok(
      (
        await s.call("/api/accounts", owner, {
          name: "writer1",
          password: first,
          role: "viewer",
        })
      ).ok,
    );
    const a = await s.login("writer1", first),
      b = await s.login("writer1", first);
    assert.ok(a && b);
    // Viewers manage their own password even though projects are read only.
    assert.equal(
      (await s.call("/api/password", a, { current: "wrong", password: second }))
        .status,
      403,
    );
    assert.equal(
      (await s.call("/api/password", a, { current: first, password: "short" }))
        .status,
      400,
    );
    const changed = await s.call("/api/password", a, {
      current: first,
      password: second,
    });
    assert.deepEqual(await changed.json(), { ok: true, revoked: 1 });
    assert.equal((await s.call("/api/workspace", b)).status, 200);
    assert.equal(await (await s.call("/api/workspace", b)).json(), null);
    assert.ok((await (await s.call("/api/workspace", a)).json()).user);
    assert.equal(await s.login("writer1", first), "");
    const c = await s.login("writer1", second);
    assert.ok(c);
    assert.deepEqual(
      await (await s.call("/api/sessions/revoke-others", a, {})).json(),
      { revoked: 1 },
    );
    assert.equal(await (await s.call("/api/workspace", c)).json(), null);

    // The owner can replace WRITER_PASSWORD with a password of their own.
    assert.equal(
      (
        await s.call("/api/password", owner, {
          current: s.password,
          password: third,
        })
      ).status,
      200,
    );
    // Only the owner resets other accounts. Access rules survive the reset.
    assert.equal(
      (
        await s.call("/api/accounts/password", a, {
          name: "writer1",
          password: third,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await s.call("/api/accounts/password", owner, {
          name: "nobody",
          password: third,
        })
      ).status,
      404,
    );
    const reset = await s.call("/api/accounts/password", owner, {
      name: "writer1",
      password: third,
    });
    assert.equal(((await reset.json()) as any).revoked, 1);
    assert.equal(await (await s.call("/api/workspace", a)).json(), null);
    const d = await s.login("writer1", third);
    assert.equal(
      ((await (await s.call("/api/workspace", d)).json()) as any).user.role,
      "viewer",
    );
    const list = (await (await s.call("/api/accounts", owner)).json()) as any[];
    assert.equal(list[0].projects[0].role, "viewer");

    assert.equal(await s.login("writer1", "not-the-password-at-all"), "");
    const audit = JSON.stringify(
      await (await s.call("/api/audit", owner)).json(),
    );
    assert.match(audit, /Sign-in failed/);
    assert.match(audit, /password reset/);
    assert.ok(!audit.includes(first) && !audit.includes(third));
    const logs = s.logs.join("");
    assert.match(
      logs,
      /"msg":"Sign-in failed","requestId":"[\w-]+","user":"writer1","ip":"[^"]+"/,
    );
    for (const secret of [first, second, third, s.password])
      assert.ok(!logs.includes(secret), "no password in logs");
  } finally {
    await stop(s.child, s.root);
  }
});

test("daily backups run by default and copies can be pruned and deleted", async () => {
  const s = await launch();
  try {
    const owner = await s.login("owner", s.password);
    const folder = join(s.data, "backups");
    let copies: string[] = [];
    for (let i = 0; i < 40; i++) {
      copies = (await (await s.call("/api/copies", owner)).json()) as string[];
      if (copies.some((n) => /^writer-\d{4}-\d\d-\d\d\.sqlite$/.test(n))) break;
      await wait(100);
    }
    const daily = copies.find((n) => /^writer-\d{4}-/.test(n));
    assert.ok(daily, "a daily copy is written at startup");
    // One new manual copy prunes the oldest beyond 20.
    const made = (await (
      await s.call("/api/copies", owner, { password: s.password })
    ).json()) as string[];
    assert.equal(made.filter((n) => n.startsWith("writer-manual-")).length, 20);
    assert.ok(!made.includes("writer-manual-1700000000000.sqlite"));
    const remove = (name: string, password = s.password, cookie = owner) =>
      s.call(
        "/api/copies/" + encodeURIComponent(name),
        cookie,
        { password },
        "DELETE",
      );
    assert.equal((await remove(daily!, "wrong-password")).status, 403);
    for (const name of [
      "../writer.sqlite",
      "..\\writer.sqlite",
      "writer.sqlite",
    ])
      assert.equal((await remove(name)).status, 404, name);
    assert.ok(existsSync(join(s.data, "writer.sqlite")));
    const after = (await (await remove(daily!)).json()) as string[];
    assert.ok(!after.includes(daily!));
    assert.ok(!existsSync(join(folder, daily!)));
  } finally {
    await stop(s.child, s.root);
  }
});

test(
  "SIGTERM checkpoints the database and exits cleanly",
  {
    skip: process.platform === "win32" && "Windows cannot deliver SIGTERM",
  },
  async () => {
    const s = await launch({ BACKUP_SCHEDULE: "off" });
    try {
      const owner = await s.login("owner", s.password);
      const { rev, project } = (await (
        await s.call("/api/workspace", owner)
      ).json()) as any;
      project.title = "Checkpoint";
      assert.ok(
        (await s.call("/api/project", owner, { rev, project }, "PUT")).ok,
      );
      const live = await fetch(s.base + "/api/changes", {
        headers: { cookie: owner },
      });
      const reader = live.body!.getReader();
      await reader.read();
      s.child.kill("SIGTERM");
      const [code] = await once(s.child, "exit");
      assert.equal(code, 0);
      // The live stream ended instead of keeping the process alive.
      for (
        let next = await reader.read();
        !next.done;
        next = await reader.read()
      );
      const wal = join(s.data, "writer.sqlite-wal");
      assert.ok(!existsSync(wal) || statSync(wal).size === 0);
      assert.match(s.logs.join(""), /"msg":"Stopped"/);
      const db = new DatabaseSync(join(s.data, "writer.sqlite"), {
        readOnly: true,
      });
      try {
        // Revisions are stored compressed, so decode before checking.
        assert.equal(
          readRevision(
            db
              .prepare("SELECT body FROM revisions ORDER BY id DESC LIMIT 1")
              .get()?.body,
          ).title,
          "Checkpoint",
        );
      } finally {
        db.close();
      }
    } finally {
      await stop(s.child, s.root);
    }
  },
);

test("Ollama receives the previewed prompt for both writing preferences", async (t) => {
  let received: unknown;
  const mock = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/tags")
      return res.end(JSON.stringify({ models: [{ name: "mock" }] }));
    if (req.url !== "/api/chat") {
      res.statusCode = 404;
      return res.end();
    }
    let body = "";
    for await (const part of req) body += part;
    received = JSON.parse(body).messages;
    res.end(JSON.stringify({ message: { content: "ok" }, done: true }));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => {
    mock.close();
  });
  const address = mock.address();
  assert.ok(address && typeof address === "object");
  const s = await launch({
    OLLAMA_URL: "http://127.0.0.1:" + address.port,
  });
  t.after(() => stop(s.child, s.root));
  const owner = await s.login("owner", s.password);
  const { rev, project } = await (await s.call("/api/workspace", owner)).json();
  const data = {
    rev,
    scene: outline(project)[0].scene.id,
    chat: "",
    prompt: "Hello",
    model: "mock",
    scope: "Scene",
    auto: false,
    extra: [],
  };
  for (const gameTools of [false, true]) {
    assert.equal(
      (await s.call("/api/writing-tools", owner, { gameTools }, "PUT")).status,
      200,
    );
    const preview = await (await s.call("/api/prompt", owner, data)).json();
    assert.match(
      preview.messages[0].content,
      gameTools ? /video game/ : /fiction manuscript/,
    );
    received = undefined;
    const chat = await s.call("/api/chat", owner, data);
    assert.equal(chat.status, 200, await chat.text());
    assert.deepEqual(received, preview.messages);
  }
});

test("preview and selective backup recovery preserve other scenes and reject stale restores", async (t) => {
  const s = await launch();
  t.after(() => stop(s.child, s.root));
  const owner = await s.login("owner", s.password);
  const get = async () => await (await s.call("/api/project", owner)).json();
  const initial = await get();
  const scene = outline(initial.project)[0].scene;
  // A picture that is only in the backup by the time the scene comes back.
  const upload = await fetch(s.base + "/api/media?title=Pier", {
    method: "POST",
    headers: {
      cookie: owner,
      "Content-Type": "application/octet-stream",
      "X-Writer": "1",
    },
    body: png,
  });
  const picture = ((await upload.json()) as { id: string }).id;
  const old = `<p>old text</p><figure><img src="/api/media/${picture}" alt="Pier"></figure>`;
  scene.html = true;
  scene.body = old;
  scene.summary = "old summary";
  initial.project.acts[0].chapters[0].scenes.push({
    ...scene,
    id: crypto.randomUUID(),
    body: "kept",
  });
  assert.equal(
    (await s.call("/api/project", owner, initial, "PUT")).status,
    200,
  );
  const password = s.password;
  const files = await (await s.call("/api/copies", owner, { password })).json();
  const name = files.find((x: string) => x.includes("manual"));
  const next = await get();
  next.project.title = "New title";
  next.project.acts[0].chapters[0].scenes[0].body = "before restore";
  assert.equal((await s.call("/api/project", owner, next, "PUT")).status, 200);
  assert.equal(
    (await s.call("/api/copies/preview", owner, { password: "wrong", name }))
      .status,
    403,
  );
  const preview = await (
    await s.call("/api/copies/preview", owner, { password, name })
  ).json();
  assert.equal(outline(preview)[0].scene.body, old);
  const restore = (rev: number) =>
    s.call("/api/copies", owner, { password, name, rev, scene: scene.id });
  assert.equal((await restore(next.rev)).status, 409);
  const current = await get();
  {
    using db = new DatabaseSync(join(s.data, "writer.sqlite"));
    db.prepare("DELETE FROM media WHERE id=?").run(picture);
  }
  assert.equal((await restore(current.rev)).status, 200);
  const shown = await s.call(`/api/media/${picture}?book=main`, owner);
  assert.equal(shown.status, 200);
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), png);
  const saved = await get();
  const rows = outline(saved.project);
  assert.equal(saved.project.title, "New title");
  assert.equal(rows[0].scene.body, old);
  assert.equal(rows[0].scene.drafts?.at(-1)?.body, "before restore");
  assert.equal(rows[1].scene.body, "kept");
  saved.project.acts[0].chapters[0].scenes.shift();
  const removed = await s.call("/api/project", owner, saved, "PUT");
  assert.equal(removed.status, 200);
  assert.equal((await restore((await removed.json()).rev)).status, 200);
  const recovered = outline((await get()).project);
  assert.equal(recovered[1].scene.body, old);
  assert.equal(recovered[1].scene.summary, "old summary");
  assert.notEqual(recovered[1].scene.id, scene.id);
  const future = new DatabaseSync(join(s.data, "backups", name));
  future.exec("PRAGMA user_version=9999");
  future.close();
  const before = await get();
  assert.equal(
    (await s.call("/api/copies/preview", owner, { password, name })).status,
    400,
  );
  assert.equal((await restore(before.rev)).status, 400);
  assert.deepEqual(await get(), before);
});

test("restore repairs missing live media without pruning a known-good snapshot", async (t) => {
  const s = await launch({ BACKUP_SCHEDULE: "off" });
  t.after(() => stop(s.child, s.root));
  const password = s.password,
    owner = await s.login("owner", password);
  const get = async () => await (await s.call("/api/project", owner)).json();
  const initial = await get();
  const image = crypto.randomUUID();
  const bytes = Buffer.from("89504e470d0a1a0a", "hex");
  const db = new DatabaseSync(join(s.data, "writer.sqlite"));
  try {
    const empty = crypto.randomUUID(),
      missing = crypto.randomUUID(),
      valid = crypto.randomUUID();
    const images = [image, empty, missing, valid];
    for (const id of images)
      db.prepare("INSERT INTO media VALUES(?,?,?,?,?)").run(
        "main",
        id,
        "Map",
        "image/png",
        bytes,
      );
    initial.project.maps = images.map((image) => ({
      id: crypto.randomUUID(),
      title: "Map",
      image,
      pins: [],
    }));
    assert.equal(
      (await s.call("/api/project", owner, initial, "PUT")).status,
      200,
    );
    const names = await (
      await s.call("/api/copies", owner, { password })
    ).json();
    const name = names.find((x: string) => x.includes("manual"));
    assert.ok(name);
    db.prepare("DELETE FROM media WHERE id=?").run(image);
    const update = db.prepare("UPDATE media SET body=? WHERE id=?");
    update.run(Buffer.alloc(0), empty);
    update.run(null, missing);
    const changed = Buffer.concat([bytes, bytes]);
    update.run(changed, valid);
    const health = async () =>
      (await s.call("/api/backup-health?verify=1", owner)).json();
    let state = await health();
    assert.equal(state.missing[0].count, 3);
    assert.ok(state.verified && state.whole);
    assert.equal(
      (await s.call("/api/copies", owner, { password })).status,
      200,
    );
    state = await health();
    assert.ok(state.verified && !state.whole);
    const result = await s.call("/api/copies", owner, {
      password,
      name,
      rev: (await get()).rev,
    });
    assert.equal(result.status, 200);
    const left = await result.json();
    assert.ok(left.includes(name));
    assert.deepEqual((await health()).missing, []);
    for (const id of images)
      assert.deepEqual(
        db.prepare("SELECT body FROM media WHERE id=?").get(id)?.body,
        new Uint8Array(id === valid ? changed : bytes),
      );
    assert.equal(
      (await s.call("/api/copies", owner, { password })).status,
      200,
    );
    assert.ok((await health()).whole);
  } finally {
    db.close();
  }
});

test("personal project overrides, reset and backup health are independent of project data", async (t) => {
  const s = await launch({ BACKUP_SCHEDULE: "off" });
  t.after(() => stop(s.child, s.root));
  const password = s.password,
    owner = await s.login("owner", password);
  const pref = (preset: string | null, project = true) =>
    s.call(
      "/api/writing-tools",
      owner,
      { preset, scope: project ? "project" : undefined },
      "PUT",
    );
  const workspace = async () =>
    await (await s.call("/api/workspace", owner)).json();
  const initial = await workspace();
  assert.equal((await pref("writing", false)).status, 200);
  assert.equal((await pref("screen")).status, 200);
  assert.equal((await workspace()).preset, "screen");
  await pref("all", false);
  assert.equal((await workspace()).gameTools, false);
  assert.equal((await workspace()).defaultPreset, "all");
  assert.equal((await pref(null)).status, 200);
  assert.equal((await workspace()).gameTools, true);
  assert.deepEqual((await workspace()).project, initial.project);
  assert.equal((await s.call("/api/copies", owner, { password })).status, 200);
  const health = await (
    await s.call("/api/backup-health?verify=1", owner)
  ).json();
  assert.equal(health.count, 20); // launch seeds older snapshots beyond the retention limit.
  assert.equal(health.verified, true);
  assert.ok(health.free > 0);
  const credentials = {
    name: "fresh",
    password: randomBytes(16).toString("hex"),
    role: "viewer",
  };
  assert.equal((await s.call("/api/accounts", owner, credentials)).ok, true);
  const first = await s.login(credentials.name, credentials.password);
  assert.equal(
    (
      await s.call(
        "/api/writing-tools",
        first,
        { scope: "project", preset: "screen" },
        "PUT",
      )
    ).status,
    200,
  );
  assert.equal(
    (await (await s.call("/api/workspace", first)).json()).projectPreset,
    "screen",
  );
  assert.equal(
    (await s.call("/api/accounts", owner, { name: "fresh", remove: true })).ok,
    true,
  );
  assert.equal((await s.call("/api/accounts", owner, credentials)).ok, true);
  const fresh = await s.login(credentials.name, credentials.password);
  assert.equal(
    (await (await s.call("/api/workspace", fresh)).json()).projectPreset,
    null,
  );
});
