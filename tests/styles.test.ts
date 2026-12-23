import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// The style files stay in step: shared names for colours, few widths, and
// directions that mirror for right-to-left languages.
const files = readdirSync("src").filter((f) => f.endsWith(".css"));
const scripts = readdirSync("src", {
  recursive: true,
  encoding: "utf8",
}).filter((f) => /\.tsx?$/.test(f));
const read = (f: string) =>
  readFileSync("src/" + f, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) =>
    c.replace(/[^\n]/g, " "),
  );
const lines = files.flatMap((f) =>
  read(f)
    .split("\n")
    .map((text, i) => ({ at: f + ":" + (i + 1), text: text.trim() })),
);
const found = (keep: (l: { at: string; text: string }) => boolean) =>
  lines.filter(keep).map((l) => l.at + " " + l.text);

test("colours have a name", () => {
  assert.deepEqual(
    found(
      ({ at, text }) =>
        !at.startsWith("tokens.css") &&
        !text.startsWith("--") &&
        /#[0-9a-f]{3,8}\b(?![^{]*\{)|\b(rgb|hsl)a?\(/i.test(text),
    ),
    [],
  );
});

test("every name that is used exists", () => {
  const code = scripts.map((f) => readFileSync("src/" + f, "utf8")).join("\n");
  const set = new Set(
    [
      ...files
        .map(read)
        .join("\n")
        .matchAll(/(--[\w-]+)\s*:/g),
      ...code.matchAll(/["'](--[\w-]+)["']/g),
    ].map((m) => m[1]),
  );
  assert.deepEqual(
    found(({ text }) =>
      // A name with a fallback may be missing on purpose.
      [...text.matchAll(/var\((--[\w-]+)\)/g)].some((m) => !set.has(m[1]!)),
    ),
    [],
  );
});

test("widths come from the short lists", () => {
  const windows = new Set(["480", "700", "940", "1200"]);
  // 1250 is where the game tabs have room for their icons.
  const panels = new Set(["480", "740", "940", "1120", "1250"]);
  assert.deepEqual(
    found(({ text }) => {
      if (!/^@(media|container)/.test(text)) return false;
      if (/(min|max)-width/.test(text)) return true;
      const known = text.startsWith("@media") ? windows : panels;
      // Heights are free.
      return [...text.matchAll(/\bwidth [<>]=? (\d+)px|(\d+)px [<>]=? width/g)]
        .flatMap((m) => [m[1], m[2]])
        .some((px) => px && !known.has(px));
    }),
    [],
  );
});

test("directions mirror", () => {
  // Scripts place these by x and y on a canvas, or they are centred.
  const placed = [/^left: 50%;$/];
  assert.deepEqual(
    found(
      ({ text }) =>
        /^((margin|padding|border|scroll-(margin|padding))-(left|right)|left|right|border-(top|bottom)-(left|right)-radius)\b.*:|^(text-align|float|clear): (left|right);/.test(
          text,
        ) && !placed.some((p) => p.test(text)),
    ),
    [],
  );
});

test("the general files are listed once, in styles.css", () => {
  const listed = [
    ...read("styles.css").matchAll(/@import "\.\/([\w-]+\.css)"/g),
  ].map((m) => m[1]!);
  assert.equal(new Set(listed).size, listed.length);
  const imported = scripts.flatMap((f) =>
    [
      ...readFileSync("src/" + f, "utf8").matchAll(
        /^import "\.\.?\/([\w-]+\.css)";$/gm,
      ),
    ].map((m) => ({ f, css: m[1]! })),
  );
  // A second import would load a file again, after everything else.
  assert.deepEqual(
    imported.filter((i) => listed.includes(i.css)),
    [],
  );
  for (const f of files)
    assert.ok(
      f === "styles.css" ||
        listed.includes(f) ||
        imported.some((i) => i.css === f),
      f + " is loaded",
    );
});

test("no two modules have names that only differ in capitals", () => {
  // Windows and macOS would open one of them for both.
  const names = scripts.map((f) => f.replace(/\.tsx?$/, "").toLowerCase());
  assert.deepEqual(
    names.filter((name, i) => names.indexOf(name) !== i),
    [],
  );
});
