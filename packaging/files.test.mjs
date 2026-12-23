import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { follow, references } from "./files.mjs";
import { bridge, desktopApp, desktopWorkspace, server } from "./contents.mjs";

test("every kind of import is found, types and comments are not", () => {
  const { modules, files, unknown } = references(
    "a.ts",
    `import one, { type Two } from "./one.ts";
import type { Three } from "./type.ts";
import { type Four } from "./kept.ts";
export * from "./all.ts";
export { five } from "./some.ts";
export type { Six } from "./other-type.ts";
import data from "./data.json" with { type: "json" };
// import "./comment.ts"
const text = 'import "./string.ts"';
const seven = await import("./seven.ts");
type Eight = typeof import("./eight.ts");
new URL("./picture.png", import.meta.url);
new URL("https://example.org/");`,
  );
  assert.deepEqual(modules, [
    "./one.ts",
    "./kept.ts",
    "./all.ts",
    "./some.ts",
    "./data.json",
    "./seven.ts",
  ]);
  assert.deepEqual(files, ["./picture.png"]);
  assert.equal(unknown, 0);
  assert.equal(references("a.mjs", "await import(name)").unknown, 1);
  assert.equal(
    references("a.mjs", "new URL(name, import.meta.url)").unknown,
    1,
  );
  assert.deepEqual(
    references(
      "a.cjs",
      'require("./b.cjs"); require("electron"); join(__dirname, "c.html")',
    ),
    { modules: ["./b.cjs", "electron"], files: ["c.html"], unknown: 0 },
  );
});
test("a missing module or an unnamed load stops the build", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-files-"));
  const before = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync("start.mjs", 'import "./next.mjs"; import "@scope/name/sub";');
  assert.throws(() => follow(["start.mjs"]), /start\.mjs needs next\.mjs/);
  writeFileSync("next.mjs", 'import "./start.mjs"; import "node:fs";');
  assert.deepEqual(follow(["start.mjs"]), {
    files: ["next.mjs", "start.mjs"],
    packages: ["@scope/name"],
  });
  writeFileSync("next.mjs", "await import(process.argv[2])");
  assert.throws(() => follow(["start.mjs"]), /next\.mjs loads a file whose/);
  writeFileSync("extra.txt", "");
  assert.deepEqual(follow(["start.mjs"], { "next.mjs": ["extra.txt"] }).files, [
    "extra.txt",
    "next.mjs",
    "start.mjs",
  ]);
  writeFileSync("next.mjs", 'import "../outside.mjs"');
  assert.throws(() => follow(["start.mjs"]), /not in this folder/);
});
test("each distribution holds all that its programs load", () => {
  const { dependencies, devDependencies } = JSON.parse(
    readFileSync("package.json", "utf8"),
  );
  const all = { ...dependencies, ...devDependencies };
  const portable = bridge();
  for (const name of [
    "bridge.mjs",
    "codex.mjs",
    "packaging/launcher.mjs",
    "shared/model.ts",
    "src/storyboard.gd",
  ])
    assert.ok(portable.files.includes(name), name);
  assert.ok(
    !portable.files.some((name) => /^(tests|src\/.*\.tsx?)/.test(name)),
  );
  for (const name of portable.packages) assert.ok(all[name], name);
  assert.ok(desktopApp().files.includes("packaging/standalone/unlock.js"));
  // These two install only the production dependencies.
  const packages = [...server().packages, ...desktopWorkspace().packages];
  for (const name of packages) assert.ok(dependencies[name], name);
});
test("the Docker image copies every file the server imports", () => {
  const stages = readFileSync("Dockerfile", "utf8").split(/^FROM /m);
  const copied = [
    ...stages.at(-1).matchAll(/^COPY --from=source \/app\/(\S+) \.\/\S*$/gm),
  ].map((match) => match[1]);
  for (const name of server().files)
    assert.ok(
      copied.some((path) => name === path || name.startsWith(path + "/")),
      name + " is missing from the Dockerfile",
    );
});
test("Docker is told which folders to read, in a list it accepts", () => {
  const lines = readFileSync(".dockerignore", "utf8").trim().split("\n");
  // The whole list travels in the headers of one request. At about 450 lines
  // Docker answers "Request Header Fields Too Large" and builds nothing.
  assert.ok(lines.length < 200, lines.length + " lines");
  const listed = JSON.parse(readFileSync("source-files.json", "utf8"));
  for (const name of listed)
    assert.ok(lines.includes("!" + name.split("/")[0]), name);
  for (const secret of ["**/.env*", "**/*.sqlite*", "**/private", "**/data"])
    assert.ok(lines.indexOf(secret) > lines.lastIndexOf("!tests"), secret);
});
test("the image gets the listed files and nothing beside them", (t) => {
  const target = mkdtempSync(join(tmpdir(), "orchard-listed-"));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const { status, stderr } = spawnSync(process.execPath, [
    "ci/listed.mjs",
    target,
  ]);
  assert.equal(status, 0, String(stderr));
  const found = readdirSync(target, { recursive: true, withFileTypes: true })
    .filter((x) => x.isFile())
    .map((x) => relative(target, join(x.parentPath, x.name)))
    .map((x) => x.replaceAll("\\", "/"));
  assert.deepEqual(
    found.sort(),
    JSON.parse(readFileSync("source-files.json", "utf8")).sort(),
  );
});
