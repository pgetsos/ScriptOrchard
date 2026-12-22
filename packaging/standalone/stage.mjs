import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { unzipSync } from "fflate";
import policy from "./policy.json" with { type: "json" };
import pkg from "../../package.json" with { type: "json" };

const dir = resolve("release/desktop");
const windows = process.platform === "win32";
renameSync(
  join(dir, windows ? "electron.exe" : "electron"),
  join(dir, windows ? "ScriptOrchard.exe" : "script-orchard"),
);
if (windows)
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      resolve("packaging/standalone/brand.ps1"),
      "-Program",
      join(dir, "ScriptOrchard.exe"),
      "-Icon",
      resolve("packaging/standalone/icon.ico"),
      "-Version",
      policy.desktopVersion,
    ],
    { stdio: "inherit", windowsHide: true },
  );
const resources = join(dir, "resources"),
  app = join(resources, "app"),
  root = join(resources, "workspace");
mkdirSync(app);
mkdirSync(root);
cpSync("runtime", join(resources, "runtime"), { recursive: true });
for (const name of [
  "main.cjs",
  "session.cjs",
  "profile.cjs",
  "native.cjs",
  "policy.json",
  "updates.cjs",
  "workspace.cjs",
  "library.cjs",
  "preload.cjs",
  "hosted.cjs",
  "unlock.html",
  "unlock.js",
  "secret.cjs",
])
  cpSync("packaging/standalone/" + name, join(app, name));
writeFileSync(
  join(app, "package.json"),
  JSON.stringify({
    name: "script-orchard-desktop",
    productName: "Script Orchard Desktop",
    version: policy.desktopVersion,
    main: "main.cjs",
  }),
);
// Only consume the allowlisted build archive. Never copy a developer's working tree.
const files = unzipSync(readFileSync("release/source.zip"));
for (const name of JSON.parse(readFileSync("source-files.json", "utf8"))) {
  if (
    !/^(server\/|shared\/|src\/.*\.gd$|packaging\/|(?:bridge|desktop|sync-game|providers|codex)\.mjs$|package(?:-lock)?\.json$|LICENSE$|.*\.md$)/.test(
      name,
    )
  )
    continue;
  const path = join(root, name);
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, files["ScriptOrchard-" + pkg.version + "/" + name]);
}
cpSync("dist", join(root, "dist"), { recursive: true });
cpSync("release/source.zip", join(root, "release/source.zip"));
execFileSync(
  process.execPath,
  [
    process.env.npm_execpath,
    "ci",
    "--ignore-scripts",
    "--omit=dev",
    "--no-audit",
    "--no-fund",
  ],
  { cwd: root, stdio: "inherit" },
);
