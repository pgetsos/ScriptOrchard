import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Project } from "../shared/model.ts";
import { retries, webhookLimits } from "../server/webhooks.ts";
import { ownerPassword, serve, testFolder, writerPassword } from "./serve.ts";

type Got = {
  headers: IncomingHttpHeaders;
  body: any;
  raw: string;
  url: string;
};
/** Somebody's program that listens. */
async function receiver() {
  const got: Got[] = [];
  const stub = {
    got,
    url: "",
    status: 200 as number | "cut" | "silent",
    close: async () => {},
    /** Answers wait for this. */
    hold: undefined as Promise<void> | undefined,
  };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    got.push({
      headers: req.headers,
      raw,
      body: JSON.parse(raw),
      url: req.url!,
    });
    await stub.hold;
    if (stub.status === "cut") return req.socket.destroy();
    if (stub.status === "silent") return;
    res.writeHead(stub.status, { location: stub.url + "/elsewhere" }).end("ok");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  stub.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stub.close = async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  };
  return stub;
}
/** Checks a signature as the Standard Webhooks convention describes it. */
function genuine({ headers, raw }: Got, secret: string) {
  const [version, value] = String(headers["webhook-signature"]).split(",");
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  assert.equal(version, "v1");
  assert.ok(
    Math.abs(Number(headers["webhook-timestamp"]) - Date.now() / 1000) < 60,
  );
  return (
    value ===
    createHmac("sha256", key)
      .update(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${raw}`)
      .digest("base64")
  );
}

async function start(t: { after: (fn: () => Promise<void>) => void }) {
  const { dir, remove } = testFolder(),
    listener = await receiver();
  let s = await serve(dir);
  t.after(async () => {
    await s.close();
    await listener.close();
    remove();
  });
  const owner = await s.login();
  const body = (more = {}) => ({
    label: "My program",
    url: listener.url + "/hook/secret-path?key=secret-query",
    events: [
      "scene.saved",
      "chapter.finished",
      "comment.added",
      "backup.failed",
    ],
    allowPrivate: true,
    password: ownerPassword,
    ...more,
  });
  const create = (more = {}, cookie = owner) =>
    s.call("server/webhooks", cookie, body(more));
  const make = async (more = {}) =>
    (await (await create(more)).json()) as { id: string; secret: string };
  const run = () => s.services.background.run("webhooks");
  /** As if this many milliseconds had gone by. */
  const pass = (ms: number) => {
    s.db
      .prepare("UPDATE webhook_deliveries SET due=due-?,created=created-?")
      .run(ms, ms);
    s.db.prepare("UPDATE webhooks SET rest=max(0,rest-?)").run(ms);
  };
  const edit = (
    change: (project: Project) => void,
    label = "Autosave",
    book = "main",
  ) => {
    const { rev, project } = s.store.head(book)!;
    const next = structuredClone(project) as Project;
    change(next);
    const saved = s.store.save(rev, next, label, book, "anna");
    assert.ok(saved);
    return saved;
  };
  return {
    get s() {
      return s;
    },
    dir,
    owner,
    listener,
    body,
    create,
    make,
    run,
    pass,
    edit,
    list: async () => (await s.json("server/webhooks", owner)) as any[],
    async restart() {
      await s.close();
      s = await serve(dir);
    },
  };
}
const first = (project: Project) => project.acts[0].chapters[0].scenes[0];

test("a comment by a commenter or a guest is reported once", async (t) => {
  const { s, owner, listener, make, run, edit } = await start(t);
  await make({ events: ["comment.added"] });
  await s.add(owner, "cleo", "commenter");
  const cleo = await s.login("cleo", writerPassword);
  const { token, id } = (await (
    await s.call("links", owner, { name: "Rita", role: "commenter" })
  ).json()) as { token: string; id: string };
  const rita = (await s.call("link", "", { token })).headers
    .getSetCookie()[0]
    .split(";")[0];
  const scene = first(s.store.head("main")!.project).id;
  const say = async (
    body: object,
    cookie: string,
    headers: Record<string, string> = {},
  ) => {
    const r = await s.call("comments", cookie, body, "POST", headers);
    const said = (await r.json()) as { id: string; error?: string };
    assert.equal(r.status, 200, said.error);
    await run();
    return said.id;
  };
  const remark = () => ({
    action: "add",
    scene,
    body: "Private remark",
    key: randomUUID(),
  });
  const once = remark();
  const one = await say(once, cleo),
    two = await say(remark(), rita, { "X-Link": id });
  // Neither an answer, a repeated request nor the next autosave is a new one.
  await say({ action: "reply", id: two, body: "Thanks" }, cleo);
  assert.equal(await say(once, cleo), one);
  edit((p) => void (p.title = "Another title"));
  await run();
  assert.deepEqual(
    listener.got.map(({ body }) => [body.type, body.data.comments[0].id]),
    [
      ["comment.added", one],
      ["comment.added", two],
    ],
  );
  assert.deepEqual(
    listener.got.map(({ body }) => body.data.by),
    ["cleo", "Rita (guest)"],
  );
  assert.doesNotMatch(
    listener.got.map((x) => x.raw).join(),
    /remark|Thanks|token/,
  );
});

test("saves, finished chapters and comments are reported with a signature", async (t) => {
  const { s, listener, make, run, pass, edit, list } = await start(t);
  const { secret } = await make();
  assert.match(secret, /^whsec_[A-Za-z0-9+/]{43}=$/);
  edit((p) => {
    p.title = "The orchard";
    Object.assign(first(p), {
      title: "Rain",
      html: true,
      body: "<p>Hidden words</p>",
    });
  });
  const rev = edit((p) => {
    first(p).body = "<p>Hidden words of mine</p>";
  });
  // Autosaves are not reported one by one.
  await run();
  assert.equal(listener.got.length, 0);
  pass(61000);
  await run();
  assert.equal(listener.got.length, 1);
  const [saved] = listener.got;
  assert.ok(genuine(saved, secret));
  // The example in the documentation comes to the same result.
  const [, example] = /```js\n([^`]*(?:`[^`]+`[^`]*)*)```/.exec(
    readFileSync("docs/webhooks.md", "utf8"),
  )!;
  const { genuine: described } = await import(
    "data:text/javascript," + encodeURIComponent(example + "export { genuine }")
  );
  assert.equal(described(saved.headers, saved.raw, secret), true);
  assert.equal(described(saved.headers, saved.raw + " ", secret), false);
  assert.equal(saved.url, "/hook/secret-path?key=secret-query");
  assert.equal(saved.headers["content-type"], "application/json");
  assert.match(String(saved.headers["webhook-id"]), /^msg_[\w-]{36}$/);
  assert.equal(saved.body.type, "scene.saved");
  assert.ok(Date.parse(saved.body.timestamp));
  const scene = first(s.store.head("main")!.project);
  assert.deepEqual(saved.body.data, {
    project: { id: "main", title: "The orchard" },
    revision: rev,
    scenes: [
      { id: scene.id, title: "Rain", status: scene.status || null, words: 4 },
    ],
  });

  // A comment is reported at once, without what it says.
  edit((p) => {
    first(p).comments = [
      {
        id: "c1",
        quote: "Hidden",
        body: "Private remark",
        author: "x",
        from: 1,
        resolved: false,
      },
    ];
  });
  await run();
  assert.deepEqual(listener.got[1].body.data.comments, [
    { id: "c1", scene: { id: scene.id, title: "Rain" } },
  ]);
  assert.equal(listener.got[1].body.data.by, "anna");
  // Resolving it is no new comment, and neither is another title a new chapter.
  edit((p) => {
    first(p).comments![0].resolved = true;
    for (const x of p.acts[0].chapters[0].scenes) x.status = "Complete";
  });
  await run();
  assert.equal(listener.got.length, 3);
  assert.equal(listener.got[2].body.type, "chapter.finished");
  assert.equal(
    listener.got[2].body.data.chapters[0].id,
    s.store.head("main")!.project.acts[0].chapters[0].id,
  );
  edit((p) => {
    p.acts[0].chapters[0].title = "Another title";
  });
  await run();
  assert.equal(listener.got.length, 3);
  assert.doesNotMatch(listener.got.map((x) => x.raw).join(), /Hidden|remark/);

  // Backups: told once when they begin to fail.
  s.services.backupDone(false);
  s.services.backupDone(false);
  await run();
  assert.equal(listener.got.length, 4);
  assert.deepEqual(listener.got[3].body.data, { place: "server" });

  // Bringing back earlier text is not writing.
  pass(61000);
  await run();
  const before = listener.got.length;
  edit((p) => {
    first(p).body = "<p>Earlier</p>";
    first(p).comments = [];
  }, "Restore");
  pass(61000);
  await run();
  assert.equal(listener.got.length, before);
  const [hook] = await list();
  assert.ok(hook.deliveries.every((x: any) => x.sent && x.status === 200));
  assert.equal(
    new Set(listener.got.map((x) => x.headers["webhook-id"])).size,
    before,
  );
});

test("a scene saved while a message is on its way goes into the next one", async (t) => {
  const c = await start(t);
  const { listener, make, pass, edit } = c;
  const run = () => c.s.services.background.run("webhooks");
  await make({ events: ["scene.saved"] });
  edit((p) => {
    p.acts[0].chapters[0].scenes.push(
      { ...first(p), id: "second" },
      { ...first(p), id: "third" },
    );
  });
  pass(61000);
  await run();
  listener.got.length = 0;
  const save = (scene: number, title: string) =>
    edit((p) => void (p.acts[0].chapters[0].scenes[scene].title = title));
  const told = () =>
    listener.got.map(({ body }) => body.data.scenes.map((x: any) => x.title));
  const underWay = async (count: number) => {
    while (listener.got.length < count)
      await new Promise((done) => setTimeout(done, 10));
  };

  for (const [status, name] of [
    [200, "arrives"],
    [503, "is refused"],
  ] as const) {
    listener.got.length = 0;
    listener.status = status;
    let answer = () => {};
    listener.hold = new Promise((done) => (answer = done));
    save(0, "First " + name);
    pass(61000);
    const going = run();
    await underWay(1);
    save(1, "Second " + name);
    save(2, "Third " + name);
    answer();
    await going;
    listener.status = 200;
    pass(61000);
    await run();
    assert.deepEqual(told(), [
      ["First " + name],
      // It is sent again as it was.
      ...(status === 200 ? [] : [["First " + name]]),
      ["Second " + name, "Third " + name],
    ]);
  }

  // A restart in the middle: the receiver may have this message already.
  listener.got.length = 0;
  listener.status = "silent";
  save(0, "Fourth");
  pass(61000);
  const going = run();
  await underWay(1);
  await c.restart();
  await going;
  listener.status = 200;
  save(1, "Fifth");
  pass(61000);
  await run();
  assert.deepEqual(told(), [["Fourth"], ["Fourth", "Fifth"]]);
  assert.notEqual(
    listener.got[1].headers["webhook-id"],
    listener.got[0].headers["webhook-id"],
  );
});

test("the address and the secret are kept to themselves", async (t) => {
  const { s, dir, owner, listener, body, create, make, list } = await start(t);
  const { id, secret } = await make();
  s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const file = readFileSync(dir + "/writer.sqlite");
  const seen = JSON.stringify([
    await list(),
    await s.json("server", owner),
    await s.json("audit?show=account", owner),
    await s.json("audit", owner),
  ]);
  for (const hidden of ["secret-path", "secret-query", secret.slice(6)]) {
    assert.equal(file.includes(hidden), false, hidden);
    assert.equal(seen.includes(hidden), false, hidden);
  }
  assert.equal((await list())[0].shown, listener.url + "/…");
  assert.match(seen, /Added My program · 127\.0\.0\.1/);

  const change = (more = {}, cookie = owner) =>
    s.call(
      "server/webhooks",
      cookie,
      { ...body(), url: undefined, id, ...more },
      "PUT",
    );
  // Without a new address the saved one stays, and so does the secret.
  assert.deepEqual(await (await change({ label: "Other" })).json(), { id });
  const test = () => s.call("server/webhooks/test", owner, { id });
  assert.equal((await test()).status, 200);
  assert.equal(listener.got[0].body.type, "test");
  assert.ok(genuine(listener.got[0], secret));
  const renewed = (await (await change({ renew: true })).json()) as any;
  assert.notEqual(renewed.secret, secret);
  await test();
  assert.ok(genuine(listener.got[1], renewed.secret));

  for (const more of [
    { url: "ftp://example.org" },
    { url: "https://user:pass@example.org/" },
    { url: "nonsense" },
    { events: [] },
    { events: ["scene.read"] },
    { label: "" },
    { allowPrivate: "yes" },
  ])
    assert.equal((await create(more)).status, 400, JSON.stringify(more));
  assert.equal((await create({ url: undefined })).status, 400);
  assert.equal((await create({ password: "guess" })).status, 403);
  assert.equal((await change({ password: "guess" })).status, 403);
  await s.add(owner, "anna");
  const anna = await s.login("anna", writerPassword);
  assert.equal((await create({ password: writerPassword }, anna)).status, 403);
  assert.equal((await s.call("server/webhooks", anna)).status, 403);
  assert.equal(
    (await s.call("server/webhooks/test", anna, { id })).status,
    403,
  );

  assert.equal(
    (await s.call("server/webhooks", owner, { id }, "DELETE")).status,
    200,
  );
  assert.equal((await test()).status, 404);
  assert.equal((await list()).length, 0);
  const left = s.db
    .prepare(
      "SELECT (SELECT count(*) FROM webhook_deliveries)+(SELECT count(*) FROM settings WHERE key LIKE 'secret:webhook:%') AS n",
    )
    .get()!;
  assert.equal(left.n, 0);
});

test("private addresses need permission and redirects are not followed", async (t) => {
  const { s, owner, listener, make } = await start(t);
  const { id } = await make({ allowPrivate: false });
  const test = async (which = id) => {
    const r = await s.call("server/webhooks/test", owner, { id: which });
    return { status: r.status, ...((await r.json()) as any) };
  };
  const refused = await test();
  assert.equal(refused.status, 502);
  assert.match(refused.error, /private network/);
  assert.equal(listener.got.length, 0);
  // Not even with permission: the addresses where clouds keep credentials.
  const cloud = await make({ url: "http://169.254.169.254/latest/meta-data/" });
  assert.match((await test(cloud.id)).error, /never used for such a service/);

  const allowed = await make();
  listener.status = 307;
  assert.match((await test(allowed.id)).error, /redirects/);
  assert.equal(listener.got.length, 1);
  listener.status = 500;
  assert.match((await test(allowed.id)).error, /status 500/);
  listener.status = "cut";
  assert.match((await test(allowed.id)).error, /ended the connection/);
  // A test is not tried again.
  assert.equal(
    s.db
      .prepare(
        "SELECT count(*) AS n FROM webhook_deliveries WHERE due IS NOT NULL",
      )
      .get()!.n,
    0,
  );
});

test("a message is tried again, and given up after a day", async (t) => {
  const c = await start(t);
  const { listener, run, pass, edit, list } = c;
  const { secret } = await c.make({ events: ["comment.added"] });
  const comment = (id: string) =>
    edit((p) => {
      (first(p).comments ??= []).push({
        id,
        quote: "",
        body: "",
        author: "",
        from: 0,
        resolved: false,
      });
    });
  listener.status = 503;
  comment("c1");
  await run();
  assert.equal(listener.got.length, 1);
  await run();
  assert.equal(listener.got.length, 1, "not before its time");
  assert.match((await list())[0].deliveries[0].error, /status 503/);
  // Restarting the server loses nothing.
  await c.restart();
  pass(retries[0]);
  await run();
  assert.equal(listener.got.length, 2);
  assert.equal(
    listener.got[1].headers["webhook-id"],
    listener.got[0].headers["webhook-id"],
  );
  assert.ok(genuine(listener.got[1], secret));
  for (const wait of retries.slice(1)) {
    pass(wait);
    await run();
  }
  assert.equal(listener.got.length, 1 + retries.length);
  const [{ deliveries }] = await list();
  assert.equal(deliveries[0].due, null);
  assert.equal(deliveries[0].sent, null);
  assert.equal(deliveries[0].attempts, 1 + retries.length);

  // The next one arrives when the receiver is back.
  pass(86400000);
  listener.status = 204;
  comment("c2");
  await run();
  assert.equal(listener.got.at(-1)!.body.data.comments[0].id, "c2");
  assert.equal(c.s.services.webhooks.count().failing, 0);
});

test("an address that never answers can't fill the database", async (t) => {
  const { s, listener, make, run, list } = await start(t);
  const { id } = await make();
  listener.status = 500;
  const { webhooks } = s.services;
  for (let i = 0; i < webhookLimits.waiting + 80; i++)
    webhooks.emit("backup.failed", { i });
  const count = (where: string) =>
    Number(
      s.db
        .prepare("SELECT count(*) AS n FROM webhook_deliveries WHERE " + where)
        .get()!.n,
    );
  assert.equal(count("due IS NOT NULL"), webhookLimits.waiting);
  assert.equal(count("due IS NULL"), webhookLimits.kept);
  await run();
  await run();
  // One attempt was enough to see that nobody is there now.
  assert.equal(listener.got.length, 1);
  assert.equal((await list())[0].deliveries.length, 20);
  for (let i = 1; i < webhookLimits.hooks; i++) await make();
  const answer = await s.call("server/webhooks", await s.login(), {
    label: "x",
    url: listener.url,
    events: ["backup.failed"],
    allowPrivate: true,
    password: ownerPassword,
  });
  assert.equal(answer.status, 400);
  assert.match(((await answer.json()) as any).error, /10 webhooks already/);
  // Turning one off forgets what waits.
  webhooks.change(id, {
    label: "x",
    events: ["scene.saved"],
    allowPrivate: true,
    on: false,
  });
  assert.equal(count(`hook='${id}' AND due IS NOT NULL`), 0);
});

test("a failing webhook never stands in the way of writing or stopping", async (t) => {
  const c = await start(t);
  const { s, listener, make, edit, pass, run } = c;
  await make();
  listener.status = "silent";
  edit((p) => void (first(p).title = "One"));
  pass(61000);
  const waiting = run();
  while (!listener.got.length) await new Promise((r) => setTimeout(r, 10));
  edit((p) => void (first(p).title = "Two"));
  const began = performance.now();
  await c.restart();
  await waiting;
  assert.ok(performance.now() - began < 5000);
  // It was not counted as an attempt.
  const row = c.s.db
    .prepare("SELECT max(attempts) AS n FROM webhook_deliveries")
    .get()!;
  assert.equal(row.n, 0);
  c.s.db.exec("DROP TABLE webhook_deliveries");
  edit((p) => void (first(p).title = "Three"));
  assert.equal(first(c.s.store.head("main")!.project).title, "Three");
  assert.ok(s);
});

test("messages about a deleted project are not sent", async (t) => {
  const { s, listener, make, edit, pass, run } = await start(t);
  await make();
  s.store.create("Second");
  const book = s.store.books().find((b) => b.id !== "main")!.id;
  edit((p) => void (first(p).title = "Gone"), "Autosave", book);
  s.store.remove(book);
  pass(61000);
  await run();
  assert.equal(listener.got.length, 0);
});

test("a failed off-site copy is reported", async (t) => {
  const { s, listener, make, run } = await start(t);
  await make();
  s.services.offsite.save({
    on: true,
    kind: "webdav",
    url: "http://127.0.0.1:1/",
    user: "orchard",
    secret: "a-throwaway-password",
    passphrase: "a throwaway passphrase",
    region: "",
    bucket: "",
    pathStyle: true,
    folder: "",
    keyId: "",
    allowPrivate: true,
    keep: 3,
  });
  for (let i = 0; i < 2; i++) {
    s.services.offsite.now("owner");
    await s.services.background.run("offsite");
  }
  await run();
  assert.deepEqual(
    listener.got.map((x) => x.body.data),
    [{ place: "offsite" }],
  );
});

test("a workspace restored on another server reports nothing by itself", async (t) => {
  const { s, dir, listener, make, edit, body } = await start(t);
  const { id } = await make({ events: ["comment.added"] });
  s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const there = testFolder();
  copyFileSync(dir + "/writer.sqlite", there.dir + "/writer.sqlite");
  const copy = await serve(there.dir);
  t.after(async () => {
    await copy.close();
    there.remove();
  });
  const owner = await copy.login();
  assert.equal((await copy.json("server/webhooks", owner))[0].state, "paused");
  const { rev, project } = copy.store.head("main")!;
  const next = structuredClone(project) as Project;
  first(next).comments = [
    { id: "c", quote: "", body: "", author: "", from: 0, resolved: false },
  ];
  copy.store.save(rev, next, "Autosave");
  await copy.services.background.run("webhooks");
  assert.equal(listener.got.length, 0);
  // The one it was copied from goes on.
  edit(
    (p) =>
      void (first(p).comments = next.acts[0].chapters[0].scenes[0].comments),
  );
  await s.services.background.run("webhooks");
  assert.equal(listener.got.length, 1);
  // The saved address still opens, so the owner only has to turn it on.
  const on = await copy.call(
    "server/webhooks",
    owner,
    { ...body(), url: undefined, id },
    "PUT",
  );
  assert.equal(on.status, 200);
  const r = await copy.call("server/webhooks/test", owner, { id });
  assert.equal(r.status, 200);
  assert.equal(listener.got.length, 2);
});
