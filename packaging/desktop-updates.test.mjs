import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import updates from "./standalone/updates.cjs";

const { candidate, check, tidy } = updates;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const pair = () => generateKeyPairSync("ed25519");
/** The file that Desktop looks for on the computer that runs the tests. */
const { arch, platform } = process;
const ending =
  platform === "win32"
    ? "-windows-x64-Setup.exe"
    : platform === "darwin"
      ? "-macos-" + arch + ".zip"
      : arch === "x64"
        ? "-linux-x64.AppImage"
        : "-linux-" + arch + ".tar.gz";
const packageName = (version) => "ScriptOrchard-Desktop-" + version + ending;

/** Published releases, newest last, answered through a stand-in for fetch. */
function github(t, releases) {
  const bodies = [];
  const list = releases.map(({ version, prerelease = false, files }) => ({
    tag_name: "desktop-v" + version,
    draft: false,
    prerelease,
    assets: Object.entries(files).map(([name, data]) => ({
      name,
      id: bodies.push(Buffer.from(data)) - 1,
      size: Buffer.byteLength(data),
      digest: "sha256:" + sha(data),
    })),
  }));
  t.mock.method(globalThis, "fetch", async (url) => {
    const id = /\/assets\/(\d+)$/.exec(url)?.[1];
    return id ? new Response(bodies[id]) : Response.json(list);
  });
  return list;
}
function release(version, key, { product = "desktop", as = version } = {}) {
  const name = packageName(version),
    data = "installer " + version;
  const files = { [name]: data };
  if (key) {
    const manifest = JSON.stringify({
      format: 1,
      product,
      version: as,
      files: [{ name, size: data.length, sha256: sha(data) }],
    });
    files["UPDATE-MANIFEST.json"] = manifest;
    files["UPDATE-MANIFEST.json.sig"] = sign(
      null,
      Buffer.from(manifest),
      key,
    ).toString("base64");
  }
  return { version, files };
}

test("a stable Desktop is never offered a preview, a preview gets both", (t) => {
  const list = github(t, [
    release("1.0.0"),
    { ...release("1.1.0-rc.1"), prerelease: true },
  ]);
  assert.equal(candidate(list, "1.0.0", platform), undefined);
  assert.equal(candidate(list, "0.9.0", platform).version, "1.0.0");
  assert.equal(candidate(list, "1.0.0-rc.2", platform).version, "1.1.0-rc.1");
  assert.equal(
    candidate(list.slice(0, 1), "1.0.0-rc.2", platform).version,
    "1.0.0",
  );
  // A final number that is still marked as a prerelease on GitHub.
  list[0].prerelease = true;
  assert.equal(candidate(list, "0.9.0", platform), undefined);
});
test("without a key Desktop updates as before", async (t) => {
  github(t, [release("1.0.0"), release("1.1.0")]);
  const found = await check("1.0.0", undefined, null);
  assert.equal(found.available.version, "1.1.0");
  assert.equal(found.installed.version, "1.0.0");
  assert.equal(found.problem, undefined);
});
test("with a key Desktop offers only what that key signed", async (t) => {
  const { privateKey, publicKey } = pair();
  const next = pair();
  const keys = [publicKey, next.publicKey];
  const offered = async (...releases) => {
    t.mock.restoreAll();
    github(t, [release("1.0.0"), ...releases]);
    return check("1.0.0", undefined, keys);
  };
  for (const key of [privateKey, next.privateKey])
    assert.equal(
      (await offered(release("1.1.0", key))).available.version,
      "1.1.0",
    );
  for (const [bad, reason] of [
    [release("1.1.0"), /not signed/],
    [release("1.1.0", pair().privateKey), /not signed by Script Orchard/],
    [release("1.1.0", privateKey, { product: "bridge" }), /another release/],
    [release("1.1.0", privateKey, { as: "1.0.0" }), /another release/],
  ]) {
    const found = await offered(bad);
    assert.equal(found.available, undefined);
    assert.match(found.problem, reason);
  }
  const swapped = release("1.1.0", privateKey);
  swapped.files[packageName("1.1.0")] = "something else";
  const found = await offered(swapped);
  assert.equal(found.available, undefined);
  assert.match(found.problem, /does not match/);
});
test("going back is possible, but only to a signed release", async (t) => {
  const { privateKey, publicKey } = pair();
  github(t, [
    release("0.9.0"),
    release("1.0.0", privateKey),
    release("1.1.0", privateKey),
  ]);
  const from = async (previous) =>
    (await check("1.1.0", previous, [publicKey])).rollback?.version;
  assert.equal(await from("1.0.0"), "1.0.0");
  assert.equal(await from("0.9.0"), undefined);
  assert.equal(await from("1.1.0"), undefined);
});
test("left-overs of updates go, projects and the last AppImage stay", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-tidy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = join(dir, "data"),
    apps = join(dir, "apps");
  for (const path of ["installer-a1B2c3", "installer-notes", "local"])
    mkdirSync(join(data, path), { recursive: true });
  mkdirSync(apps);
  const image = join(apps, "Orchard.AppImage");
  const id = () => crypto.randomUUID();
  const older = "Orchard.AppImage." + id() + ".previous",
    newest = "Orchard.AppImage." + id() + ".previous";
  const kept = [
    "Orchard.AppImage",
    // A copy made by saving a linked project, and an unfinished one.
    "Book.scriptorchard." + id() + ".previous",
    ".orchard-" + id() + ".partial",
    "Other.AppImage." + id() + ".previous",
  ];
  for (const name of [
    ...kept,
    older,
    ".orchard-" + id() + ".AppImage",
    ".orchard-update-" + id() + ".partial",
  ])
    writeFileSync(join(apps, name), "");
  await wait(20);
  writeFileSync(join(apps, newest), "");
  // The program's own date can be old. The time of replacement decides.
  utimesSync(join(apps, newest), 1, 1);
  tidy(data, image);
  assert.deepEqual(readdirSync(apps).sort(), [...kept, newest].sort());
  assert.deepEqual(readdirSync(data).sort(), ["installer-notes", "local"]);
  tidy(join(dir, "missing"), undefined);
});
