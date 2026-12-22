import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import signature from "./signature.cjs";
import {
  archiveName,
  latest,
  savedJson,
  selected,
  tidy,
  trusted,
  verified,
} from "./updates.mjs";

const sha = (data) => createHash("sha256").update(data).digest("hex");
// Throw-away keys in a folder that is removed after the test.
function workshop(t) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-sign-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keys = join(dir, "update-key.pub");
  const tool = (args, key) => {
    const run = spawnSync(process.execPath, ["packaging/sign.mjs", ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        ORCHARD_UPDATE_KEYS: keys,
        UPDATE_SIGNING_KEY: "",
        UPDATE_SIGNING_KEY_FILE: key || "",
      },
    });
    return { code: run.status, text: run.stdout + run.stderr };
  };
  const create = (name) => {
    const file = join(dir, name);
    const made = tool(["create", file]);
    assert.equal(made.code, 0, made.text);
    return file;
  };
  const release = (version, product = "bridge") => {
    const folder = mkdtempSync(join(dir, "release-"));
    const name = archiveName(version, "linux");
    writeFileSync(join(folder, name), "archive " + version);
    writeFileSync(
      join(folder, "SHA256SUMS"),
      sha("archive " + version) + "  " + name + "\n",
    );
    return {
      folder,
      name,
      version,
      sign: (key) => tool(["files", product, version, folder], key),
      check: () => tool(["check", product, version, folder]),
    };
  };
  return { dir, keys, tool, create, release };
}
/** Offers a folder of files the way the GitHub API does. */
function offer(folder, version) {
  const names = readdirSync(folder);
  const read = async (id) =>
    id === undefined
      ? Buffer.from(
          JSON.stringify({
            tag_name: "v" + version,
            assets: names.map((name, id) => {
              const data = readFileSync(join(folder, name));
              return {
                id,
                name,
                state: "uploaded",
                size: data.length,
                digest: "sha256:" + sha(data),
              };
            }),
          }),
        )
      : readFileSync(join(folder, names[id]));
  return read;
}

test("the signing tool makes, uses and checks a key outside the repository", (t) => {
  const { dir, keys, tool, create, release } = workshop(t);
  assert.match(tool(["create", "packaging/new.key"]).text, /outside/);
  assert.equal(existsSync("packaging/new.key"), false);
  const first = create("first.key");
  if (process.platform !== "win32")
    assert.equal(statSync(first).mode & 0o777, 0o600);
  assert.equal(tool(["create", first]).code, 1);
  assert.equal(signature.updateKeys(keys).length, 1);

  const made = release("1.2.3");
  assert.match(made.sign().text, /Set UPDATE_SIGNING_KEY/);
  assert.equal(made.sign(first).code, 0);
  assert.equal(made.check().code, 0);
  writeFileSync(join(made.folder, "extra.txt"), "added later");
  assert.match(made.check().text, /Not the signed file: extra\.txt/);
  assert.equal(made.sign(first).code, 0);
  writeFileSync(join(made.folder, made.name), "archive 6.6.6");
  assert.match(made.check().text, /Not the signed file/);
  rmSync(join(made.folder, made.name));
  assert.match(made.check().text, /missing/);

  // A second key can be listed while the first one is retired.
  const second = create("second.key");
  assert.equal(signature.updateKeys(keys).length, 2);
  for (const key of [first, second])
    assert.equal(release("1.2.4").sign(key).code, 0);
  assert.match(tool(["create", join(dir, "third.key")]).text, /Two keys/);
  assert.equal(existsSync(join(dir, "third.key")), false);
  writeFileSync(
    keys,
    readFileSync(keys, "utf8").split(/(?<=END PUBLIC KEY-----\n)/)[1],
  );
  assert.match(release("1.2.5").sign(first).text, /does not match/);
});
test("a key file that cannot be read refuses updates, a missing one does not", (t) => {
  const { dir, keys } = workshop(t);
  assert.equal(signature.updateKeys(keys), null);
  assert.equal(trusted(dir), null);
  for (const text of [
    "",
    "not a key",
    "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n",
  ]) {
    writeFileSync(keys, text);
    assert.throws(() => trusted(dir), /damaged/);
  }
});
test("with a key, the Bridge takes only releases signed for that product and version", async (t) => {
  const { dir, create, release } = workshop(t);
  const key = create("private.key");
  const keys = trusted(dir);
  const good = release("1.2.3");
  const refused = (folder, version, reason) =>
    assert.rejects(latest(offer(folder, version), "linux", keys), reason);

  // Unsigned releases still work for builds without a key.
  assert.equal(
    (await latest(offer(good.folder, "1.2.3"), "linux")).version,
    "1.2.3",
  );
  await refused(good.folder, "1.2.3", /not signed/);
  assert.equal(good.sign(key).code, 0);
  const read = offer(good.folder, "1.2.3");
  const found = await latest(read, "linux", keys);
  assert.equal((await verified(read, found)).toString(), "archive 1.2.3");

  // The whole folder is replaced, with matching sums, but without the key.
  writeFileSync(join(good.folder, good.name), "archive 9.9.9");
  writeFileSync(
    join(good.folder, "SHA256SUMS"),
    sha("archive 9.9.9") + "  " + good.name + "\n",
  );
  const forged = offer(good.folder, "1.2.3");
  await assert.rejects(
    latest(forged, "linux", keys).then((r) => verified(forged, r)),
    /checksum mismatch/,
  );
  // An old signed release published again under a newer number.
  const old = release("1.0.0");
  assert.equal(old.sign(key).code, 0);
  writeFileSync(join(old.folder, archiveName("2.0.0", "linux")), "archive");
  await refused(old.folder, "2.0.0", /another release/);
  // A Desktop signature, and one by somebody else.
  const desktop = release("1.2.3", "desktop");
  assert.equal(desktop.sign(key).code, 0);
  await refused(desktop.folder, "1.2.3", /another release/);
  const other = workshop(t);
  const foreign = other.release("1.2.3");
  assert.equal(foreign.sign(other.create("other.key")).code, 0);
  await refused(foreign.folder, "1.2.3", /not signed by Script Orchard/);
  writeFileSync(join(foreign.folder, "UPDATE-MANIFEST.json.sig"), "junk");
  await refused(foreign.folder, "1.2.3", /not signed by Script Orchard/);
});

function installation(t, version) {
  const root = mkdtempSync(join(tmpdir(), "orchard-choice-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const place = (dir, version) => {
    mkdirSync(join(dir, "app/packaging"), { recursive: true });
    writeFileSync(join(dir, "app/package.json"), JSON.stringify({ version }));
    writeFileSync(join(dir, "app/packaging/desktop.mjs"), "");
  };
  place(root, version);
  mkdirSync(join(root, ".updates"));
  return {
    root,
    slot: (name, version) => place(join(root, ".updates", name), version),
    marker: (text) => writeFileSync(join(root, ".updates/current.json"), text),
  };
}
test("the newest of the package and the in-app update runs", (t) => {
  const { root, slot, marker } = installation(t, "0.12.0");
  assert.deepEqual(selected(root), { active: "" });
  slot("slot-abc123", "0.13.0");
  const chosen = { active: "slot-abc123", previous: "slot-old123" };
  marker(JSON.stringify(chosen));
  assert.deepEqual(selected(root), chosen);
  // The system package was upgraded past the in-app update.
  for (const version of ["0.13.0", "0.14.0"]) {
    writeFileSync(join(root, "app/package.json"), JSON.stringify({ version }));
    assert.deepEqual(selected(root), { active: "" });
  }
});
test("a damaged update or marker starts the installed version", (t) => {
  const { root, slot, marker } = installation(t, "0.12.0");
  for (const text of [
    "",
    "{",
    "null",
    "[]",
    '"slot-abc123"',
    '{"active":7}',
    '{"active":"../../elsewhere"}',
    '{"active":"slot-gone12"}',
  ]) {
    marker(text);
    assert.deepEqual(selected(root), { active: "" }, text);
  }
  slot("slot-abc123", "0.13.0");
  marker('{"active":"slot-abc123"}');
  writeFileSync(join(root, ".updates/slot-abc123/app/package.json"), "{");
  assert.deepEqual(selected(root), { active: "" });
  writeFileSync(join(root, "options.json"), "{");
  assert.deepEqual(savedJson(join(root, "options.json")), {});
});
test("only left-overs of updates are removed", (t) => {
  const { root, slot } = installation(t, "0.12.0");
  for (const name of ["slot-active", "slot-before", "slot-failed"])
    slot(name, "0.13.0");
  const updates = join(root, ".updates");
  const id = crypto.randomUUID();
  for (const name of [
    "options.json",
    "current.json",
    "options.json." + id,
    "current.json." + id,
    "running.sqlite",
    "slot-notes.txt",
  ])
    writeFileSync(join(updates, name), "{}");
  tidy(root, ["slot-active", "slot-before"]);
  assert.deepEqual(readdirSync(updates).sort(), [
    "current.json",
    "options.json",
    "running.sqlite",
    "slot-active",
    "slot-before",
    "slot-notes.txt",
  ]);
});
