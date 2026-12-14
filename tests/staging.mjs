// Read-only smoke test. Use a disposable workspace and local port forwarding.
import assert from "node:assert/strict";
const root = "http://127.0.0.1:" + Number(process.env.WRITER_PORT || 3000);
const password = process.env.WRITER_PASSWORD;
if (!password) throw Error("Set WRITER_PASSWORD before running the smoke test");
const headers = { "Content-Type": "application/json", "X-Writer": "1" };
const request = (path, body) =>
  fetch(root + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers,
    redirect: "error",
    body: body ? JSON.stringify(body) : undefined,
  });
assert.equal((await request("backup")).status, 401);
const login = await request("login", {
  password,
  code: process.env.WRITER_CODE,
});
assert.equal(login.status, 200);
headers.cookie = login.headers.get("set-cookie").split(";")[0];
try {
  const { project, rev } = await (await request("project")).json();
  assert.ok(Number.isInteger(rev) && project.acts.length);
  const copy = await (await request("backup")).json();
  assert.ok(
    JSON.stringify(copy) === JSON.stringify(project),
    "Backup differs from the current revision",
  );
  console.log("Login, project and backup verified.");
} finally {
  await request("logout", {});
}
