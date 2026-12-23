import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  can,
  refusals,
  roles,
  routes,
  ruleFor,
  scopes,
  type Ability,
  type Role,
  type Scope,
} from "../server/access.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

// Written out again on purpose: a change to the table in server/access.ts must
// be made here as well, by somebody who meant it.
const matrix: Record<Role, Ability[]> = {
  viewer: ["read"],
  commenter: ["read", "comment"],
  editor: ["read", "comment", "desk", "write", "program"],
  "co-owner": ["read", "comment", "desk", "write", "program", "lead", "people"],
  owner: [
    "read",
    "comment",
    "desk",
    "write",
    "program",
    "lead",
    "people",
    "manage",
  ],
};
const abilities = matrix.owner;
/** All that somebody with a reader link can reach, and what it takes. */
const guestRoutes: Record<string, Ability | ""> = {
  "GET /api/source": "",
  "DELETE /api/link": "",
  "GET /api/reading": "read",
  "GET /api/changes": "read",
  "GET /api/media/:id": "read",
  "GET /api/comments": "comment",
  "POST /api/comments": "comment",
};

test("every role has the abilities it should have, and no others", () => {
  assert.deepEqual([...roles].sort(), Object.keys(matrix).sort());
  // A new ability has a sentence for people without it, and a line above.
  assert.deepEqual(
    Object.keys(refusals)
      .filter((x) => x !== "account")
      .sort(),
    [...abilities].sort(),
  );
  for (const role of roles)
    assert.deepEqual(
      abilities.filter((ability) => can(role, ability)),
      matrix[role],
      role,
    );
});

const programs = "/api/v1";
/** Every route of an application, as "GET /api/project". */
function listed(app: RunningApp) {
  const read = (stack: any[], under = ""): string[] =>
    stack.flatMap((layer) => {
      const { route, handle } = layer;
      if (handle?.stack) {
        // Express doesn't tell where a router is, so it is tried.
        assert.ok(
          !under && layer.match(programs + "/x")?.path === programs,
          "a router stands where this test does not look",
        );
        return read(handle.stack, programs);
      }
      return route
        ? [route.path].flat().flatMap((path: string) =>
            Object.keys(route.methods).length > 20
              ? ["ALL " + under + path]
              : Object.keys(route.methods)
                  .filter((method) => method !== "_all")
                  .map((method) => method.toUpperCase() + " " + under + path),
          )
        : [];
    });
  return read(app.app.router.stack);
}

test("the table knows every route, and no route that is gone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "so-desktop-"));
  const before = process.env.DATA_DIR;
  process.env.DATA_DIR = join(dir, "data");
  // @ts-expect-error The Desktop service is plain JavaScript.
  const local = await import("../packaging/standalone/service.mjs");
  if (before === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = before;
  const server = await startApp({
      desktopCompute: true,
      metricsToken: "m".repeat(40),
    }),
    desktop = await startApp({ local });
  try {
    const found = [...new Set([...listed(server), ...listed(desktop)])];
    assert.ok(found.length > 60, "found " + found.length);
    assert.deepEqual(
      found.filter((route) => !Object.hasOwn(routes, route)),
      [],
      "add these routes to the table in server/access.ts",
    );
    assert.deepEqual(
      Object.keys(routes).filter((route) => !found.includes(route)),
      [],
      "these routes no longer exist",
    );
    // What the Desktop app adds is for its owner.
    const editor = await desktop.person("ann", "editor");
    for (const route of listed(desktop)) {
      const [method, path] = route.split(" ");
      if (listed(server).includes(route) || !path.startsWith("/api/")) continue;
      if (routes[route] !== "manage") continue;
      const r = await desktop.call(path, editor, {}, method);
      assert.equal(r.status, 403, route);
      await r.body?.cancel();
    }
  } finally {
    await server.stop();
    await desktop.stop();
    local.queue.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("addresses that are written another way find the same rule or none", () => {
  const needs = (method: string, path: string) => ruleFor(method, path)?.needs;
  assert.equal(needs("GET", "/api/history"), "desk");
  assert.equal(needs("HEAD", "/api/history"), "desk");
  assert.equal(needs("GET", "/api/history/"), "desk");
  assert.equal(needs("GET", "/api/history/5"), "desk");
  assert.equal(needs("PROPFIND", "/api/jobs"), "manage");
  assert.equal(needs("DELETE", "/api/sessions/revoke-others"), "account");
  for (const path of [
    "/api/History",
    "/api//history",
    "/api/history//",
    "/api/%68istory",
    "/api/history/5/6",
    "/api/history/%",
    "/api/__proto__",
    "/api",
    "",
  ])
    assert.equal(needs("GET", path), undefined, path);
  assert.equal(needs("OPTIONS", "/api/history"), undefined);
});

/** A request that goes past the table, with as little effect as possible. */
const bodies: Record<string, object> = {
  "POST /api/accounts": { name: "nobody", permission: "viewer" },
  "PUT /api/project": { rev: 0 },
  "POST /api/recall": { rev: 0 },
  "POST /api/passages": { rev: 0 },
};
const said = new Set<string>([
  ...Object.values(refusals),
  "Not found",
  "Project unavailable",
]);
/** Tries a route and tells whether the table let the request through. */
async function passes(
  app: RunningApp,
  route: string,
  cookie: string,
  headers: Record<string, string> = {},
) {
  const [verb, pattern] = route.split(" ");
  const method = verb === "ALL" ? "GET" : verb;
  const path = pattern
    .replace("projects/:id", "projects/main")
    .replace(/:\w+/, "x");
  const r = await app.call(
    path,
    cookie,
    method === "GET" ? undefined : (bodies[route] ?? {}),
    method,
    headers,
  );
  if (r.headers.get("content-type")?.startsWith("text/event-stream")) {
    await r.body!.cancel();
    return true;
  }
  const text = await r.text();
  // 502 is the word for another computer that did not answer well.
  assert.ok(
    r.status < 500 || r.status === 502,
    route + " answered " + r.status + " " + text,
  );
  if (r.status === 401) return false;
  let error;
  try {
    error = JSON.parse(text).error;
  } catch {
    // A file, or no text at all.
  }
  return !said.has(error);
}

test("every route answers exactly the people the table names", async () => {
  const app = await startApp({ desktopCompute: true });
  // Where the check of free space looks.
  process.env.DATA_DIR = app.dir;
  try {
    const { access } = app.services;
    const other = app.store.create("Another project");
    const person = async (name: string, role: Role | "none", book = "main") => {
      const cookie = await app.person(name, "viewer");
      access.assign(name, "main", "none");
      if (role !== "none") access.assign(name, book, role);
      return cookie;
    };
    type Visitor = {
      cookie: string;
      headers?: Record<string, string>;
      /** What the matrix allows, or nothing for somebody who stays outside. */
      may: Ability[];
      account: boolean;
      /** Came with a reader link. */
      guest?: true;
    };
    const visitors: Record<string, Visitor> = {
      stranger: { cookie: "", may: [], account: false },
      "made-up session": {
        cookie: "nw_session=" + "a".repeat(64),
        may: [],
        account: false,
      },
      "no access": {
        cookie: await person("nora", "none"),
        may: [],
        account: true,
      },
      "co-owner of another project": {
        cookie: await person("otto", "co-owner", other),
        may: [],
        account: true,
      },
      viewer: {
        cookie: await person("vera", "viewer"),
        may: matrix.viewer,
        account: true,
      },
      commenter: {
        cookie: await person("cleo", "commenter"),
        may: matrix.commenter,
        account: true,
      },
      editor: {
        cookie: await person("edda", "editor"),
        may: matrix.editor,
        account: true,
      },
      "co-owner": {
        cookie: await person("cora", "co-owner"),
        may: matrix["co-owner"].filter((x) => x !== "people"),
        account: true,
      },
      owner: { cookie: await app.login(), may: matrix.owner, account: true },
    };
    const gone = await person("gwen", "editor");
    app.services.users.remove("gwen");
    visitors["removed account"] = { cookie: gone, may: [], account: false };
    /** Somebody with a reader link, in a browser that may be signed in. */
    const reader = async (choices: object, cookie = ""): Promise<Visitor> => {
      const made = await (
        await app.call("/api/links", visitors.owner.cookie, {
          name: "Rita",
          ...choices,
        })
      ).json();
      const r = await app.call("/api/link", "", { token: made.token });
      assert.equal(r.status, 200);
      return {
        cookie: [cookie, r.headers.getSetCookie()[0].split(";")[0]].join("; "),
        headers: { "X-Link": made.id },
        may: matrix[(choices as { role: Role }).role],
        account: false,
        guest: true,
      };
    };
    const chapters = [app.store.head()!.project.acts[0].chapters[0].id];
    visitors["viewer link"] = await reader({ role: "viewer" });
    visitors["commenter link"] = await reader({ role: "commenter" });
    visitors["link to a chapter"] = await reader({
      role: "commenter",
      chapters,
    });
    // The sign-in must not add anything to what the link allows.
    visitors["viewer link of an owner"] = await reader(
      { role: "viewer" },
      visitors.owner.cookie,
    );
    const nobody = { may: [], guest: undefined };
    const revoked = await reader({ role: "commenter" });
    const ended = await app.call(
      "/api/links/" + revoked.headers!["X-Link"],
      visitors.owner.cookie,
      undefined,
      "DELETE",
    );
    assert.equal(ended.status, 200);
    visitors["revoked link"] = { ...revoked, ...nobody };
    const expired = await reader({ role: "commenter" }, visitors.editor.cookie);
    app.store.db
      .prepare("UPDATE reader_links SET expires=? WHERE id=?")
      .run(Date.now() - 1, expired.headers!["X-Link"]);
    visitors["expired link of an editor"] = { ...expired, ...nobody };
    visitors["made-up link of an owner"] = {
      cookie: visitors.owner.cookie + "; so_link_" + "a".repeat(16) + "=x",
      headers: { "X-Link": "a".repeat(16) },
      may: [],
      account: false,
    };

    async function walk(who: string, visitor: Visitor) {
      const wrong: string[] = [];
      for (const route of listed(app)) {
        // It would end the session. sessions.test.ts covers it.
        if (route === "POST /api/logout" || route === "DELETE /api/link")
          continue;
        const entry = routes[route];
        const { needs } = typeof entry === "string" ? { needs: entry } : entry;
        if (needs === "anyone" || needs === "computer") continue;
        // No role opens these. The next test tries them with tokens.
        if (needs.startsWith("token:")) {
          const [method, path] = route.split(" ");
          const r = await app.call(
            path.replace(":project", "main").replace(/:\w+/, "x"),
            visitor.cookie,
            method === "GET" ? undefined : {},
            method,
            visitor.headers,
          );
          await r.body?.cancel();
          // 403 while the owner has not turned tokens on, 429 for guessing.
          if (![401, 403, 429].includes(r.status))
            wrong.push(route + " is open");
          continue;
        }
        // An answer without a project, for the page that asks who is there.
        const wanted = guestRoutes[route];
        const expected = visitor.guest
          ? wanted === "" ||
            (visitor.may as (string | undefined)[]).includes(wanted)
          : needs === "account" || needs === "visitor"
            ? visitor.account
            : (visitor.may as string[]).includes(needs) ||
              (route === "GET /api/workspace" && !visitor.headers);
        const got = await passes(app, route, visitor.cookie, visitor.headers);
        if (got !== expected)
          wrong.push(route + (got ? " is open" : " is closed"));
      }
      assert.deepEqual(wrong, [], who);
    }
    await Promise.all(Object.entries(visitors).map(([who, x]) => walk(who, x)));
    // The one ability the owner lends.
    access.delegate(true);
    await walk("co-owner who manages people", {
      ...visitors["co-owner"],
      may: matrix["co-owner"],
    });
    access.delegate(false);
    await walk("co-owner", visitors["co-owner"]);
  } finally {
    delete process.env.DATA_DIR;
    await app.stop();
  }
});

test("a token opens exactly what the table names for it", async () => {
  const app = await startApp();
  try {
    const { access, features, tokens } = app.services;
    features.set("tokens", true);
    await app.person("edda", "editor");
    const make = (name: string, ...wanted: Scope[]) =>
      tokens.create(name, {
        label: "Script",
        book: "main",
        scopes: wanted,
        days: 1,
      }).token;
    const all = listed(app).filter((x) => x.includes(programs));
    assert.ok(all.length > 5);
    const ask = async (route: string, token: string, cookie = "") => {
      const [method, path] = route.split(" ");
      const r = await fetch(
        app.base +
          path
            .replace(":project", "main")
            .replace(":format", "markdown")
            .replace(/:\w+/, "x"),
        {
          method,
          headers: {
            cookie,
            "X-Writer": "1",
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: method === "GET" ? undefined : "{}",
        },
      );
      await r.body?.cancel();
      return r.status;
    };
    for (const scope of scopes) {
      const token = make("edda", scope);
      for (const route of all) {
        const status = await ask(route, token);
        if (routes[route] === "token:" + scope)
          assert.ok(![401, 403].includes(status), route + " " + status);
        else assert.equal(status, 403, route + " with " + scope);
      }
      // It is no way into the routes for people.
      assert.equal(await ask("GET /api/project", token), 401);
    }
    // Taking the right to write away ends the tokens, for good.
    const token = make("edda", "read");
    const owner = await app.login();
    for (const permission of ["commenter", "editor"])
      assert.equal(
        (await app.call("/api/accounts", owner, { name: "edda", permission }))
          .status,
        200,
      );
    assert.equal(
      access.role({ name: "edda", role: "editor" }, "main"),
      "editor",
    );
    assert.equal(await ask("GET /api/v1/projects", token), 401);
    assert.equal(tokens.list("edda").length, 0);
  } finally {
    await app.stop();
  }
});

test("a role in one project says nothing about another", async () => {
  const app = await startApp();
  try {
    const other = app.store.create("Secret project");
    const cora = await app.person("cora", "viewer");
    app.services.access.assign("cora", "main", "co-owner");
    app.services.access.delegate(true);
    const as = async (path: string, method: string, body: object) =>
      (await app.call(path, cora, body, method, { "X-Project": "main" }))
        .status;
    assert.equal(
      await as("/api/projects/" + other, "PATCH", { title: "Mine" }),
      403,
    );
    assert.equal(
      await as("/api/projects/" + other, "DELETE", { title: "Secret project" }),
      403,
    );
    assert.equal(
      await as("/api/accounts", "POST", {
        name: "cora",
        permission: "editor",
        project: other,
      }),
      403,
    );
    assert.equal(app.store.head(other)!.project.title, "Secret project");
    assert.equal(
      app.services.access.role({ name: "cora", role: "viewer" }, other),
      "none",
    );
    assert.equal(
      await as("/api/projects/main", "PATCH", { title: "Renamed" }),
      200,
    );
    const list = await (await app.call("/api/projects", cora)).json();
    assert.deepEqual(
      list.map((x: any) => [x.id, x.role]),
      [["main", "co-owner"]],
    );
  } finally {
    await app.stop();
  }
});

test("co-owners manage people below them, and only when the owner agrees", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      cora = await app.person("cora", "viewer");
    await app.person("carl", "viewer");
    await app.person("edda", "editor");
    const { access, users } = app.services;
    access.assign("cora", "main", "co-owner");
    access.assign("carl", "main", "co-owner");
    const other = app.store.create("Another project");
    await users.add("stranger", "a-long-enough-password", "viewer");
    access.assign("stranger", other, "editor");
    const post = async (cookie: string, body: object) =>
      (await app.call("/api/accounts", cookie, body)).status;
    const role = (name: string) =>
      access.role({ name, role: "viewer" }, "main");

    assert.equal(await post(cora, { name: "edda", permission: "viewer" }), 403);
    access.delegate(true);
    assert.equal(await post(cora, { name: "edda", permission: "viewer" }), 200);
    assert.equal(role("edda"), "viewer");
    // Nobody is raised to co-owner or taken down from it but by the owner.
    for (const body of [
      { name: "edda", permission: "co-owner" },
      { name: "edda", permission: "owner" },
      { name: "carl", permission: "viewer" },
      { name: "carl", permission: "none" },
      { name: "cora", permission: "none" },
      { name: "owner", permission: "none" },
      { name: "stranger", permission: "viewer" },
      { name: "edda", remove: true },
      { name: "newt", password: "a-long-enough-password", role: "viewer" },
    ])
      assert.ok((await post(cora, body)) >= 400, JSON.stringify(body));
    assert.deepEqual(["carl", "cora", "edda", "stranger"].map(role), [
      "co-owner",
      "co-owner",
      "viewer",
      "none",
    ]);
    // People of other projects are not named.
    const seen = await (await app.call("/api/accounts", cora)).json();
    assert.deepEqual(
      seen.map((x: any) => x.name),
      ["carl", "cora", "edda"],
    );
    assert.deepEqual(
      seen[0].projects.map((x: any) => x.id),
      ["main"],
    );
    const all = await (await app.call("/api/accounts", owner)).json();
    assert.equal(all.length, 4);
    assert.equal(await post(owner, { name: "carl", permission: "none" }), 200);
    assert.equal(role("carl"), "none");
    assert.equal(
      (
        await app.call("/api/accounts/password", cora, {
          name: "edda",
          password: "another-long-password",
        })
      ).status,
      403,
    );
  } finally {
    await app.stop();
  }
});

test("a co-owner's log leaves out the workspace", async () => {
  const app = await startApp();
  try {
    const cora = await app.person("cora", "viewer");
    app.services.access.assign("cora", "main", "co-owner");
    const add = app.store.db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)");
    const now = Date.now();
    add.run(now, "*", "ann", "Sign in", "editor");
    add.run(now, "main", "owner", "AI endpoint", "http://10.0.0.5/v1");
    add.run(now, "main", "owner", "Backup", "Manual snapshot");
    add.run(now, "main", "owner", "Account", "ann · editor");
    add.run(now, "main", "ann", "Autosave #3", "Scene 1.1");
    const actions = async (cookie: string, query = "") =>
      (await (await app.call("/api/audit" + query, cookie)).json()).map(
        (x: any) => x.action,
      );
    assert.deepEqual(await actions(cora), ["Autosave #3", "Account"]);
    assert.deepEqual(await actions(cora, "?show=account"), ["Account"]);
    const all = await actions(await app.login());
    assert.ok(all.includes("AI endpoint") && all.includes("Sign in"));
  } finally {
    await app.stop();
  }
});

test("a page hears the same role from every route that keeps it current", async () => {
  const app = await startApp();
  try {
    const cookies: Record<string, string> = { owner: await app.login() };
    for (const role of ["viewer", "commenter", "editor", "co-owner"] as const) {
      const name = "some-" + role;
      cookies[role] = await app.person(
        name,
        can(role, "write") ? "editor" : "viewer",
      );
      app.services.access.assign(name, "main", role);
    }
    const rev = app.store.latest();
    for (const [role, cookie] of Object.entries(cookies)) {
      const ask = async (path: string) =>
        (await app.call(path, cookie)).json() as Promise<any>;
      const { user } = await ask("/api/project");
      assert.equal(user.access, role);
      // Another name would tell the page that its access changed, and it would
      // stop taking in what others write.
      assert.equal(
        (await ask("/api/project/changes?from=" + rev)).role,
        user.role,
        role,
      );
      const live = await ask("/api/live?client=a&rev=" + rev);
      assert.deepEqual([live.role, live.access], [user.role, role]);
    }
  } finally {
    await app.stop();
  }
});
