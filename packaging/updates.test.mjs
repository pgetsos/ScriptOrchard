import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync } from "fflate";
import { readFileSync, existsSync } from "node:fs";
import { pairSubscriptions } from "./pairing.mjs";

test("SSH pairing verifies one matching Docker port and saves only subscriptions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-pair-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = "a".repeat(64);
  const file = join(dir, "subscriptions.key");
  const row = "abc123abc123 127.0.0.1:3017->3000/tcp, 10.1.1.1:3017->3000/tcp";
  const options = {
    dir,
    host: "trusted",
    port: "3017",
    run: async (cmd) => (cmd.startsWith("docker ps") ? row : key),
    verify: async (candidate) => candidate === key,
  };
  await assert.rejects(pairSubscriptions({ ...options, host: "-bad" }));
  await assert.rejects(
    pairSubscriptions({ ...options, run: async () => row + "\n" + row }),
  );
  await assert.rejects(pairSubscriptions({ ...options, port: "301" }));
  await assert.rejects(
    pairSubscriptions({ ...options, verify: async () => false }),
  );
  assert.equal(existsSync(file), false);
  await pairSubscriptions(options);
  assert.equal(readFileSync(file, "utf8"), key);
  assert.equal(existsSync(join(dir, "compute.key")), false);
  await assert.rejects(pairSubscriptions(options));
});
import {
  newer,
  compatibility,
  latest,
  verified,
  archiveName,
  switchWorker,
  extract,
  slot,
  day,
} from "./updates.mjs";

test("stable release order, compatibility and update schedule", () => {
  assert.ok(newer("0.10.0", "0.9.9"));
  for (const v of ["0.9.8", "0.9.9", "0.10.0-rc.2", "12", "1.1.1/../../"])
    assert.ok(!newer(v, "0.9.9"));
  assert.equal(day, 24 * 60 * 60 * 1000);
  assert.equal(compatibility("0.7.1", "0.7.1"), "");
  assert.match(compatibility("0.7.1", ""), /unknown/);
  assert.match(compatibility("0.7.1", "0.7.2"), /differs/);
});
test("archives are named after the system and processor", () => {
  const name = "ScriptOrchard-DesktopBridge-1.0.0-";
  assert.equal(archiveName("1.0.0", "windows"), name + "windows-x64.zip");
  assert.equal(archiveName("1.0.0", "windows-x64"), name + "windows-x64.zip");
  assert.equal(
    archiveName("1.0.0", "macos-arm64"),
    name + "macos-arm64.tar.gz",
  );
  assert.ok(archiveName("1.0.0").includes("-" + process.arch + "."));
});
test("reject incomplete, tampered, prerelease and wrong-platform assets", async () => {
  const data = Buffer.from("fake release");
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  const name = archiveName("0.8.0", "windows");
  const sums = Buffer.from(sha(data) + "  " + name + "\n");
  const asset = (id, name, b) => ({
    id,
    name,
    state: "uploaded",
    size: b.length,
    digest: "sha256:" + sha(b),
  });
  const assets = [asset(1, name, data), asset(2, "SHA256SUMS", sums)];
  const manifest = { tag_name: "v0.8.0", assets };
  const read = async (n) =>
    n === 1 ? data : n === 2 ? sums : Buffer.from(JSON.stringify(manifest));
  const release = await latest(read, "windows");
  assert.deepEqual(await verified(read, release), data);
  await assert.rejects(latest(read, "linux"), /Incomplete/);
  data[0]++;
  await assert.rejects(verified(read, release), /digest/);
  release.archive.digest = null;
  await assert.rejects(verified(read, release), /checksum/);
  manifest.prerelease = true;
  await assert.rejects(latest(read, "windows"), /stable/);
  manifest.prerelease = false;
  assets.push(assets[0]);
  await assert.rejects(latest(read, "windows"), /Incomplete/);
});
test("invalid slot and escaping or incomplete zip fail before execution", async () => {
  const root = mkdtempSync(join(tmpdir(), "update-"));
  try {
    assert.throws(() => slot(root, "../bad"), /slot/);
    const base = archiveName("0.8.0", "windows").slice(0, -4) + "/";
    for (const path of [
      "../out",
      "foo\\bar",
      "C:/other",
      "a/b:bad",
      "NUL",
      "app/one",
    ]) {
      await assert.rejects(
        extract(
          root,
          "0.8.0",
          zipSync({ [base + path]: Buffer.of(1) }),
          "windows",
        ),
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("a failed start or marker write restores the previous worker, a busy bridge stays live", async () => {
  for (const failure of ["stage", "stop", "start", "commit", ""]) {
    const calls = [];
    const actions = Object.fromEntries(
      ["stage", "stop", "start", "commit", "restore"].map((step) => [
        step,
        async () => {
          calls.push(step);
          if (step === failure) throw Error(step);
          return "dir";
        },
      ]),
    );
    if (failure) await assert.rejects(switchWorker(actions));
    else await switchWorker(actions);
    assert.deepEqual(
      calls,
      {
        stage: ["stage"],
        stop: ["stage", "stop"],
        start: ["stage", "stop", "start", "restore"],
        commit: ["stage", "stop", "start", "commit", "restore"],
        "": ["stage", "stop", "start", "commit"],
      }[failure],
    );
  }
});

import { workspaceOrigin } from "./origin.mjs";
test("remote HTTP requires explicit consent and never allows credentials or paths", () => {
  const url = "http://192.0.2.1:3017";
  for (const value of [false, undefined, "true", 1]) {
    assert.throws(() => workspaceOrigin(url, value), /limited to loopback/);
  }
  assert.equal(workspaceOrigin(url, true).origin, url);
  for (const safe of [
    "http://localhost:3017",
    "http://[::1]",
    "https://example.org",
  ]) {
    assert.equal(workspaceOrigin(safe).origin, safe);
  }
  for (const bad of [
    url + "/path",
    url + "?query",
    "http://a:b@example.org",
    "ftp://example.org",
  ]) {
    assert.throws(() => workspaceOrigin(bad, true));
  }
});
