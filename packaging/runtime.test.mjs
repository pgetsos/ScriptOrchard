import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download, released, runtimes } from "./runtime.mjs";

test("a download is kept only when its hash is right", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-download-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    if (req.url === "/missing") return res.writeHead(404).end();
    res.end("runtime");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const path = join(dir, "runtime/node.zip");
  const sha256 = createHash("sha256").update("runtime").digest("hex");
  const wrong = "0".repeat(64);
  await assert.rejects(download(url, path, wrong), /Invalid checksum/);
  await assert.rejects(download(url + "missing", path, sha256), /fetch/);
  assert.deepEqual(readdirSync(join(dir, "runtime")), []);
  await download(url, path, sha256);
  assert.equal(readFileSync(path, "utf8"), "runtime");
  // It is used again, but checked again as well.
  await download(url, path, sha256);
  await assert.rejects(download(url, path, wrong), /Invalid checksum/);
  assert.equal(requests, 3);
});
test("every release system has a pinned runtime", () => {
  for (const name of released) assert.ok(runtimes[name], name);
  for (const { sha256 } of Object.values(runtimes))
    assert.match(sha256, /^[a-f0-9]{64}$/);
});
