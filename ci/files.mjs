// Regenerate the two release file lists from Git: npm run files
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";

const files = execFileSync(
  "git",
  // During a merge, Git knows a file with a conflict in up to three versions.
  ["ls-files", "--deduplicate", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
)
  .split("\n")
  .filter((f) => f && !f.startsWith(".claude/") && existsSync(f))
  .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
// The exact list. Everything that is built or published comes from it.
writeFileSync("source-files.json", JSON.stringify(files, null, 2) + "\n");

// What Docker may read. It refuses more than about 450 lines, so whole folders
// are named here, and ci/listed.mjs leaves out what the list doesn't have.
const places = [...new Set(files.map((f) => f.split("/")[0]))];
const never = [
  "**/node_modules",
  "**/dist",
  "**/release",
  "**/private",
  "**/data",
  "**/import",
  "**/backups",
  "**/coverage",
  "**/.git",
  "**/.env*",
  ...[
    "sqlite*",
    "db",
    "db-*",
    "zip",
    "tar.gz",
    "pem",
    "key",
    "log",
    "local",
  ].map((end) => "**/*." + end),
  "**/bridge.json",
];
writeFileSync(
  ".dockerignore",
  [
    "# Written by npm run files.",
    "**",
    ...places.map((place) => "!" + place),
    ...never,
    ...files.filter((f) => /(^|\/)\.env/.test(f)).map((f) => "!" + f),
  ].join("\n") + "\n",
);
console.log("Listed " + files.length + " files.");
