import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { start } = createRequire(import.meta.url)(
  "../packaging/standalone/session.cjs",
);

test("standalone requires its window token, persists edits and reuses the local profile", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-local-"));
  let failure;
  const boot = () =>
    start({
      root: process.cwd(),
      node: process.execPath,
      home,
      onFailure: (err: Error) => {
        failure = err;
      },
    });
  let app = await boot();
  t.after(async () => {
    await app.stop();
    rmSync(home, { recursive: true, force: true });
  });
  const first = app;
  const session = "nw_session=" + app.cookie;
  const api = async (path: string, body?: unknown) =>
    fetch(app.origin + "/api/" + path, {
      method: body ? "PUT" : "GET",
      headers: {
        ...app.headers,
        cookie: session,
        "X-Writer": "1",
        origin: app.origin,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  assert.equal(
    (
      await fetch(app.origin + "/api/workspace", {
        headers: { cookie: session },
      })
    ).status,
    403,
  );
  assert.equal(
    await (
      await fetch(app.origin + "/api/workspace", { headers: app.headers })
    ).json(),
    null,
  );
  const workspace = await (await api("workspace")).json();
  assert.equal(workspace.user.role, "owner");
  workspace.project.title = "A Lantern in the Rain";
  const saved = await api("project", {
    rev: workspace.rev,
    project: workspace.project,
  });
  assert.equal(saved.status, 200, await saved.text());
  const pass = readFileSync(app.credentials, "utf8");
  assert.equal(await app.stop(), true);
  app = await boot();
  assert.equal(app.origin, first.origin);
  assert.notDeepEqual(app.headers, first.headers);
  assert.equal(app.cookie, undefined);
  assert.equal(readFileSync(app.credentials, "utf8"), pass);
  assert.equal(
    (await (await api("workspace")).json()).project.title,
    "A Lantern in the Rain",
  );
  assert.equal(await app.stop(), true);
  unlinkSync(app.credentials);
  await assert.rejects(boot(), /Restore owner-password/);
  assert.equal(failure, undefined);
});
