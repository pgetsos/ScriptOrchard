// The language of the interface belongs to an account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.ts";
import { openStore } from "../server/storage.ts";

test("each account keeps its own language, until the account is gone", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-language-"));
  const store = openStore(join(dir.path, "t.sqlite"));
  const password = crypto.randomUUID();
  const { app, stop } = createApp({
    store,
    dir: dir.path,
    backupDir: join(dir.path, "backups"),
    password,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
  const as = (cookie = "") => {
    return async (path: string, method = "GET", data?: unknown) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          "X-Writer": "1",
          "Content-Type": "application/json",
          cookie,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const text = await r.text();
      return {
        status: r.status,
        body: /^[[{]/.test(text) ? JSON.parse(text) : text,
        cookie: r.headers.get("set-cookie")?.split(";")[0],
      };
    };
  };
  const enter = async (name: string, secret: string) =>
    as((await as()("login", "POST", { name, password: secret })).cookie);
  const language = async (who: ReturnType<typeof as>) =>
    (await who("workspace")).body.language;
  try {
    const owner = await enter("", password);
    const secret = crypto.randomUUID();
    const add = () =>
      owner("accounts", "POST", {
        name: "maria",
        role: "viewer",
        password: secret,
      });
    assert.equal((await add()).status, 200);
    const maria = await enter("maria", secret);
    assert.equal(await language(maria), null);

    // Somebody who only reads chooses a language too.
    const set = await maria("language", "PUT", { language: "el" });
    assert.deepEqual([set.status, set.body], [200, { language: "el" }]);
    assert.equal(await language(maria), "el");
    assert.equal(await language(owner), null);

    for (const wrong of [
      "",
      "../el",
      "EL",
      "el".repeat(40),
      7,
      ["el"],
      undefined,
    ])
      assert.equal(
        (await maria("language", "PUT", { language: wrong })).status,
        400,
        String(wrong),
      );
    assert.equal(await language(maria), "el");
    assert.equal(
      (await as()("language", "PUT", { language: "el" })).status,
      401,
    );

    await maria("language", "PUT", { language: null });
    assert.equal(await language(maria), null);

    // A new account with the same name starts without it.
    await maria("language", "PUT", { language: "pt-BR" });
    assert.equal(
      (await owner("accounts", "POST", { name: "maria", remove: true })).status,
      200,
    );
    assert.equal((await add()).status, 200);
    assert.equal(await language(await enter("maria", secret)), null);
  } finally {
    server.close();
    server.closeAllConnections();
    await stop();
    store.close();
  }
});
