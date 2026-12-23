import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { testFolder } from "./serve.ts";

// Everything but /data and /backups is read-only in the container.
test("SQLite keeps its temporary files in the data folder of the image", (t) => {
  const image = readFileSync("Dockerfile", "utf8")
    .split(/^FROM /m)
    .at(-1)!;
  const set = Object.fromEntries(
    [...image.matchAll(/^ENV (.+)$/gm)].flatMap(([, line]) =>
      line.split(" ").map((pair) => pair.split("=")),
    ),
  );
  assert.equal(set.SQLITE_TMPDIR, set.DATA_DIR);
  if (process.platform !== "linux") return;

  const { dir, remove } = testFolder();
  t.after(remove);
  // A sort that is too large for the cache, and the files open meanwhile.
  const script = `
    import { readdirSync, readlinkSync } from "node:fs";
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.env.DATA_DIR + "/writer.sqlite");
    db.exec("CREATE TABLE t(k TEXT,b BLOB); BEGIN");
    const add = db.prepare("INSERT INTO t VALUES(hex(randomblob(16)),randomblob(1500))");
    for (let i = 0; i < 10000; i++) add.run();
    db.exec("COMMIT");
    for (const _ of db.prepare("SELECT k,b FROM t ORDER BY k||k").iterate()) {
      const open = readdirSync("/proc/self/fd").flatMap((fd) => {
        try { return [readlinkSync("/proc/self/fd/" + fd)]; } catch { return []; }
      });
      console.log(JSON.stringify([open, readdirSync(process.env.DATA_DIR)]));
      break;
    }`;
  const { stdout, stderr } = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH, DATA_DIR: dir, SQLITE_TMPDIR: dir },
    },
  );
  assert.ok(stdout, stderr);
  const [open, listed] = JSON.parse(stdout) as [string[], string[]];
  const temporary = open.filter((name) => name.endsWith(" (deleted)"));
  assert.ok(temporary.length, open.join(" "));
  for (const name of temporary) assert.ok(name.startsWith(dir + "/"), name);
  // Nothing is left behind, whatever happens to the server.
  assert.deepEqual(listed, ["writer.sqlite"]);
});
