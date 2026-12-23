import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");

/** Set by the image, the desktop app or a command, never by an owner. */
const others = new Set([
  "BACKUP_PASSPHRASE",
  "DATA_DIR",
  "HOST",
  "ORCHARD_WINDOW_TOKEN",
  "PORT",
  "SEED_PATH",
  "WRITER_REVISION",
]);
const code = readdirSync(new URL("../server", import.meta.url), {
  recursive: true,
  encoding: "utf8",
})
  .filter((name) => /\.(ts|mjs)$/.test(name))
  .map((name) => read("server/" + name))
  .join("\n");
const settings = new Set(
  [...code.matchAll(/\benv\.([A-Z][A-Z_]+)/g)].map((m) => m[1]),
);

test("both Compose files pass every setting to the server", () => {
  assert.ok(settings.size > 20);
  for (const file of ["compose.yaml", "compose.desktop.yaml"]) {
    const text = read(file);
    assert.deepEqual(
      [...settings].filter(
        (name) => !others.has(name) && !text.includes(`\n      ${name}: `),
      ),
      [],
      file,
    );
  }
});
