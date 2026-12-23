import test from "node:test";
import assert from "node:assert/strict";
import { blank, newChapter } from "../shared/model.ts";
import type { Book } from "../shared/reading.ts";
import { apply } from "../shared/patch.ts";
import { links, visitors } from "../server/links.ts";
import { isToken, newToken, plainName } from "../server/linkTokens.ts";
import { figure, pictures } from "./illustrated.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

const DAY = 86400000;
async function studio() {
  const app = await startApp();
  const p = blank();
  p.title = "The lamp";
  p.acts[0].title = "Act title";
  p.acts[0].chapters = [1, 2, 3].map((n) => {
    const chapter = newChapter();
    chapter.id = "c" + n;
    chapter.title = "Chapter title " + n;
    Object.assign(chapter.scenes[0], {
      id: "s" + n,
      title: "Working title " + n,
      summary: "Secret summary " + n,
      html: true,
      body: `<p>Text of ${n}.</p>`,
      comments: [
        {
          id: "n" + n,
          author: "ann",
          quote: "",
          body: "Comment on " + n,
          from: 0,
          resolved: false,
        },
      ],
    });
    return chapter;
  });
  p.entries = [
    {
      id: "e1",
      title: "Secret entry",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "Secret",
      always: false,
      manual: false,
    },
  ];
  app.store.save(app.store.latest(), p, "Autosave");
  const owner = await app.login();
  const make = async (choices: object) => {
    const r = await app.call("/api/links", owner, choices);
    assert.equal(r.status, 200, await r.clone().text());
    return r.json() as Promise<{ id: string; token: string }>;
  };
  return { app, owner, make };
}
type Visit = { status: number; body: any; cookie: string };
async function enter(
  app: RunningApp,
  token: string,
  more: object = {},
  cookie = "",
  headers: Record<string, string> = {},
): Promise<Visit> {
  const r = await app.call(
    "/api/link",
    cookie,
    { token, ...more },
    "POST",
    headers,
  );
  return {
    status: r.status,
    body: await r.json().catch(() => null),
    cookie: r.headers.getSetCookie().join("\n"),
  };
}
const only = (cookie: string) => cookie.split(";")[0];
const as = (
  app: RunningApp,
  link: string,
  cookie: string,
  path: string,
  body?: object,
  method?: string,
) => app.call(path, cookie, body, method, { "X-Link": link });

test("tokens are long, random and stored as a hash only", async () => {
  const { app, owner, make } = await studio();
  try {
    const all = new Set(Array.from({ length: 1000 }, newToken));
    assert.equal(all.size, 1000);
    for (const token of all) {
      assert.ok(isToken(token));
      assert.equal(Buffer.from(token, "base64url").length, 32);
    }
    const { id, token } = await make({ role: "viewer", name: "Mara" });
    const { cookie } = await enter(app, token);
    const secret = only(cookie).split("=")[1];
    // Neither is anywhere in the database, the list or the log.
    const { db } = app.store;
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((x) => String(x.name));
    for (const table of tables)
      for (const row of db.prepare(`SELECT * FROM "${table}"`).all())
        for (const value of Object.values(row)) {
          const text = Buffer.from(
            value instanceof Uint8Array ? value : String(value),
          ).toString("latin1");
          assert.ok(!text.includes(token), table);
          assert.ok(!text.includes(secret), table);
        }
    const list = await (await app.call("/api/links", owner)).text();
    assert.ok(list.includes("Mara") && list.includes(id));
    assert.ok(!list.includes(token) && !/token|salt|digest/.test(list));
    const log = await (await app.call("/api/audit", owner)).text();
    assert.ok(log.includes("Mara · viewer · made") && !log.includes(token));
  } finally {
    await app.stop();
  }
});

test("a link opens the book, or the chapters it is for, and nothing else", async () => {
  const { app, make } = await studio();
  try {
    const whole = await make({ role: "viewer", name: "Mara" }),
      part = await make({ role: "commenter", name: "Ben", chapters: ["c2"] });
    const mara = only((await enter(app, whole.token)).cookie),
      ben = only((await enter(app, part.token)).cookie);
    const read = async (link: { id: string }, cookie: string) =>
      (await as(app, link.id, cookie, "/api/reading")).json() as Promise<{
        project: Book;
        user: object;
        expires: number;
      }>;
    const all = await read(whole, mara);
    assert.deepEqual(
      all.project.chapters.map((c) => [c.n, c.title, c.scenes[0].comments]),
      [1, 2, 3].map((n) => [n, "Chapter title " + n, undefined]),
    );
    assert.deepEqual(all.user, { name: "Mara", may: ["read"] });
    assert.ok(Math.abs(all.expires - Date.now() - 30 * DAY) < 60000);
    const some = await read(part, ben);
    assert.deepEqual(
      some.project.chapters.map((c) => [c.n, c.scenes[0].comments?.length]),
      [[2, 1]],
    );
    assert.deepEqual(some.user, { name: "Ben", may: ["read", "comment"] });
    for (const body of [all, some]) {
      const text = JSON.stringify(body);
      assert.ok(!/Working title|Secret/.test(text));
    }
    assert.ok(!/ 1|of 3/.test(JSON.stringify(some.project)));
    // A comment outside the chapters can't be reached, and doesn't exist.
    for (const [body, status] of [
      [{ action: "add", scene: "s2", body: "Fine" }, 200],
      [{ action: "add", scene: "s1", body: "No" }, 404],
      [{ action: "reply", id: "n1", body: "No" }, 404],
      [{ action: "reply", id: "n2", body: "Yes" }, 200],
      [{ action: "add", scene: "s2", quote: "Text of 1", body: "x" }, 409],
    ] as const)
      assert.equal(
        (await as(app, part.id, ben, "/api/comments", body)).status,
        status,
        JSON.stringify(body),
      );
    assert.equal(
      (
        await as(app, whole.id, mara, "/api/comments", {
          action: "add",
          scene: "s1",
          body: "No",
        })
      ).status,
      403,
    );
    const [note, added] =
      app.store.head()!.project.acts[0].chapters[1].scenes[0].comments!;
    assert.equal(note.replies![0].author, "Ben (guest)");
    assert.equal(added.author, "Ben (guest)");
  } finally {
    await app.stop();
  }
});

test("readers hear what changed and get only the difference", async () => {
  const { app, make } = await studio();
  try {
    const { id, token } = await make({
      role: "viewer",
      name: "Mara",
      chapters: ["c1"],
    });
    const cookie = only((await enter(app, token)).cookie);
    const first = await (await as(app, id, cookie, "/api/reading")).json();
    const change = (n: number, body: string) => {
      const p = structuredClone(app.store.head()!.project);
      p.acts[0].chapters[n].scenes[0].body = body;
      app.store.save(app.store.latest(), p, "Autosave");
    };
    change(2, "<p>Words that are not for this link.</p>");
    const none = await (
      await as(app, id, cookie, "/api/reading?from=" + first.rev)
    ).json();
    assert.deepEqual(none.patch, []);
    change(0, "<p>New words.</p>");
    const next = await (
      await as(app, id, cookie, "/api/reading?from=" + first.rev)
    ).json();
    const book = apply(first.project, next.patch) as Book;
    assert.equal(book.chapters[0].scenes[0].body, "<p>New words.</p>");
    assert.ok(!JSON.stringify(next).includes("not for this link"));
  } finally {
    await app.stop();
  }
});

test("a sign-in and a link don't get in each other's way", async () => {
  const { app, make } = await studio();
  try {
    const ann = await app.person("ann", "editor");
    const { id, token } = await make({ role: "viewer", name: "Mara" });
    const { cookie } = await enter(app, token, {}, ann);
    assert.match(cookie, new RegExp("^so_link_" + id + "=[\\w-]{43};"));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.ok(!cookie.includes("nw_session"));
    const both = ann + "; " + only(cookie);
    // Signed in, with every right of an editor.
    const mine = await (await app.call("/api/project", both)).json();
    assert.equal(mine.user.role, "editor");
    // On the page of the link, only what the link allows.
    const read = await (await as(app, id, both, "/api/reading")).json();
    assert.deepEqual(read.user, { name: "Mara", may: ["read"] });
    assert.equal((await as(app, id, both, "/api/project")).status, 403);
    assert.equal((await as(app, id, both, "/api/history")).status, 403);
    assert.equal(
      (await as(app, id, both, "/api/logout", {}, "POST")).status,
      403,
    );
    // A sign-in doesn't stand in for a link, and a link not for a sign-in.
    assert.equal((await as(app, id, ann, "/api/reading")).status, 401);
    assert.equal((await app.call("/api/project", only(cookie))).status, 401);
    // Leaving the link keeps the sign-in.
    const left = await as(app, id, both, "/api/link", undefined, "DELETE");
    assert.equal(left.status, 200);
    assert.ok(!left.headers.getSetCookie().join().includes("nw_session"));
    assert.equal((await as(app, id, both, "/api/reading")).status, 401);
    assert.equal((await app.call("/api/project", both)).status, 200);
  } finally {
    await app.stop();
  }
});

test("links ask for a name and a passcode when they should", async () => {
  const { app, make } = await studio();
  try {
    const { id, token } = await make({
      role: "commenter",
      passcode: "blue harbour",
    });
    const asked = await enter(app, token);
    assert.deepEqual(asked.body, { needs: { name: true, passcode: true } });
    assert.equal(asked.cookie, "");
    // Nothing about the project before the passcode is right.
    const wrong = await enter(app, token, { name: "Zoë", passcode: "blue" });
    assert.equal(wrong.status, 403);
    assert.ok(!JSON.stringify([asked, wrong]).includes("lamp"));
    for (const name of ["", " ", "\u202e", "***", 5, null]) {
      const r = await enter(app, token, { name, passcode: "blue harbour" });
      assert.deepEqual(r.body?.needs, { name: true, passcode: true });
    }
    const zoe = await enter(app, token, {
      name: "  Zoë\u202e  the\u0000 reader ",
      passcode: "blue harbour",
    });
    assert.equal(zoe.status, 200);
    const cookie = only(zoe.cookie);
    const { user } = await (await as(app, id, cookie, "/api/reading")).json();
    assert.equal(user.name, "Zoë the reader");
    // The same browser comes back without any question.
    const again = await enter(app, token, {}, cookie);
    assert.deepEqual([again.body, again.cookie], [{ link: id }, ""]);
    // Two people with the same name can't change each other's comments.
    const other = only(
      (
        await enter(app, token, {
          name: "Zoë the reader",
          passcode: "blue harbour",
        })
      ).cookie,
    );
    const say = async (who: string, body: object) =>
      (await as(app, id, who, "/api/comments", body)).json();
    const { id: comment } = await say(cookie, {
      action: "add",
      scene: "s1",
      body: "Mine",
    });
    const refused = await say(other, {
      action: "edit",
      id: comment,
      body: "Yours",
    });
    assert.match(refused.error, /comments you wrote/);
  } finally {
    await app.stop();
  }
});

test("ended links stop at once and say why", async () => {
  const { app, owner, make } = await studio();
  try {
    const { id, token } = await make({ role: "commenter", name: "Mara" });
    const cookie = only((await enter(app, token)).cookie);
    const stream = await as(app, id, cookie, "/api/changes");
    assert.equal(stream.status, 200);
    const closed = (async () => {
      for await (const _ of stream.body as any);
    })();
    const list = await (
      await app.call("/api/links/" + id, owner, undefined, "DELETE")
    ).json();
    assert.equal(list[0].state, "revoked");
    await closed;
    for (const path of ["/api/reading", "/api/comments", "/api/media/x"]) {
      const r = await as(app, id, cookie, path);
      assert.equal(r.status, 401);
      assert.equal((await r.json()).state, "revoked");
    }
    assert.equal((await enter(app, token)).body.state, "revoked");
    // Expired
    const old = await make({ role: "viewer", name: "Ben", days: 1 });
    const ben = only((await enter(app, old.token)).cookie);
    app.store.db
      .prepare("UPDATE reader_links SET expires=? WHERE id=?")
      .run(Date.now() - 1, old.id);
    const r = await as(app, old.id, ben, "/api/reading");
    assert.equal((await r.json()).state, "expired");
    assert.equal((await enter(app, old.token)).body.state, "expired");
    // Never existed
    for (const token of [newToken(), "", "x", null, { a: 1 }, "%", 5])
      assert.equal((await enter(app, token as string)).body.state, "unknown");
    for (const link of [id.replace(/./, "z"), "", "a".repeat(16), "../x"])
      assert.equal(
        (await as(app, link, cookie, "/api/reading")).status,
        401,
        link,
      );
  } finally {
    await app.stop();
  }
});

test("choices for a link are checked", async () => {
  const { app, owner } = await studio();
  try {
    for (const [choices, status] of [
      [{ role: "editor" }, 400],
      [{ role: "owner" }, 400],
      [{}, 400],
      [{ role: "viewer", days: 366 }, 400],
      [{ role: "viewer", days: 0 }, 400],
      [{ role: "viewer", days: 1.5 }, 400],
      [{ role: "viewer", passcode: "12345" }, 400],
      [{ role: "viewer", name: "***" }, 400],
      [{ role: "viewer", chapters: [] }, 400],
      [{ role: "viewer", chapters: ["gone"] }, 409],
      [{ role: "viewer", days: 365, chapters: ["c1", "c1"] }, 200],
    ] as const)
      assert.equal(
        (await app.call("/api/links", owner, choices)).status,
        status,
        JSON.stringify(choices),
      );
    const [link] = await (await app.call("/api/links", owner)).json();
    assert.deepEqual(link.chapters, ["c1"]);
  } finally {
    await app.stop();
  }
});

test("guessing tokens and passcodes is slow", async () => {
  const { app, make } = await studio();
  try {
    const { token } = await make({
      role: "viewer",
      name: "Mara",
      passcode: "blue harbour",
    });
    const tries = await Promise.all(
      Array.from({ length: 30 }, () =>
        enter(app, token, { passcode: "wrong one" }),
      ),
    );
    assert.ok(tries.every((x) => x.status === 403 || x.status === 429));
    assert.ok(tries.filter((x) => x.status === 403).length <= 8);
    assert.equal((await enter(app, newToken())).status, 429);
  } finally {
    await app.stop();
  }
});

test("a co-owner's links end with their place in the project", async () => {
  const { app, owner } = await studio();
  try {
    const { access, users } = app.services;
    access.delegate(true);
    const other = app.store.create("Another project");
    const states = async () =>
      (await (await app.call("/api/links", owner)).json()).map((x: any) => [
        x.creator,
        x.state,
      ]);
    for (const name of ["cora", "carl"]) {
      const cookie = await app.person(name, "viewer");
      access.assign(name, "main", "co-owner");
      const make = (book: string) =>
        app.call("/api/links", cookie, { role: "viewer" }, "POST", {
          "X-Project": book,
        });
      assert.equal((await make("main")).status, 200);
      assert.equal((await make(other)).status, 403);
    }
    await app.call("/api/links", owner, { role: "viewer" });
    access.assign("cora", other, "viewer");
    assert.ok((await states()).every(([, state]: any) => state === "open"));
    access.assign("cora", "main", "editor");
    users.remove("carl");
    assert.deepEqual((await states()).sort(), [
      ["carl", "revoked"],
      ["cora", "revoked"],
      ["owner", "open"],
    ]);
  } finally {
    await app.stop();
  }
});

test("a deleted project takes its links along, and old ones are forgotten", async () => {
  const { app, make } = await studio();
  try {
    const { token } = await make({ role: "viewer", name: "Mara" });
    await enter(app, token);
    const { db } = app.store,
      list = links(db);
    const count = (table: string) =>
      db.prepare("SELECT count(*) AS n FROM " + table).get()!.n;
    list.purge(Date.now() + 119 * DAY);
    assert.equal(count("reader_links"), 1);
    list.purge(Date.now() + 121 * DAY);
    assert.deepEqual([count("reader_links"), count("reader_visits")], [0, 0]);
    await enter(app, (await make({ role: "viewer", name: "Ben" })).token);
    app.store.create("Other");
    app.store.remove("main");
    assert.deepEqual([count("reader_links"), count("reader_visits")], [0, 0]);
  } finally {
    await app.stop();
  }
});

test("names are plain text of a sensible length", () => {
  for (const [given, name] of [
    ["Ana", "Ana"],
    ["  Ana \n Maria ", "Ana Maria"],
    ["A\u202en\u200ba", "Ana"],
    ["Мария", "Мария"],
    ["x".repeat(900), "x".repeat(40)],
    ["👩‍🚀 Zoe", "👩‍🚀 Zoe"].map((x) => x.replace("\u200d", "\u200d")),
    ["!!!", ""],
    ["", ""],
  ])
    assert.equal(plainName(given), name);
  for (const value of [undefined, 5, {}, ["a"]])
    assert.equal(plainName(value), "");
});

test("writers see the readers' copy on the reading page, and can quote it", async () => {
  const { app, owner } = await studio();
  try {
    const p = structuredClone(app.store.head()!.project);
    Object.assign(p.acts[0].chapters[0].scenes[0], {
      body: "<p>Suggested words.</p>",
      tracking: {
        author: "ann",
        date: "2026-12-01",
        body: "<p>Agreed words.</p>",
        html: true,
      },
    });
    app.store.save(app.store.latest(), p, "Autosave");
    for (const cookie of [owner, await app.person("ann", "editor")]) {
      const { project, user } = await (
        await app.call("/api/reading", cookie)
      ).json();
      const [scene] = (project as Book).chapters[0].scenes;
      assert.equal(scene.body, "<p>Agreed words.</p>");
      assert.ok(scene.comments!.some((note) => note.id === "n1"));
      assert.ok(user.may.includes("write"));
      assert.ok(!/Suggested|Secret|Working/.test(JSON.stringify(project)));
      for (const [quote, status] of [
        ["Agreed words", 200],
        ["Suggested words", 200],
        ["Words nobody wrote", 409],
      ])
        assert.equal(
          (
            await app.call("/api/comments", cookie, {
              action: "add",
              scene: "s1",
              body: "Good",
              quote,
            })
          ).status,
          status,
        );
    }
  } finally {
    await app.stop();
  }
});

test("pictures are for those who see the scene they stand in", async () => {
  const { app, owner, make } = await studio();
  try {
    const add = async (name: "png" | "jpeg") => {
      const r = await fetch(app.base + "/api/media?title=" + name, {
        method: "POST",
        headers: {
          cookie: owner,
          "X-Writer": "1",
          "Content-Type": "application/octet-stream",
        },
        body: new Uint8Array(pictures[name]),
      });
      assert.equal(r.status, 200);
      return (await r.json()).id as string;
    };
    const first = await add("png"),
      second = await add("jpeg"),
      suggested = await add("png"),
      drafted = await add("jpeg"),
      entry = await add("png");
    const p = structuredClone(app.store.head()!.project);
    const [one, two] = p.acts[0].chapters.map((c) => c.scenes[0]);
    const text = "<p>Text.</p>" + figure(first);
    Object.assign(one, {
      body: text + figure(suggested),
      tracking: { author: "ann", date: "2026-12-01", body: text, html: true },
      drafts: [{ id: "d1", title: "Old", body: figure(drafted), html: true }],
    });
    two.body = "<p>Text.</p>" + figure(second);
    p.entries[0].imageId = entry;
    app.store.save(app.store.latest(), p, "Autosave");

    const part = await make({
        role: "commenter",
        name: "Ben",
        chapters: ["c1"],
      }),
      whole = await make({ role: "viewer", name: "Mara" });
    const ben = only((await enter(app, part.token)).cookie),
      mara = only((await enter(app, whole.token)).cookie);
    const files = [first, second, suggested, drafted, entry];
    const status = (ask: (path: string) => Promise<Response>) =>
      Promise.all(
        files.map(async (id) => (await ask("/api/media/" + id)).status),
      );
    assert.deepEqual(
      await status((path) => as(app, part.id, ben, path)),
      [200, 404, 404, 404, 404],
    );
    assert.deepEqual(
      await status((path) => as(app, whole.id, mara, path)),
      [200, 200, 404, 404, 404],
    );
    for (const role of ["viewer", "commenter"] as const) {
      const cookie = await app.person("some-" + role, "viewer");
      app.services.access.assign("some-" + role, "main", role);
      assert.deepEqual(
        await status((path) => app.call(path, cookie)),
        [200, 200, 404, 404, 200],
        role,
      );
    }
    const ann = await app.person("ann", "editor");
    assert.deepEqual(
      await status((path) => app.call(path, ann)),
      files.map(() => 200),
    );
    // A browser sends no header of ours with a picture, and keeps no copy
    // that would outlive the link.
    const seen = await fetch(
      app.base + "/api/media/" + first + "?link=" + part.id,
      { headers: { cookie: ben } },
    );
    assert.equal(seen.status, 200);
    assert.equal(seen.headers.get("cache-control"), "private, no-cache");
    await app.call("/api/links/" + part.id, owner, undefined, "DELETE");
    assert.equal(
      (await as(app, part.id, ben, "/api/media/" + first)).status,
      401,
    );
  } finally {
    await app.stop();
  }
});

test("wrong passcodes slow down only their own address", async () => {
  const app = await startApp({ trustProxy: "1" });
  try {
    const owner = await app.login();
    const made = await app.call("/api/links", owner, {
      role: "viewer",
      passcode: "right passcode",
    });
    const { token } = (await made.json()) as { token: string };
    const come = (passcode: string, address: string) =>
      enter(app, token, { name: "Mara", passcode }, "", {
        "X-Forwarded-For": address,
      });
    // Ten at once: five are checked, three wait and the others are refused.
    const wrong = Array.from({ length: 10 }, (_, i) =>
      come("wrong passcode " + i, "192.0.2.1"),
    );
    assert.equal((await come("right passcode", "192.0.2.2")).status, 200);
    const codes = (await Promise.all(wrong)).map((x) => x.status);
    assert.deepEqual(new Set(codes), new Set([403, 429]));
  } finally {
    await app.stop();
  }
});

test("new readers never take the place of others", async () => {
  const { app, make } = await studio();
  try {
    const { id, token } = await make({ role: "commenter" });
    const mara = only((await enter(app, token, { name: "Mara" })).cookie);
    const { db } = app.store,
      list = app.services.links,
      link = list.byToken(token)!;
    const now = Date.now();
    const seen = () => db.prepare("UPDATE reader_visits SET used=?").run(now);
    // Written at once. A slow disk would need longer than connections wait.
    db.exec("BEGIN");
    for (let i = 1; i < visitors; i++) assert.ok(list.enter(link, "R" + i));
    db.exec("COMMIT");
    db.prepare("UPDATE reader_visits SET created=?").run(now - 3 * DAY);
    seen();
    assert.equal(list.enter(link, "One more"), undefined);
    const refused = await enter(app, token, { name: "One more" });
    assert.equal(refused.status, 429);
    assert.match(refused.body.error, /as many readers as it can have/);
    assert.equal((await as(app, id, mara, "/api/reading")).status, 200);
    // Whoever never came back after the first day makes room.
    db.prepare("UPDATE reader_visits SET used=created WHERE name='R7'").run();
    assert.ok(list.enter(link, "One more"));
    assert.equal(list.enter(link, "Another"), undefined);
  } finally {
    await app.stop();
  }
});

test("a link is not made for somebody who lost the project meanwhile", async () => {
  const { app } = await studio();
  try {
    const link = {
      book: "main",
      creator: "ann",
      name: "",
      role: "viewer" as const,
      days: 1,
      passcode: "a passcode",
    };
    let allowed = true;
    const made = app.services.links.create(link, () => allowed);
    allowed = false;
    assert.equal(await made, undefined);
    assert.equal(app.services.links.count("main"), 0);
  } finally {
    await app.stop();
  }
});
