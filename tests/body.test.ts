import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./inProcess.ts";

test("a request without a JSON object is refused, never an error", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const layers = app.app.router.stack as any[];
    // Every route that takes a body, so that a new one is covered as well.
    const routes = layers.flatMap(({ route }) =>
      route
        ? [route.path]
            .flat()
            .flatMap((path: string) =>
              ["post", "put", "patch", "delete"]
                .filter((method) => route.methods[method] || route.methods._all)
                .map((method) => ({ path, method: method.toUpperCase() })),
            )
        : [],
    );
    assert.ok(routes.length > 25, "found " + routes.length);
    // These have a body that is not JSON, or none.
    const other =
      /^\/api\/(?:compute\/|media$|preview$|sessions(?:\/|$)|login$|(?:links|invitations)\/)/;
    const optional = /^\/api\/(?:jobs|ai-endpoint\/test)$/;
    for (const { path, method } of routes) {
      const url = path
        .replace(":scene", "s")
        .replace(":id", "main")
        .replace(/[:{]\w+\}?/, "x");
      for (const [type, body] of [
        ["", undefined],
        ["text/plain", "x"],
        ["application/json", "[]"],
        ["application/json", "{"],
      ] as const) {
        // This one would sign the owner out.
        if (path === "/api/logout") continue;
        const r = await fetch(app.base + url, {
          method,
          headers: {
            cookie: owner,
            "X-Writer": "1",
            ...(type ? { "Content-Type": type } : {}),
          },
          body,
        });
        await r.text();
        const what = `${method} ${url} with ${type} ${body}: ${r.status}`;
        assert.ok(r.status < 500, what);
        // Limits for sign-in and backups can come first.
        if (
          path.startsWith("/api/") &&
          !other.test(path) &&
          !optional.test(path) &&
          r.status !== 429
        )
          assert.equal(r.status, 400, what);
      }
    }
  } finally {
    await app.stop();
  }
});

test("a shared draft refuses changes it cannot read", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const { rev, project } = app.store.head()!;
    const { id } = project.acts[0].chapters[0].scenes[0];
    const send = async (body: object) =>
      (await app.call("/api/room/" + id, owner, body)).status;
    assert.equal(await send({ init: true, base: rev }), 400);
    assert.equal(await send({ init: true, base: rev, update: 5 }), 400);
    assert.equal(await send({ init: true, base: rev, update: "////" }), 400);
    assert.equal(
      app.store.db.prepare("SELECT count(*) AS n FROM rooms").get()!.n,
      0,
    );
  } finally {
    await app.stop();
  }
});
