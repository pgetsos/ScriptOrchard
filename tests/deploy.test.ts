import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { blank } from "../shared/model.ts";
import { migrate, upgrades, version } from "../server/migrate.ts";

// Stands in for Docker: containers are entries in a JSON file, and one-off
// containers run the real database script against the workspace.
const docker = `
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const { STATE, DATABASE, HEALTH } = process.env;
const state = JSON.parse(readFileSync(STATE, "utf8"));
const [command, ...args] = process.argv.slice(2);
const last = args.at(-1);
state.log.push([command, ...args].join(" ").slice(0, 60));
let code = 0;
if (command === "container") code = last in state.containers ? 0 : 1;
else if (command === "ps")
  console.log(Object.keys(state.containers).filter((name) => name.includes("-previous-")).join("\\n"));
else if (command === "inspect") {
  if (!(last in state.containers)) code = 1;
  else if (args[1].includes("Health")) console.log(state.containers[last].health);
  else if (args[1].includes("script-orchard.previous")) console.log(state.containers[last].previous || "");
  else if (args[1].includes("Labels")) console.log("staging");
} else if (command === "rename") {
  state.containers[args[1]] = state.containers[args[0]];
  delete state.containers[args[0]];
} else if (command === "stop" || command === "start")
  state.containers[last].running = command === "start";
else if (command === "rm") delete state.containers[last];
else if (command === "run" && args[0] === "-d")
  state.containers[args[args.indexOf("--name") + 1]] = { running: true, health: HEALTH, release: "new", args };
else if (command === "run" && args.includes("server/database.ts"))
  code = spawnSync(process.execPath, [DATABASE, ...args.slice(args.indexOf("server/database.ts") + 1)], { stdio: "inherit" }).status;
writeFileSync(STATE, JSON.stringify(state));
process.exit(code);
`;

/**
 * Runs the deployment script. `abort` ends it with a signal once the database
 * is upgraded, as Jenkins does. `cutOff` starts from what an earlier one left
 * when the host went down halfway through its upgrade.
 */
function deploy(
  health: string,
  {
    abort = false,
    cutOff = false,
    afterUpgrade = false,
    candidate = false,
    changed = false,
  } = {},
) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "so-deploy-"));
  const bin = join(dir.path, "bin"),
    data = join(dir.path, "data"),
    state = join(dir.path, "state.json"),
    file = join(data, "writer.sqlite");
  mkdirSync(bin);
  mkdirSync(data);
  writeFileSync(join(dir.path, "docker.mjs"), docker);
  writeFileSync(
    join(bin, "docker"),
    `#!/bin/sh
"$NODE" -- "$STUB" "$@"
code=$?
case "$ABORT$*" in yes*"database.ts upgrade") kill -TERM $PPID ;; esac
exit $code
`,
    {
      mode: 0o755,
    },
  );
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(
    state,
    JSON.stringify({
      log: [],
      containers: {
        ...(candidate
          ? {
              "script-orchard-staging": {
                running: true,
                health,
                release: "candidate",
                previous: "script-orchard-staging-previous-1",
              },
            }
          : {}),
        ["script-orchard-staging" +
        (cutOff || afterUpgrade ? "-previous-1" : "")]: {
          running: !cutOff && !afterUpgrade,
          health,
          release: "old",
        },
      },
    }),
  );
  {
    // The previous release: schema version 1 with uncompressed revisions.
    using db = new DatabaseSync(file);
    db.exec(`
CREATE TABLE audit(stamp INTEGER,book TEXT,actor TEXT,action TEXT,detail TEXT);
CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id));
CREATE TABLE revisions(id INTEGER PRIMARY KEY, created TEXT NOT NULL, label TEXT NOT NULL, body TEXT NOT NULL, book TEXT NOT NULL DEFAULT 'main');
PRAGMA user_version=1`);
    db.prepare(
      "INSERT INTO revisions(created,label,body) VALUES('now','Autosave',?)",
    ).run(JSON.stringify(blank()));
    if (cutOff) {
      const stopped = upgrades.map((step) =>
        typeof step === "object"
          ? {
              batch() {
                throw Error("cut off");
              },
            }
          : step,
      );
      assert.throws(() => migrate(db, file, stopped), /cut off/);
      assert.ok(version(db) > 1);
      if (changed) {
        const suffix = db.prepare("SELECT suffix FROM pending_upgrade").get()!
          .suffix;
        using copy = new DatabaseSync(file + suffix);
        copy.exec("UPDATE revisions SET label='changed'");
      }
    }
  }
  if (afterUpgrade) {
    const upgrade = spawnSync(
      process.execPath,
      ["server/database.ts", "upgrade"],
      {
        env: { ...process.env, DATA_DIR: data },
        encoding: "utf8",
      },
    );
    assert.equal(upgrade.status, 0, upgrade.stderr);
    // The candidate may have opened the database before the host went down.
    using db = new DatabaseSync(file);
    migrate(db, file);
    assert.equal(version(db), upgrades.length);
  }
  const run = spawnSync("sh", [resolve("ci/deploy.sh")], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: bin + delimiter + process.env.PATH,
      NODE: process.execPath,
      STUB: join(dir.path, "docker.mjs"),
      STATE: state,
      HEALTH: health,
      ABORT: abort ? "yes" : "",
      DATABASE: resolve("server/database.ts"),
      DATA_DIR: data,
      SCRIPT_ORCHARD_ROOT: dir.path,
      SCRIPT_ORCHARD_LAN_IP: "off",
      IMAGE_TAG: "script-orchard:test",
    },
  });
  const after = JSON.parse(readFileSync(state, "utf8"));
  using db = new DatabaseSync(file, { readOnly: true });
  const result = {
    code: run.status,
    output: run.stdout + run.stderr,
    containers: after.containers,
    version: version(db),
    pending: !!db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='pending_upgrade'")
      .get(),
    body: db.prepare("SELECT typeof(body) t FROM revisions").get()!.t,
  };
  return { ...result, [Symbol.dispose]: () => dir.remove() };
}

// Only a Linux Docker host runs deploy.sh. Git Bash can run it on Windows too,
// but starts every command so slowly that these tests once took 27 minutes.
const skip =
  process.platform === "win32"
    ? "deploy.sh runs on Linux"
    : spawnSync("sh", ["-c", "exit 0"]).status !== 0 && "needs sh";

test(
  "a healthy deployment upgrades the database and removes the old release",
  { skip },
  () => {
    using run = deploy("healthy");
    assert.equal(run.code, 0, run.output);
    assert.ok(run.version > 1);
    assert.equal(run.pending, false);
    assert.equal(run.body, "blob");
    assert.deepEqual(
      Object.entries<any>(run.containers).map(([name, c]) => [name, c.release]),
      [["script-orchard-staging", "new"]],
    );
    // The container's own loopback has no Ollama.
    const { args } = run.containers["script-orchard-staging"];
    assert.ok(args.includes("host.docker.internal:host-gateway"));
    assert.ok(args.includes("OLLAMA_URL=http://host.docker.internal:11434"));
  },
);

for (const [name, health, options] of [
  ["a failed deployment", "unhealthy", {}],
  ["an aborted deployment", "healthy", { abort: true }],
  ["a failure after one that was cut off", "unhealthy", { cutOff: true }],
  [
    "a failure after a host restart following migration",
    "unhealthy",
    { afterUpgrade: true },
  ],
  [
    "a failure after a restart during health checks",
    "unhealthy",
    { afterUpgrade: true, candidate: true },
  ],
] as const)
  test(`${name} restores the old release with its database`, { skip }, () => {
    using run = deploy(health, options);
    assert.equal(run.code, 1, run.output);
    assert.match(run.output, /Restored /);
    assert.equal(run.version, 1);
    assert.equal(run.body, "text");
    assert.deepEqual(run.containers, {
      "script-orchard-staging": { running: true, health, release: "old" },
    });
  });

test(
  "a rejected backup leaves the live database intact and the previous release stopped",
  { skip },
  () => {
    using run = deploy("unhealthy", { cutOff: true, changed: true });
    assert.equal(run.code, 1, run.output);
    assert.match(run.output, /missing or changed/);
    assert.ok(run.version > 1);
    assert.equal(run.pending, true);
    assert.equal(Object.keys(run.containers).length, 1);
    assert.equal(Object.values<any>(run.containers)[0].running, false);
  },
);

test("a deployment continues after one that was cut off", { skip }, () => {
  using run = deploy("healthy", { cutOff: true });
  assert.equal(run.code, 0, run.output);
  assert.equal(run.version, upgrades.length);
  assert.equal(run.body, "blob");
  assert.deepEqual(Object.keys(run.containers), ["script-orchard-staging"]);
});
