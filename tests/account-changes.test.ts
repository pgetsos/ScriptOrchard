import test from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./inProcess.ts";

test("an account is added or removed completely or not at all", async () => {
  const app = await startApp();
  try {
    const { db } = app.store,
      { services } = app;
    const owner = await app.login(),
      ann = await app.person("ann", "editor");
    db.exec(
      "INSERT INTO ai_usage VALUES('ann','2026-01-01',3); INSERT INTO settings VALUES('dictionary:ann','[]')",
    );
    services.features.set("tokens", true);
    services.tokens.create("ann", {
      label: "script",
      book: "main",
      scopes: ["read"],
      days: 30,
    });
    const tables = [
      "writers",
      "project_access",
      "sessions",
      "session_details",
      "tokens",
      "ai_usage",
      "settings",
      "audit",
    ];
    const everything = () =>
      Object.fromEntries(
        tables.map((name) => [name, db.prepare("SELECT * FROM " + name).all()]),
      );
    const change = (body: object) => app.call("/api/accounts", owner, body);
    const added = {
        name: "ben",
        password: "a throwaway password",
        role: "editor",
      },
      removed = { name: "ann", remove: true };
    // The last step fails, as when the disk is full at that moment.
    db.exec(
      "CREATE TRIGGER full BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'database or disk is full'); END",
    );
    const before = everything();
    for (const body of [added, removed]) {
      const r = await change(body);
      assert.equal(r.status, 500);
      await r.body?.cancel();
      assert.deepEqual(everything(), before);
    }
    assert.equal((await app.call("/api/project", ann)).status, 200);

    db.exec("DROP TRIGGER full");
    // The same again works, because nothing was left behind.
    for (const body of [added, removed])
      assert.equal((await change(body)).status, 200);
    assert.equal((await app.call("/api/project", ann)).status, 401);
    const { audit: _, ...left } = everything();
    assert.ok(!JSON.stringify(left).includes('"ann"'));
    assert.ok(!JSON.stringify(left).includes(":ann"));
    assert.ok(await app.login("ben", added.password));
    assert.equal(
      services.access.role({ name: "ben", role: "editor" }, "main"),
      "editor",
    );

    for (const [body, words] of [
      [added, /unique username/],
      [{ ...added, name: "cy", password: "short" }, /16 characters/],
      [{ ...added, name: "cy", role: "owner" }, /unique username/],
      [{ ...added, name: "C y" }, /unique username/],
    ] as const) {
      const r = await change(body);
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, words);
    }
  } finally {
    await app.stop();
  }
});
