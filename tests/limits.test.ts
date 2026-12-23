import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Response } from "express";
import {
  exportPaths,
  filesInTransit,
  limitRequests,
  rules,
  takeTurns,
} from "../server/limits.ts";
import { answers, extend } from "../server/answers.ts";
import { liveHub, streamLimits } from "../server/live.ts";
import { startApp, until } from "./inProcess.ts";

/** A small application whose user is named by a header. */
async function serve(set: (app: express.Express) => void) {
  const app = express();
  app.use((req, res, next) => {
    res.locals.user = {
      name: String(req.get("x-name") || "ann"),
      role: "viewer",
    };
    next();
  });
  set(app);
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    get: (path: string, name = "ann", init: RequestInit = {}) =>
      fetch(base + path, { headers: { "x-name": name }, ...init }),
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("each person has their own allowance, and learns when to retry", async () => {
  const table = [
    { what: "exports", limit: 2, method: "GET" as const, path: /^\/pdf\/?$/ },
  ];
  const app = await serve((app) => {
    app.use("/api", ...limitRequests(table));
    app.get(["/api/pdf", "/api/other"], (_req, res) => res.send("ok"));
  });
  try {
    assert.equal((await app.get("/api/pdf")).status, 200);
    // The same work under another spelling counts as well.
    assert.equal(
      (await app.get("/api/pdf/", "ann", { method: "HEAD", headers: {} }))
        .status,
      200,
    );
    const refused = await app.get("/api/pdf");
    assert.equal(refused.status, 429);
    const seconds = Number(refused.headers.get("retry-after"));
    assert.ok(seconds > 0 && seconds <= 60);
    assert.equal(
      (await refused.json()).error,
      `Too many exports in a short time. Try again in ${seconds} seconds.`,
    );
    assert.equal((await app.get("/api/other")).status, 200);
    assert.equal((await app.get("/api/pdf", "ben")).status, 200);
  } finally {
    app.stop();
  }
});

test("exports wait for their turn and one person cannot take them all", async () => {
  const open: { name: string; res: Response }[] = [];
  let arrived = 0,
    closed = 0;
  const app = await serve((app) => {
    app.use((_req, res, next) => {
      arrived++;
      res.once("close", () => closed++);
      next();
    });
    app.use(
      takeTurns({
        total: 3,
        each: 2,
        waiting: 4,
        waitingEach: 2,
      }),
    );
    app.get("/", (_req, res) => open.push({ name: res.locals.user.name, res }));
  });
  const names = () => open.map((x) => x.name).join(" ");
  const finish = (name: string) => {
    const at = open.findIndex((x) => x.name === name);
    open.splice(at, 1)[0].res.send("done");
  };
  try {
    const ann = [app.get("/"), app.get("/")];
    await until(() => open.length === 2);
    const third = app.get("/"),
      fourth = app.get("/");
    await until(() => arrived === 4);
    assert.equal(names(), "ann ann", "two at once for each person");
    // Ann has two waiting already.
    const fifth = await app.get("/");
    assert.equal(fifth.status, 429);
    assert.equal(fifth.headers.get("retry-after"), "10");
    assert.match((await fifth.json()).error, /Other exports/);
    const ben = app.get("/", "ben");
    await until(() => names() === "ann ann ben");
    finish("ann");
    await until(() => names() === "ann ben ann");
    finish("ann");
    finish("ann");
    await until(() => names() === "ben ann");
    finish("ben");
    finish("ann");
    for (const r of [...ann, third, fourth, ben])
      assert.equal((await r).status, 200);
    // A client that leaves gives its place back, also while it waits.
    const gone = new AbortController();
    const left = Array.from({ length: 3 }, () =>
      app.get("/", "ann", { signal: gone.signal }).catch(() => "left"),
    );
    await until(() => open.length === 2);
    gone.abort();
    assert.deepEqual(await Promise.all(left), ["left", "left", "left"]);
    await until(() => closed === arrived);
    open.length = 0;
    const next = [app.get("/"), app.get("/")];
    await until(() => open.length === 2);
    finish("ann");
    finish("ann");
    await Promise.all(next);
  } finally {
    app.stop();
  }
});

test("an export that waits too long is told to come back", async () => {
  let first: Response | undefined;
  const app = await serve((app) => {
    app.use(takeTurns({ total: 1, patience: 50 }));
    app.get("/", (_req, res) => (first = res));
  });
  try {
    const running = app.get("/");
    await until(() => !!first);
    const late = await app.get("/");
    assert.equal(late.status, 429);
    assert.equal(late.headers.get("retry-after"), "30");
    first!.send("done");
    assert.equal((await running).status, 200);
  } finally {
    app.stop();
  }
});

test("streams are limited for each session, person and server", async () => {
  const app = await startApp();
  try {
    const ann = await app.person("ann", "editor"),
      ben = await app.person("ben", "viewer");
    const streams: Awaited<ReturnType<typeof app.listen>>[] = [];
    for (let i = 0; i < 6; i++) streams.push(await app.listen(ann));
    assert.ok(streams.every((s) => s.status === 200));
    const refused = await app.call("/api/changes", ann);
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get("retry-after"), "30");
    assert.match((await refused.json()).error, /Too many tabs/);
    // Other people, and other places to sign in, are not affected.
    const other = await app.listen(ben);
    assert.equal(other.status, 200);
    streams[0].close();
    await until(() => streams[0].ended);
    let again;
    for (let i = 0; i < 50; i++) {
      again = await app.listen(ann);
      if (again.status === 200) break;
      await new Promise((done) => setTimeout(done, 20));
    }
    assert.equal(again!.status, 200, "a closed tab makes room");
    for (const s of [...streams, other, again!]) s.close();
  } finally {
    await app.stop();
  }
});

test("many sessions of one person, and many people, have a limit too", () => {
  const hub = liveHub(() => "u", {
    ...streamLimits,
    session: 2,
    person: 3,
    server: 4,
  });
  const res = () =>
    ({ set() {}, write() {}, on() {}, end() {} }) as unknown as Response;
  const open = (name: string, session: string) =>
    hub.open(res(), { book: "main", name, session, role: () => "viewer" });
  try {
    assert.deepEqual(
      [open("ann", "a"), open("ann", "a"), open("ann", "a")],
      [true, true, false],
    );
    assert.deepEqual([open("ann", "b"), open("ann", "c")], [true, false]);
    assert.deepEqual([open("ben", "d"), open("cleo", "e")], [true, false]);
  } finally {
    hub.close();
  }
});

test("every limit belongs to a route that exists", async () => {
  const app = await startApp();
  try {
    const routes = (app.app.router.stack as any[])
      .filter((layer) => layer.route)
      .flatMap((layer) =>
        [layer.route.path].flat().map((path: string) => ({
          path: path.replace(/^\/api/, ""),
          methods: layer.route.methods as Record<string, boolean>,
        })),
      );
    for (const rule of rules)
      assert.ok(
        routes.some(
          (r) => rule.path.test(r.path) && r.methods[rule.method.toLowerCase()],
        ),
        rule.what,
      );
    for (const path of exportPaths)
      assert.ok(
        routes.some(
          (r) => "/api" + r.path === path && (r.methods.get || r.methods.post),
        ),
        path,
      );
  } finally {
    await app.stop();
  }
});

test("one person cannot fill the queue of the export worker", async () => {
  const app = await startApp();
  try {
    const ann = await app.person("ann", "viewer"),
      ben = await app.person("ben", "viewer");
    // An export that never ends, to see who gets as far as the worker.
    let making = 0;
    app.services.exports.make = async (_key, _work, signal) => {
      making++;
      return new Promise((_done, fail) =>
        signal!.addEventListener("abort", () => fail(Error("left"))),
      );
    };
    const left = new AbortController();
    const refused: number[] = [];
    const ask = (cookie: string, path: string) =>
      fetch(app.base + path, { headers: { cookie }, signal: left.signal })
        .then((r) => refused.push(r.status))
        .catch(() => {});
    const paths = ["pdf", "epub", "word", "manuscript"].map((x) => "/api/" + x);
    const chosen = (path: string) =>
      fetch(app.base + path, {
        method: "POST",
        headers: {
          cookie: ann,
          "X-Writer": "1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ format: "pdf" }),
        signal: left.signal,
      })
        .then((r) => refused.push(r.status))
        .catch(() => {});
    const all = [...paths, ...paths].map((path) => ask(ann, path));
    for (const path of ["/api/export", "/api/export/preview"])
      all.push(chosen(path), chosen(path));
    await until(() => refused.length === 6);
    assert.deepEqual(refused, Array(6).fill(429), "two run and four wait");
    assert.equal(making, 2);
    all.push(ask(ben, "/api/epub"));
    await until(() => making === 3);
    left.abort();
    await Promise.all(all);
  } finally {
    await app.stop();
  }
});

test("readers with a link leave places for people with an account", () => {
  const hub = liveHub(() => "u", { ...streamLimits, link: 2, links: 3 });
  const res = () =>
    ({ set() {}, write() {}, on() {}, end() {} }) as unknown as Response;
  let n = 0;
  const open = (link?: string) =>
    hub.open(res(), {
      book: "main",
      name: "person " + ++n,
      session: "session " + n,
      link,
      role: () => "viewer",
    });
  try {
    assert.deepEqual([open("a"), open("a"), open("a")], [true, true, false]);
    assert.deepEqual([open("b"), open("c")], [true, false]);
    assert.deepEqual([open(), open(), open(), open()], Array(4).fill(true));
  } finally {
    hub.close();
  }
});

test("each reader of a link has an allowance, and the link has one too", async () => {
  const app = await serve((app) => {
    app.use((req, res, next) => {
      res.locals.session = res.locals.user.name;
      res.locals.user.guest = {
        link: String(req.get("x-link")),
        person: "",
        book: "",
        role: "viewer",
      };
      next();
    });
    app.use(
      ...limitRequests([
        { what: "updates", limit: 2, link: 3, method: "GET", path: /./ },
      ]),
    );
    app.get("/", (_req, res) => res.send("ok"));
  });
  const ask = async (name: string, link: string) =>
    (await app.get("/", name, { headers: { "x-name": name, "x-link": link } }))
      .status;
  try {
    assert.deepEqual(
      [await ask("ann", "a"), await ask("ann", "a"), await ask("ann", "a")],
      [200, 200, 429],
    );
    assert.deepEqual(
      [await ask("ben", "a"), await ask("ben", "a")],
      [200, 429],
    );
    assert.equal(await ask("cleo", "b"), 200);
  } finally {
    app.stop();
  }
});

test("large files wait for room, and slow ones give it back", async () => {
  const open: { name: string; res: Response }[] = [];
  const app = await serve((app) => {
    const inTransit = filesInTransit({
      total: 10,
      each: 6,
      patience: 80,
    });
    app.get("/:size", (req, res) =>
      inTransit(res, Number(req.params.size), () =>
        open.push({ name: res.locals.user.name, res }),
      ),
    );
  });
  const names = () => open.map((x) => x.name).join(" ");
  try {
    // One file larger than a share still gets through, alone.
    const large = app.get("/99", "ann");
    await until(() => names() === "ann");
    const second = app.get("/1", "ann"),
      ben = app.get("/4", "ben");
    await until(() => names() === "ann ben");
    const late = await second;
    assert.equal(late.status, 429);
    assert.match((await late.json()).error, /Too many files/);
    for (const { res } of open) res.send("done");
    assert.equal((await large).status, 200);
    assert.equal((await ben).status, 200);
    assert.equal(
      (
        await Promise.all([
          app.get("/6", "ann"),
          until(() => open.length === 3).then(() => open[2].res.send("done")),
        ])
      )[0].status,
      200,
    );
  } finally {
    app.stop();
  }
});

test("an answer is prepared once for each version", () => {
  const text = answers({ projects: 2, room: 10 });
  let made = 0;
  const ask = (book: string, project: object, key: string, size = 4) =>
    text(book, project, key, () => String(++made).padStart(size, "0"));
  const first = {},
    second = {};
  assert.equal(ask("a", first, "x"), "0001");
  assert.equal(ask("a", first, "x"), "0001");
  assert.equal(ask("a", first, "y"), "0002");
  // What doesn't fit takes the place of the oldest.
  assert.equal(ask("a", first, "z"), "0003");
  assert.equal(ask("a", first, "y"), "0002");
  assert.equal(ask("a", first, "x"), "0004");
  // A new version, and projects nobody opened for a while.
  assert.equal(ask("a", second, "x"), "0005");
  ask("b", first, "x");
  ask("c", first, "x");
  assert.equal(ask("a", second, "x"), "0008");
  assert.deepEqual(JSON.parse(extend('{"rev":1}', { more: "ä" })), {
    rev: 1,
    more: "ä",
  });
});
