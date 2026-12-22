// Runs the release scripts of ci/ against a stand-in for the GitHub program.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { strToU8, zipSync } from "fflate";

// The Docker build runs these tests too, in an image without these programs.
const missing = ["bash", "jq", "unzip"].find(
  (name) => spawnSync(name, ["--help"]).error,
);
const skip =
  process.platform !== "linux"
    ? "The release jobs run on Linux"
    : missing && "Needs " + missing;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const tag = "v" + version;

/** An empty folder with a `gh` that answers from the given script. */
function setup(t, gh = "exit 9") {
  const dir = mkdtempSync(join(tmpdir(), "orchard-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "files"));
  writeFileSync(join(dir, "bin/gh"), "#!/usr/bin/env bash\n" + gh);
  chmodSync(join(dir, "bin/gh"), 0o755);
  return {
    dir,
    files: join(dir, "files"),
    run(script, args = [], env = {}) {
      const { UPDATE_SIGNING_KEY: _, ...inherited } = process.env;
      const r = spawnSync("bash", [resolve(script), ...args], {
        encoding: "utf8",
        env: {
          ...inherited,
          PATH: join(dir, "bin") + delimiter + process.env.PATH,
          STAND_IN: dir,
          RUNNER_TEMP: dir,
          GH_REPO: "example/orchard",
          GITHUB_SHA: "a".repeat(40),
          GITHUB_REF_NAME: tag,
          GATE_WAIT: "0",
          GATE_TRIES: "12",
          ...env,
        },
      });
      return { ok: r.status === 0, said: r.stdout + r.stderr };
    },
  };
}
test(
  "a release needs its tag on master and a successful CI run",
  { skip },
  (t) => {
    // Answers through the script's own jq expression, like the real program.
    const { dir, run } = setup(
      t,
      `for a; do query=$a; done
if [[ "$2" == *compare* ]]; then file=compare; else
  n=$(cat "$STAND_IN/calls" 2>/dev/null || echo 0); echo $((n + 1)) > "$STAND_IN/calls"
  file=runs-$n; [[ -f "$STAND_IN/$file" ]] || file=runs
fi
jq -r "$query" "$STAND_IN/$file"`,
    );
    const answer = (name, value) =>
      writeFileSync(join(dir, name), JSON.stringify(value));
    const runs = (...list) => ({
      workflow_runs: list.map(([status, conclusion, event = "push"]) => ({
        status,
        conclusion,
        event,
      })),
    });
    const gate = (env) => {
      rmSync(join(dir, "calls"), { force: true });
      return run("ci/gate.sh", [], env);
    };
    answer("compare", { merge_base_commit: { sha: "a".repeat(40) } });
    answer("runs", runs(["completed", "success"]));
    assert.ok(gate().ok);
    assert.match(gate({ GITHUB_REF_NAME: "v0.0.1" }).said, /tag must be/);
    // One failed attempt does not matter after a good one.
    answer("runs", runs(["completed", "failure"], ["completed", "success"]));
    assert.ok(gate().ok);
    answer("runs", runs(["completed", "failure"]));
    assert.match(gate().said, /did not pass/);
    // A pull request may come from somebody else's copy of the workflow.
    answer("runs", runs(["completed", "success", "pull_request"]));
    assert.match(gate().said, /never ran/);
    answer("runs", runs());
    assert.match(gate().said, /never ran/);
    answer("runs", runs(["in_progress", null]));
    assert.match(gate().said, /still running/);
    answer("runs-0", runs());
    answer("runs-1", runs(["in_progress", null]));
    answer("runs-2", runs(["completed", "success"]));
    assert.ok(gate().ok);
    answer("compare", { merge_base_commit: { sha: "b".repeat(40) } });
    assert.match(gate().said, /not on master/);
  },
);
test(
  "files are listed, and signed as soon as there is a public key",
  { skip },
  (t) => {
    const { dir, files, run } = setup(t);
    for (const path of [
      "ci/assemble.sh",
      "packaging/sign.mjs",
      "packaging/signature.cjs",
    ])
      cpSync(path, join(dir, path));
    const script = join(dir, "ci/assemble.sh");
    const assemble = (env) => run(script, ["bridge", "1.2.3", files], env);
    writeFileSync(join(files, "a.zip"), "a");
    writeFileSync(join(files, "SHA256SUMS"), sha256("a") + "  a.zip\n");
    writeFileSync(join(files, "b.deb"), "b");
    writeFileSync(join(files, "b.deb.sha256"), sha256("b") + "  b.deb\n");
    const unsigned = assemble();
    assert.ok(unsigned.ok, unsigned.said);
    assert.match(unsigned.said, /signatures are off/);
    assert.equal(
      readFileSync(join(files, "SHA256SUMS"), "utf8"),
      `${sha256("a")}  a.zip\n${sha256("b")}  b.deb\n`,
    );
    assert.match(
      assemble({ UPDATE_SIGNING_KEY: "x" }).said,
      /public key first/,
    );

    const key = join(dir, "test.key");
    const made = spawnSync(
      process.execPath,
      [join(dir, "packaging/sign.mjs"), "create", "../" + "test.key"],
      { cwd: join(dir, "ci"), encoding: "utf8" },
    );
    // The stand-in repository is the whole folder, so the key must go elsewhere.
    assert.match(made.stderr, /outside the repository/);
    const outside = mkdtempSync(join(tmpdir(), "orchard-key-"));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    const created = spawnSync(
      process.execPath,
      [join(dir, "packaging/sign.mjs"), "create", join(outside, "test.key")],
      { encoding: "utf8" },
    );
    assert.equal(created.status, 0, created.stderr);
    assert.ok(!existsSync(key));
    const missing = assemble();
    assert.ok(!missing.ok);
    assert.match(missing.said, /must be signed/);
    const signed = assemble({
      UPDATE_SIGNING_KEY: readFileSync(join(outside, "test.key"), "utf8"),
    });
    assert.ok(signed.ok, signed.said);
    assert.deepEqual(
      JSON.parse(
        readFileSync(join(files, "UPDATE-MANIFEST.json"), "utf8"),
      ).files.map((file) => file.name),
      ["SHA256SUMS", "a.zip", "b.deb", "b.deb.sha256"],
    );
    assert.ok(existsSync(join(files, "UPDATE-MANIFEST.json.sig")));
    writeFileSync(join(files, "b.deb"), "changed");
    assert.ok(!assemble().ok);
  },
);
test("a release stays a draft until GitHub has every file", { skip }, (t) => {
  const { dir, files, run } = setup(
    t,
    `echo "$*" >> "$STAND_IN/log"
case "$1 $2" in
  "release view")
    [[ -f "$STAND_IN/state" ]] || exit 1
    case "$*" in
      *isDraft*) cat "$STAND_IN/state" ;;
      *digest*) cat "$STAND_IN/received" ;;
      *) cat "$STAND_IN/names" ;;
    esac ;;
  "release create")
    while (($#)); do [[ "$1" == --notes-file ]] && cp "$2" "$STAND_IN/notes"; shift; done
    echo true > "$STAND_IN/state" ;;
  "release edit") echo false > "$STAND_IN/state" ;;
esac`,
  );
  const root = `ScriptOrchard-${version}`;
  const log =
    `# Changes\n\n## ${version}\n\n- New. See [the guide](GUIDE.md).\n\n` +
    "## 0.0.1\n\n- Old.\n";
  writeFileSync(
    join(files, root + "-source.zip"),
    zipSync({ [root + "/CHANGELOG.md"]: strToU8(log) }),
  );
  const extra = `ScriptOrchard-DesktopBridge-${version}-macos-arm64.tar.gz`;
  writeFileSync(join(files, extra), "mac");
  const list = () =>
    readdirSync(files)
      .filter((name) => name !== "SHA256SUMS")
      .sort()
      .map((name) => `${sha256(readFileSync(join(files, name)))}  ${name}\n`)
      .join("");
  writeFileSync(join(files, "SHA256SUMS"), list());
  // GitHub lists them in its own order.
  const received = [
    ...list().trim().split("\n"),
    `${sha256(readFileSync(join(files, "SHA256SUMS")))}  SHA256SUMS`,
  ].reverse();
  writeFileSync(join(dir, "received"), "0".repeat(64) + "  " + extra + "\n");
  assert.ok(!run("ci/publish.sh", [files]).ok);
  assert.equal(readFileSync(join(dir, "state"), "utf8"), "true\n");
  assert.doesNotMatch(readFileSync(join(dir, "log"), "utf8"), /release edit/);

  // A second attempt continues with the same draft.
  writeFileSync(join(dir, "received"), received.join("\n") + "\n");
  const done = run("ci/publish.sh", [files]);
  assert.ok(done.ok, done.said);
  assert.equal(readFileSync(join(dir, "state"), "utf8"), "false\n");
  const notes = readFileSync(join(dir, "notes"), "utf8");
  assert.match(
    notes,
    new RegExp(
      `- New\\. See \\[the guide\\]\\(https://github\\.com/example/orchard/blob/${tag}/GUIDE\\.md\\)`,
    ),
  );
  assert.doesNotMatch(notes, /Old/);
  assert.match(notes, /Experimental and unsigned/);

  writeFileSync(join(dir, "names"), "other\n" + extra + "\n");
  assert.match(run("ci/publish.sh", [files]).said, /Refusing to replace/);
});
