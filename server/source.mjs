import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { zipSync } from "fflate";

// An explicit manifest keeps the archive independent of Git, local credentials,
// private writing, user paths, installed dependencies and deployment volumes.
const entries = JSON.parse(readFileSync("source-files.json", "utf8"));
const includes = readFileSync(".dockerignore", "utf8")
  .split(/\r?\n/)
  .filter((s) => s.startsWith("!"))
  .map((s) => s.slice(1));
if (JSON.stringify(includes) !== JSON.stringify(entries))
  throw Error(
    "Match the source manifest and Docker file list before building.",
  );
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const input = {};
for (const name of entries) {
  if (
    !/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) ||
    /(^|\/)(?:\.\.|\.git|\.env[^/]*|node_modules|dist|import|backups|private|data|release)(\/|$)|\.(?:sqlite.*|key|pem|log|zip|db)$/i.test(
      name,
    ) ||
    realpathSync(name) !== resolve(name)
  )
    throw Error("Unexpected source file: " + name);
  input["ScriptOrchard-" + version + "/" + name] = readFileSync(name);
}
mkdirSync("release", { recursive: true });
writeFileSync("release/source.zip", zipSync(input));
copyFileSync("LICENSE", "dist/license.txt");
console.log("Prepared source for " + Object.keys(input).length + " files.");
copyFileSync("LICENSE", "dist/godot-license.txt");
