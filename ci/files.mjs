// Regenerate the two release file lists from Git: npm run files
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const files = execFileSync(
  "git",
  // During a merge, Git knows a file with a conflict in up to three versions.
  ["ls-files", "--deduplicate", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
)
  .split("\n")
  .filter((f) => f && !f.startsWith(".claude/") && existsSync(f))
  .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
writeFileSync("source-files.json", JSON.stringify(files, null, 2) + "\n");
const head = readFileSync(".dockerignore", "utf8")
  .split(/\r?\n/)
  .filter((line) => line && !line.startsWith("!"));
writeFileSync(
  ".dockerignore",
  [...head, ...files.map((f) => "!" + f)].join("\n") + "\n",
);
console.log("Listed " + files.length + " files.");
