import test from "node:test";
import assert from "node:assert/strict";
import { connection, mailer, mailSettings } from "../server/mail.ts";
import { startApp, type RunningApp } from "./inProcess.ts";
import { mailbox, plainText } from "./smtp.ts";

const DAY = 86400000;
const password = "a-long-enough-password";
const main = [{ id: "main", role: "editor" }];
const only = (r: Response) =>
  r.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
async function invite(app: RunningApp, cookie: string, body: object) {
  const r = await app.call("/api/invitations", cookie, body);
  return { status: r.status, ...(await r.json()) };
}
const look = async (app: RunningApp, token: unknown, cookie = "") => {
  const r = await app.call("/api/invitation", cookie, { token });
  return { status: r.status, ...(await r.json()) };
};
const accept = (app: RunningApp, body: object, cookie = "") =>
  app.call("/api/invitation/accept", cookie, { password, ...body });

test("somebody accepts an invitation once and has the roles in it", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      { access, store } = app.services;
    const second = store.create("Second book"),
      third = store.create("Third book");
    const { token, id } = await invite(app, owner, {
      sender: "Mara Vale",
      projects: [
        { id: "main", role: "viewer" },
        { id: second, role: "editor" },
      ],
    });
    const seen = await look(app, token);
    assert.equal(seen.sender, "Mara Vale");
    assert.deepEqual(
      seen.projects.map((p: any) => p.role),
      ["viewer", "editor"],
    );
    assert.ok(Math.abs(seen.expires - Date.now() - 7 * DAY) < 60000);
    for (const [body, status] of [
      [{ name: "owner" }, 400],
      [{ name: "a" }, 400],
      [{ name: "<b>" }, 400],
      [{ name: "ann", password: "short" }, 400],
      [{ name: "ann", token: "x" }, 410],
    ] as const)
      assert.equal((await accept(app, { token, ...body })).status, status);
    // Two tries at the same moment make one account.
    const both = await Promise.all([
      accept(app, { token, name: "Ann" }),
      accept(app, { token, name: "eve" }),
    ]);
    const statuses = both.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 410]);
    const won = both.find((r) => r.status === 200)!;
    const { name } = await won.json();
    assert.equal(app.services.users.list().length, 1);
    const ann = only(won);
    const roles = ["main", second, third].map((book) =>
      access.role({ name, role: "viewer" }, book),
    );
    assert.deepEqual(roles, ["viewer", "editor", "none"]);
    assert.equal(app.services.users.list()[0].role, "editor");
    const mine = await (await app.call("/api/projects", ann)).json();
    assert.equal(mine.length, 2);
    assert.ok(await app.login(name, password));
    const again = await look(app, token);
    assert.deepEqual([again.status, again.state], [410, "used"]);
    const list = await (await app.call("/api/invitations", owner)).json();
    assert.deepEqual(
      list.invitations.map((x: any) => [x.id, x.state, x.name]),
      [[id, "used", name]],
    );
  } finally {
    await app.stop();
  }
});

test("a token is only ever stored as a hash", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const { token, id } = await invite(app, owner, { projects: main });
    assert.match(token, /^[\w-]{43}$/);
    await look(app, token);
    const { db } = app.store;
    for (const { name } of db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all())
      for (const row of db.prepare(`SELECT * FROM "${name}"`).all())
        assert.ok(!Object.values(row).join("\n").includes(token), String(name));
    for (const path of ["/api/invitations", "/api/audit"]) {
      const text = await (await app.call(path, owner)).text();
      assert.ok(!text.includes(token) && !text.includes('"token"'), path);
    }
    // A new link ends the one before.
    const r = await app.call(`/api/invitations/${id}/resend`, owner, {});
    const next = await r.json();
    assert.notEqual(next.token, token);
    assert.equal((await look(app, token)).state, "unknown");
    assert.equal((await look(app, next.token)).status, 200);
    await app.call("/api/invitations/" + id, owner, undefined, "DELETE");
    assert.equal((await look(app, next.token)).state, "withdrawn");
    assert.equal(
      (await accept(app, { token: next.token, name: "ann" })).status,
      410,
    );
    assert.equal(
      (await app.call(`/api/invitations/${id}/resend`, owner, {})).status,
      404,
    );
  } finally {
    await app.stop();
  }
});

test("an account joins without losing its sign-in or a role", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      { access, store } = app.services;
    const second = store.create("Second book");
    const ann = await app.person("ann", "editor");
    const projects = [
      { id: "main", role: "viewer" },
      { id: second, role: "commenter" },
    ];
    const { token } = await invite(app, owner, { projects });
    assert.equal((await look(app, token, ann)).signedIn, "ann");
    assert.equal(
      (await app.call("/api/invitation/join", owner, { token })).status,
      400,
    );
    assert.equal(
      (await app.call("/api/invitation/join", "", { token })).status,
      401,
    );
    const r = await app.call("/api/invitation/join", ann, { token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.headers.getSetCookie(), []);
    const role = (book: string) =>
      access.role({ name: "ann", role: "editor" }, book);
    assert.deepEqual([role("main"), role(second)], ["editor", "commenter"]);
    assert.equal(
      (await app.call("/api/invitation/join", ann, { token })).status,
      410,
    );
    // A new account made in Ann's browser doesn't sign Ann out.
    const other = await invite(app, owner, { projects });
    const made = await accept(app, { token: other.token, name: "ben" }, ann);
    assert.deepEqual(made.headers.getSetCookie(), []);
    assert.equal((await made.json()).signedIn, "ann");
  } finally {
    await app.stop();
  }
});

test("a co-owner invites into their projects, below their own role", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      { access, store, users } = app.services;
    const second = store.create("Second book");
    const cora = await app.person("cora", "editor");
    access.assign("cora", "main", "co-owner");
    access.delegate(true);
    for (const [projects, status] of [
      [[{ id: "main", role: "co-owner" }], 403],
      [[{ id: second, role: "viewer" }], 403],
      [[...main, { id: second, role: "viewer" }], 403],
      [[{ id: "main", role: "owner" }], 400],
      [[{ id: "gone", role: "viewer" }], 403],
      [[], 400],
      [main, 200],
    ] as const)
      assert.equal(
        (await invite(app, cora, { projects })).status,
        status,
        JSON.stringify(projects),
      );
    // Not in the name of the owner, and not into the owner's list.
    const { token, id } = await invite(app, cora, {
      sender: "The owner",
      projects: main,
    });
    assert.equal((await look(app, token)).sender, "cora");
    const theirs = await invite(app, owner, { projects: main });
    const list = await (await app.call("/api/invitations", cora)).json();
    assert.equal(list.invitations.length, 2);
    assert.equal(
      (
        await app.call(
          "/api/invitations/" + theirs.id,
          cora,
          undefined,
          "DELETE",
        )
      ).status,
      404,
    );
    // It is worth what Cora may do when somebody accepts it.
    access.delegate(false);
    assert.equal((await look(app, token)).state, "withdrawn");
    assert.equal((await accept(app, { token, name: "eve" })).status, 410);
    access.delegate(true);
    assert.equal((await look(app, token)).status, 200);
    access.assign("cora", "main", "editor");
    assert.equal((await accept(app, { token, name: "eve" })).status, 410);
    access.assign("cora", "main", "co-owner");
    access.forget("cora");
    users.remove("cora");
    await users.add("cora", password, "editor");
    access.assign("cora", "main", "co-owner");
    assert.equal((await look(app, token)).state, "withdrawn");
    assert.equal(app.services.invitations.get(id)!.state, "withdrawn");
    // Only the owner turns this on or off.
    const as = await app.login("cora", password);
    for (const method of ["GET", "PUT"])
      assert.equal(
        (
          await app.call(
            "/api/co-owners",
            as,
            method === "PUT" ? { people: true } : undefined,
            method,
          )
        ).status,
        403,
      );
    const off = await app.call(
      "/api/co-owners",
      owner,
      { people: false },
      "PUT",
    );
    assert.deepEqual(await off.json(), { people: false });
    assert.equal(access.delegates(), false);
  } finally {
    await app.stop();
  }
});

test("the list keeps the title of a project somebody lost to itself", async () => {
  const app = await startApp();
  try {
    const { access, store } = app.services;
    const cora = await app.person("cora", "editor");
    const second = store.create("Second book");
    access.delegate(true);
    for (const book of ["main", second])
      access.assign("cora", book, "co-owner");
    const { token } = await invite(app, cora, {
      projects: [{ id: second, role: "viewer" }],
    });
    assert.equal((await accept(app, { token, name: "eve" })).status, 200);
    const titles = async () =>
      (await (await app.call("/api/invitations", cora)).json()).invitations
        .flatMap((x: any) => x.projects)
        .map((x: any) => x.title);
    assert.deepEqual(await titles(), ["Second book"]);
    access.assign("cora", second, "none");
    assert.deepEqual(await titles(), ["Another project"]);
  } finally {
    await app.stop();
  }
});

test("invitations expire, and old ones are forgotten", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      { db } = app.store;
    const { token, id } = await invite(app, owner, { projects: main });
    db.prepare("UPDATE invitations SET expires=?").run(Date.now() - 1);
    assert.equal((await look(app, token)).state, "expired");
    assert.equal((await accept(app, { token, name: "ann" })).status, 410);
    const r = await app.call(`/api/invitations/${id}/resend`, owner, {});
    assert.equal((await look(app, (await r.json()).token)).status, 200);
    app.services.invitations.purge(Date.now() + 36 * DAY);
    assert.equal(app.services.invitations.list().length, 1);
    app.services.invitations.purge(Date.now() + 38 * DAY);
    for (const table of ["invitations", "invitation_places"])
      assert.equal(
        db.prepare("SELECT count(*) AS n FROM " + table).get()!.n,
        0,
      );
  } finally {
    await app.stop();
  }
});

test("an invitation goes out as a plain email", async () => {
  const box = await mailbox();
  const app = await startApp({
    publicUrl: "https://write.example/",
    mail: {
      url: "smtp://127.0.0.1:" + box.port,
      from: "Studio <s@write.example>",
    },
  });
  try {
    const owner = await app.login();
    const p = structuredClone(app.store.head()!.project);
    p.title = "Der Leuchtturm\r\nBcc: eve@example.com";
    app.store.save(app.store.latest(), p, "Autosave");
    const made = await invite(app, owner, {
      email: " ann@example.com ",
      sender: "Mara\r\nX-Evil: 1",
      projects: [{ id: "main", role: "commenter" }],
    });
    assert.deepEqual([made.status, made.sent], [200, true]);
    const [mail] = box.messages;
    assert.deepEqual(mail.to, ["RCPT TO:<ann@example.com>"]);
    assert.match(mail.from, /<s@write\.example>/);
    const head = mail.raw.slice(0, mail.raw.indexOf("\r\n\r\n"));
    assert.doesNotMatch(head, /^(?:Bcc|X-Evil|X-Mailer):/im);
    assert.match(head, /^Content-Type: text\/plain/im);
    const text = plainText(mail.raw);
    assert.ok(text.includes("https://write.example/join#" + made.token));
    assert.match(
      text,
      /Mara X-Evil: 1 invites you to read and comment on “Der/,
    );
    assert.doesNotMatch(text, /<|img|http:/);
    assert.equal(text.match(/https?:/g)!.length, 1);
    // The address in the message is the one from the settings.
    const r = await app.call(
      `/api/invitations/${made.id}/resend`,
      owner,
      {},
      "POST",
      { Host: "evil.example" },
    );
    const again = await r.json();
    assert.equal(again.sent, true);
    const second = plainText(box.messages[1].raw);
    assert.ok(second.includes("https://write.example/join#" + again.token));
    assert.equal((await look(app, made.token)).state, "unknown");
    for (const email of [
      "ann",
      "a@b, c@d",
      "a@b\r\nBcc: c@d",
      "Ann <a@b>",
      "a@b@c",
      "x".repeat(260) + "@example.com",
    ])
      assert.equal(
        (await invite(app, owner, { email, projects: main })).status,
        400,
        email,
      );
    const audit = await (await app.call("/api/audit", owner)).text();
    assert.ok(audit.includes("Invitation") && !audit.includes("ann@example"));
    assert.equal(box.messages.length, 2);
  } finally {
    await app.stop();
    box.stop();
  }
});

test("without a mail server, or when it refuses, the link still works", async () => {
  const box = await mailbox({ refuse: "nobody@example.com" });
  const app = await startApp({
    publicUrl: "https://write.example",
    mail: { url: "smtp://127.0.0.1:" + box.port, from: "s@write.example" },
  });
  const without = await startApp();
  try {
    const owner = await app.login();
    const refused = await invite(app, owner, {
      email: "nobody@example.com",
      projects: main,
    });
    assert.equal(refused.sent, false);
    assert.equal(refused.problem, "The mail server refused this address.");
    assert.equal((await look(app, refused.token)).status, 200);
    box.stop();
    const gone = await invite(app, owner, {
      email: "ann@example.com",
      projects: main,
    });
    assert.equal(gone.problem, "The mail server can’t be reached.");
    const alone = await without.login();
    const none = await invite(without, alone, {
      email: "ann@example.com",
      projects: main,
    });
    assert.equal(none.status, 409);
    assert.equal(
      (await invite(without, alone, { projects: main })).email,
      false,
    );
  } finally {
    await app.stop();
    await without.stop();
    box.stop();
  }
});

test("a password for the mail server stays off open lines", async () => {
  const auth = Buffer.from("\0me\0p@ss").toString("base64"),
    message = { to: "ann@example.com", subject: "Hello", text: "Hello" };
  const box = await mailbox({ auth });
  try {
    const url = (host: string, more = "") =>
      `smtp://me:p%40ss@${host}:${box.port}${more}`;
    const from = "s@write.example";
    // On this computer nobody listens.
    await mailer({ url: url("127.0.0.1"), from })!(message);
    assert.equal(box.messages.length, 1);
    await assert.rejects(
      mailer({ url: url("127.0.0.1", "/?requireTLS=true"), from })!(message),
      /safe connection|can’t be reached/,
    );
    assert.equal(box.said.filter((x) => x.startsWith("AUTH")).length, 1);
    assert.equal(connection("smtp://me:x@mail.example").requireTLS, true);
    assert.equal(connection("smtp://mail.example").requireTLS, false);
    const wrong = `smtp://me:wrong@127.0.0.1:${box.port}`;
    await assert.rejects(mailer({ url: wrong, from })!(message), (e: Error) => {
      assert.match(e.message, /refused the user name or password/);
      assert.ok(!e.message.includes("wrong"));
      return true;
    });
  } finally {
    box.stop();
  }
});

test("settings for email are checked without repeating them", () => {
  const url = "smtp://me:hidden@mail.example:587",
    from = "Studio <s@write.example>",
    site = "https://write.example";
  assert.equal(mailSettings("", "", site), undefined);
  assert.equal(mailSettings(), undefined);
  assert.deepEqual(mailSettings(url, from, site), { url, from });
  for (const [a, b, c] of [
    [url, "", site],
    ["", from, site],
    [url, from, ""],
    ["https://me:hidden@mail.example", from, site],
    ["mail.example:587", from, site],
    ["smtp://", from, site],
    [url, "Studio", site],
    [url, "s@write.example\nBcc: x@example.com", site],
  ])
    assert.throws(
      () => mailSettings(a, b, c),
      (e: Error) => !e.message.includes("hidden"),
      [a, b, c].join(" | "),
    );
});
