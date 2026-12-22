import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const folder = ".github/workflows";
const workflows = readdirSync(folder)
  .filter((name) => name.endsWith(".yml"))
  .map((name) => {
    const text = readFileSync(join(folder, name), "utf8");
    return { name, text, ...parse(text) };
  });
const jobs = workflows.flatMap(({ name, jobs, ...workflow }) =>
  Object.entries(jobs).map(([id, job]) => ({
    ...job,
    all: Object.keys(jobs),
    where: name + " " + id,
    permissions: job.permissions ?? workflow.permissions,
    steps: job.steps ?? [],
  })),
);

test("every action is pinned to a commit and names its version", () => {
  for (const { name, text } of workflows)
    for (const [line, used] of text.matchAll(/^.*\buses: (.*)$/gm))
      assert.match(
        used,
        /^(\.\/|[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$)/,
        name + ": " + line.trim(),
      );
});
test("every job has a time limit, limited permissions and known needs", () => {
  for (const job of jobs) {
    if (!job.uses) assert.ok(job["timeout-minutes"], job.where);
    assert.ok(job.permissions, job.where);
    for (const need of [job.needs ?? []].flat())
      assert.ok(job.all.includes(need), job.where + " needs " + need);
    for (const step of job.steps)
      if (step.uses?.startsWith("actions/checkout@"))
        assert.equal(step.with?.["persist-credentials"], false, job.where);
  }
});
test("text from outside never becomes part of a script", () => {
  for (const { where, steps } of jobs)
    for (const { run = "" } of steps)
      assert.doesNotMatch(run, /\$\{\{/, where + " must pass it with env");
});
test("an expression uses only the outputs and jobs that it needs", () => {
  for (const { where, needs, steps, ...job } of jobs) {
    const text = JSON.stringify([steps, job.if, job.with, job.environment]);
    for (const [, id] of text.matchAll(/\bneeds\.([\w-]+)\./g))
      assert.ok([needs ?? []].flat().includes(id), where + " reads " + id);
    for (const [, id] of text.matchAll(/\bsteps\.([\w-]+)\./g))
      assert.ok(
        steps.some((step) => step.id === id),
        where + " reads step " + id,
      );
  }
});
test(
  "every Bash step can be parsed",
  { skip: process.platform === "win32" && "Uses Bash" },
  () => {
    for (const { where, steps } of jobs)
      for (const { run, shell = "bash", name } of steps)
        if (run && shell === "bash") {
          const r = spawnSync("bash", ["-n"], { input: run, encoding: "utf8" });
          assert.equal(r.status, 0, where + " " + name + ": " + r.stderr);
          assert.equal(r.stderr, "", where + " " + name);
        }
  },
);
test("images with build records can share one name on Docker Hub", () => {
  // Docker pushes such images as a list, which "docker manifest" refuses.
  for (const { name, text } of workflows)
    assert.doesNotMatch(text, /docker manifest (create|push)/, name);
});
