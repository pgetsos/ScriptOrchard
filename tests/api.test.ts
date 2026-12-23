import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { outline } from "../shared/model.ts";
import { ownerPassword, serve, testFolder, writerPassword } from "./serve.ts";

const docs = JSON.parse(readFileSync("docs/openapi.json", "utf8"));

async function start(t: { after: (fn: () => Promise<void>) => void }) {
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login();
  await s.call("server/features", owner, { tokens: true }, "PUT");
  const create = (cookie: string, more = {}) =>
    s.call("tokens", cookie, {
      label: "Script",
      book: "main",
      scopes: ["read", "write", "export"],
      days: 30,
      password: ownerPassword,
      ...more,
    });
  const token = async (cookie: string, more = {}) => {
    const r = await create(cookie, more);
    if (!r.ok) throw Error(await r.text());
    return ((await r.json()) as { token: string }).token;
  };
  /** As a program does it: no cookie, no header of the app. */
  const ask = (
    token: string,
    path: string,
    body?: unknown,
    method = body ? "PUT" : "GET",
    headers: Record<string, string> = {},
  ) =>
    fetch(s.base + "/api/v1" + path, {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  return { s, dir, owner, create, token, ask };
}
/** Replaces references, so that one part of the description stands alone. */
const resolved = (value: any): any =>
  Array.isArray(value)
    ? value.map(resolved)
    : value && typeof value === "object"
      ? value.$ref
        ? resolved(
            value.$ref
              .slice(2)
              .split("/")
              .reduce((at: any, key: string) => at[key], docs),
          )
        : Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, resolved(v)]),
          )
      : value;
/** Checks an answer against docs/openapi.json, also for fields not named there. */
async function matches(r: Response, path: string, method = "get") {
  const described = resolved(docs.paths[path][method].responses[r.status]);
  assert.ok(described, `${method} ${path} describes ${r.status}`);
  const type = r.headers.get("content-type")!.split(";")[0];
  const content = described.content[type];
  assert.ok(content, `${path} describes ${type}`);
  if (type !== "application/json") return;
  const closed = (schema: any): any =>
    schema && typeof schema === "object" && !Array.isArray(schema)
      ? Object.fromEntries(
          Object.entries(schema)
            .map(([k, v]) => [k, closed(v)] as [string, unknown])
            .concat(
              schema.type === "object" ? [["additionalProperties", false]] : [],
            ),
        )
      : schema;
  const value = await r.clone().json();
  const { error } = z.fromJSONSchema(closed(content.schema)).safeParse(value);
  assert.equal(error, undefined, `${path}: ${error}`);
}

test("the description and the server have the same addresses", async (t) => {
  const { s, ask, token, owner } = await start(t);
  const router = (s.app as any).router.stack.find(
    (x: any) => x.name === "router" && !x.route,
  ).handle;
  const real = router.stack
    .filter((x: any) => x.route)
    .flatMap(({ route }: any) =>
      Object.keys(route.methods).map(
        (method) =>
          method +
          " " +
          route.path.replace(/:(\w+)/g, (_: string, x: string) => `{${x}}`),
      ),
    )
    .sort();
  const described = Object.entries<any>(docs.paths)
    .flatMap(([path, item]) =>
      Object.keys(item)
        .filter((x) => x !== "parameters")
        .map((method) => method + " " + path),
    )
    .sort();
  assert.ok(real.length >= 9);
  assert.deepEqual(described, real);
  const guide = readFileSync("docs/api.md", "utf8");
  for (const line of described) {
    const [method, path] = line.split(" ");
    assert.ok(guide.includes(`\`${method.toUpperCase()} ${path}\``), line);
  }
  assert.equal((await ask(await token(owner), "/nothing")).status, 404);
});

test("a program reads, writes and exports one project", async (t) => {
  const { s, owner, token, ask } = await start(t);
  const head = s.store.head("main")!;
  const project = structuredClone(head.project);
  project.title = "The orchard";
  const chapter = project.acts[0].chapters[0],
    [scene] = chapter.scenes;
  Object.assign(scene, {
    title: "Rain",
    status: "Draft",
    html: true,
    body: '<h2>Night</h2><p>It <em>rained</em> on <strong>the</strong> roof.</p><p align="right">Again.</p>',
  });
  chapter.scenes.push({
    ...structuredClone(scene),
    id: "second-scene",
    title: "Sun",
    body: "<p>Later</p>",
  });
  project.entries.push({
    id: "entry-1",
    title: "Anna",
    category: "Character",
    tags: ["family"],
    aliases: ["Ann"],
    body: "Climbs trees.",
    always: false,
    manual: false,
    fields: [{ id: "f", name: "Age", value: "9" }],
    relations: [{ id: "r", other: "entry-2", description: "sister" }],
  });
  assert.ok(s.store.save(head.rev, project, "Draft"));
  const key = await token(owner);
  assert.match(key, /^sorch_[\w-]{43}$/);

  const read = async (path: string, name: string) => {
    const r = await ask(key, path);
    assert.equal(r.status, 200, await r.clone().text());
    await matches(r, name);
    return r.json() as Promise<any>;
  };
  const p = "/projects/main",
    P = "/projects/{project}";
  const { projects } = await read("/projects", "/projects");
  assert.equal(projects.length, 1);
  assert.equal(projects[0].title, "The orchard");
  assert.deepEqual(await read(p, P), projects[0]);
  const found = await read(p + "/outline", P + "/outline");
  assert.deepEqual(
    found.acts[0].chapters[0].scenes.map((x: any) => [x.title, x.status]),
    [
      ["Rain", "Draft"],
      ["Sun", "Draft"],
    ],
  );
  const words = await read(p + "/words", P + "/words");
  assert.equal(words.words, projects[0].words);
  assert.equal(words.days.length, 1);
  const { entries } = await read(p + "/codex", P + "/codex");
  assert.deepEqual(entries[0].aliases, ["Ann"]);
  const entry = await read(p + "/codex/entry-1", P + "/codex/{entry}");
  assert.equal(entry.text, "Climbs trees.");
  assert.deepEqual(entry.relations, [
    { entry: "entry-2", description: "sister" },
  ]);

  const path = `${p}/scenes/${scene.id}`,
    name = P + "/scenes/{scene}";
  const html = await read(path, name);
  assert.equal(html.text, scene.body);
  const markdown = await read(path + "?format=markdown", name);
  assert.equal(
    markdown.text,
    "## Night\n\nIt _rained_ on **the** roof.\n\nAgain.",
  );
  assert.match(
    (await read(path + "?format=text", name)).text,
    /It rained on the roof/,
  );

  const put = async (body: object, to = path) => {
    const r = await ask(key, to, body);
    await matches(r, name, "put");
    return { status: r.status, reply: (await r.json()) as any };
  };
  const stored = () =>
    outline(s.store.head("main")!.project).find((r) => r.scene.id === scene.id)!
      .scene;
  // What was read goes back without a change.
  const same = await put({
    revision: html.revision,
    format: "html",
    text: html.text,
  });
  assert.equal(same.status, 200);
  assert.equal(stored().body, scene.body);
  const next = await put({
    revision: same.reply.revision,
    format: "markdown",
    text: "Dry *at last*.\n\n- one\n- two",
  });
  assert.equal(next.status, 200);
  assert.equal(next.reply.words, 5);
  assert.match(stored().body, /<p>Dry <em>at last<\/em>\.<\/p><ul>/);
  assert.equal(stored().status, "Draft");
  const unformatted = await read(path + "?format=text", name);
  assert.match(unformatted.text, /^Dry at last\.\s+one\s+two$/);
  // Only what the editor knows is stored.
  const plain = await put({
    revision: next.reply.revision,
    format: "text",
    text: "a < b\r\n\r\n<script>alert(1)</script>",
  });
  assert.equal(
    stored().body,
    "<p>a &lt; b</p><p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
  );
  const harmful = await put({
    revision: plain.reply.revision,
    format: "html",
    text: '<p onclick="x()">fine</p><script>alert(1)</script><a href="javascript:x">y</a>',
  });
  assert.equal(harmful.status, 200);
  assert.doesNotMatch(stored().body, /onclick|script/);
  // The history says which program it was, and the old text is still there.
  const log = (await s.json("audit?show=writing", owner)) as any[];
  assert.ok(
    log.some((x) => x.actor === "owner · Script"),
    JSON.stringify(log),
  );
  // The words count for the person, who can see and delete them.
  const { db } = s.store;
  assert.deepEqual(
    db
      .prepare("SELECT DISTINCT name FROM writing_days")
      .all()
      .map((row) => row.name),
    ["owner"],
  );
  assert.equal(
    outline(s.store.version("main", html.revision)!).find(
      (r) => r.scene.id === scene.id,
    )!.scene.body,
    scene.body,
  );

  for (const [format, start] of [
    ["epub", "PK"],
    ["pdf", "%PDF"],
    ["screenplay", "%PDF"],
    ["word", "PK"],
    ["markdown", "# The orchard"],
  ]) {
    const r = await ask(key, `${p}/exports/${format}`);
    assert.equal(r.status, 200, format);
    await matches(r, P + "/exports/{format}");
    assert.ok((await r.text()).startsWith(start), format);
  }
  const wrong = await ask(key, p + "/exports/pdf?page=a0");
  assert.equal(wrong.status, 400);
  await matches(wrong, P + "/exports/{format}");
  assert.equal((await ask(key, p + "/exports/constructor")).status, 404);
  assert.equal((await ask(key, path + "?format=toString")).status, 400);
});

test("a program can't overwrite text it has not read", async (t) => {
  const { s, owner, token, ask } = await start(t);
  const key = await token(owner);
  const project = structuredClone(s.store.head("main")!.project);
  const [scene] = project.acts[0].chapters[0].scenes;
  const other = { ...structuredClone(scene), id: "other-scene" };
  project.acts[0].chapters[0].scenes.push(other);
  const save = () => s.store.save(s.store.head("main")!.rev, project, "Draft")!;
  const first = save();
  const put = async (revision: unknown, text = "From a program") => {
    const r = await ask(key, "/projects/main/scenes/" + scene.id, {
      revision,
      format: "text",
      text,
    });
    await matches(r, "/projects/{project}/scenes/{scene}", "put");
    return { status: r.status, ...((await r.json()) as any) };
  };
  // Somebody writes in another scene meanwhile. That is no conflict.
  other.body = "<p>Elsewhere</p>";
  other.html = true;
  const second = save();
  const done = await put(first);
  assert.equal(done.status, 200);
  const now = structuredClone(s.store.head("main")!.project);
  assert.equal(now.acts[0].chapters[0].scenes[1].body, "<p>Elsewhere</p>");
  // The same revision again: this scene is a different one now.
  const late = await put(second, "Too late");
  assert.equal(late.status, 409);
  assert.equal(late.revision, done.revision);
  for (const revision of [undefined, null, "1", 1.5, {}])
    assert.equal((await put(revision)).status, 400);
  for (const revision of [0, -1, 999999])
    assert.equal((await put(revision)).status, 409);
  s.db
    .prepare("INSERT INTO rooms VALUES('main',?,?,?)")
    .run(scene.id, String(done.revision), new Uint8Array(2));
  const shared = await put(done.revision);
  assert.equal(shared.status, 409);
  assert.match(shared.error, /shared draft/);
  assert.equal(
    s.store.head("main")!.project.acts[0].chapters[0].scenes[0].body,
    "<p>From a program</p>",
  );
});

test("a token does only what it was made for", async (t) => {
  const { s, owner, create, token, ask, dir } = await start(t);
  const second = s.store.create("Second");
  const scene = s.store.head("main")!.project.acts[0].chapters[0].scenes[0].id;
  const reader = await token(owner, { scopes: ["read"], label: "Reader" }),
    exporter = await token(owner, { scopes: ["export"], label: "Exporter" });
  const change = { revision: 1, format: "text", text: "x" };
  assert.equal((await ask(reader, "/projects/main/outline")).status, 200);
  assert.equal((await ask(reader, "/projects/main/exports/epub")).status, 403);
  assert.equal(
    (await ask(reader, "/projects/main/scenes/" + scene, change)).status,
    403,
  );
  assert.equal(
    (await ask(exporter, "/projects/main/exports/markdown")).status,
    200,
  );
  assert.equal((await ask(exporter, "/projects")).status, 403);
  // Another project looks the same as one that isn't there.
  const books = s.store.books().map((b) => b.id);
  const other = books.find((id) => id !== "main")!;
  assert.ok(second);
  const [a, b] = await Promise.all(
    [other, "missing"].map(async (id) => {
      const r = await ask(reader, `/projects/${id}/outline`);
      return [r.status, await r.text()];
    }),
  );
  assert.deepEqual(a, b);
  assert.equal(a[0], 404);

  // It opens nothing else, and the session of a browser opens nothing here.
  for (const path of ["tokens", "accounts", "server", "backup", "source"]) {
    const r = await fetch(s.base + "/api/" + path, {
      headers: { Authorization: "Bearer " + reader, "X-Writer": "1" },
    });
    assert.equal(r.status, 401, path);
  }
  const nobody = await fetch(s.base + "/api/workspace", {
    headers: { Authorization: "Bearer " + reader },
  });
  assert.equal(await nobody.json(), null);
  const made = await fetch(s.base + "/api/tokens", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + reader,
      "X-Writer": "1",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      label: "x",
      book: "main",
      scopes: ["read"],
      days: 1,
      password: ownerPassword,
    }),
  });
  assert.equal(made.status, 401);
  const cookies = await ask("", "/projects", undefined, "GET", {
    cookie: owner,
  });
  assert.equal(cookies.status, 401);
  assert.equal(cookies.headers.get("www-authenticate"), "Bearer");
  for (const wrong of ["x", reader + "x", reader.slice(0, -1), "sorch_"])
    assert.equal((await ask(wrong, "/projects")).status, 401);
  // A broken script is told to slow down, and stops nobody else.
  let last = 0;
  for (let i = 0; i < 70; i++) last = (await ask("x", "/projects")).status;
  assert.equal(last, 429);
  assert.equal((await ask(reader, "/projects")).status, 200);

  // Shown once, stored as a fingerprint, in no list and no log.
  s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  assert.equal(readFileSync(dir + "/writer.sqlite").includes(reader), false);
  const lists = JSON.stringify([
    await s.json("tokens", owner),
    await s.json("audit?show=account", owner),
  ]);
  assert.equal(lists.includes(reader.slice(6)), false);
  assert.match(lists, /Created Reader · .+ · read · 30 days/);
  const { tokens } = await s.json("tokens", owner);
  assert.ok(tokens.find((x: any) => x.label === "Reader").used > 0);

  for (const [more, status] of [
    [{ password: "guess" }, 403],
    [{ scopes: [] }, 400],
    [{ scopes: ["manage"] }, 400],
    [{ days: 367 }, 400],
    [{ days: 0 }, 400],
    [{ label: " " }, 400],
    [{ book: "missing" }, 400],
  ] as const)
    assert.equal(
      (await create(owner, more)).status,
      status,
      JSON.stringify(more),
    );
});

test("tokens end with the access of their person", async (t) => {
  const { s, owner, create, token, ask } = await start(t);
  await s.add(owner, "anna");
  await s.add(owner, "ben");
  const anna = await s.login("anna", writerPassword),
    ben = await s.login("ben", writerPassword);
  const mine = { password: writerPassword };
  const works = async (key: string) => (await ask(key, "/projects")).ok;
  const account = (body: object) => s.call("accounts", owner, body);

  let key = await token(anna, mine);
  assert.equal(await works(key), true);
  // Demoted: the token is gone, also after she may write again.
  await account({ name: "anna", permission: "viewer", project: "main" });
  assert.equal(await works(key), false);
  assert.equal((await create(anna, mine)).status, 400);
  await account({ name: "anna", permission: "editor", project: "main" });
  assert.equal(await works(key), false);

  // The same when access changes in a way this code doesn't hear about.
  key = await token(anna, mine);
  s.services.access.assign("anna", "main", "none");
  assert.equal(await works(key), false);
  s.services.access.assign("anna", "main", "editor");
  assert.equal(await works(key), false);

  // A new password from the owner is for accounts in the wrong hands.
  key = await token(anna, mine);
  await s.call("accounts/password", owner, {
    name: "anna",
    password: writerPassword + "2",
  });
  assert.equal(await works(key), false);

  // Removed, and somebody new with the same name.
  key = await token(ben, mine);
  assert.equal(await works(key), true);
  await account({ name: "ben", remove: true });
  await s.add(owner, "ben");
  assert.equal(await works(key), false);

  // The owner sees and ends those of others. They can't touch the owner's.
  const again = await s.login("ben", writerPassword);
  key = await token(again, { ...mine, label: "Ben's" });
  const own = await token(owner);
  const { others, tokens } = await s.json("tokens", owner);
  assert.deepEqual(
    others.map((x: any) => [x.name, x.label]),
    [["ben", "Ben's"]],
  );
  assert.equal((await s.json("tokens", again)).others, undefined);
  const remove = (cookie: string, id: string) =>
    s.call("tokens", cookie, { id }, "DELETE");
  assert.equal((await remove(again, tokens[0].id)).status, 404);
  assert.equal(await works(own), true);
  assert.equal((await remove(owner, others[0].id)).status, 200);
  assert.equal(await works(key), false);

  // Turned off for everybody, and back.
  await s.call("server/features", owner, { tokens: false }, "PUT");
  assert.equal((await ask(own, "/projects")).status, 403);
  assert.equal((await create(owner)).status, 403);
  await s.call("server/features", owner, { tokens: true }, "PUT");
  assert.equal(await works(own), true);

  // With the end of its time, and of its project.
  s.db.prepare("UPDATE tokens SET expiry=?").run(Date.now() - 1);
  assert.equal(await works(own), false);
  s.store.create("Second");
  const second = s.store.books().find((b) => b.id !== "main")!.id;
  const last = await token(owner, { book: second });
  assert.equal(await works(last), true);
  s.store.remove(second);
  assert.equal(await works(last), false);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM tokens").get()!.n, 0);
});

test("one person can't collect tokens without end", async (t) => {
  const { s, owner } = await start(t);
  const { tokens } = s.services;
  const wanted = {
    label: "x",
    book: "main",
    scopes: ["read" as const],
    days: 1,
  };
  for (let i = 0; i < 20; i++) tokens.create("owner", wanted);
  assert.throws(() => tokens.create("owner", wanted), /20 tokens already/);
  // Those that ended make room.
  s.db.prepare("UPDATE tokens SET expiry=1 WHERE rowid<3").run();
  assert.ok(tokens.create("owner", wanted).token);
  assert.equal((await s.json("tokens", owner)).tokens.length, 19);
});
