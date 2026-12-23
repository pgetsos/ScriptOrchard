// Turns the unpacked Electron in release/desktop into Script Orchard Desktop.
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
import { desktopWorkspace } from "../contents.mjs";
import { addRuntime } from "../runtime.mjs";
import { platform } from "../updates.mjs";
import { bundleApp, harden } from "./bundle.mjs";
import policy from "./policy.json" with { type: "json" };
import pkg from "../../package.json" with { type: "json" };

const dir = resolve("release/desktop");
const windows = process.platform === "win32",
  mac = process.platform === "darwin";
const [before, after] = windows
  ? ["electron.exe", "ScriptOrchard.exe"]
  : mac
    ? ["Electron.app", "Script Orchard.app"]
    : ["electron", "script-orchard"];
const program = join(dir, after);
renameSync(join(dir, before), program);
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
      program,
      "-Icon",
      resolve("packaging/standalone/icon.ico"),
      "-Version",
      policy.desktopVersion,
    ],
    { stdio: "inherit", windowsHide: true },
  );
const resources = mac
    ? join(program, "Contents/Resources")
    : join(dir, "resources"),
  root = join(resources, "workspace");
mkdirSync(root);
await addRuntime(platform, resources);
bundleApp(resources);
await harden(program);
// Only consume the allowlisted build archive. Never copy a developer's working tree.
const files = unzipSync(readFileSync("release/source.zip"));
const listed = JSON.parse(readFileSync("source-files.json", "utf8"));
const needed = desktopWorkspace().files;
const unlisted = needed.filter((name) => !listed.includes(name));
if (unlisted.length)
  throw Error("Run npm run files. Not listed: " + unlisted.join(", "));
for (const name of listed) {
  if (
    !needed.includes(name) &&
    !/^(server\/|shared\/|packaging\/|package-lock\.json$|LICENSE$|.*\.md$)/.test(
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
for (const folder of ["release/fonts", "release/thesaurus"])
  cpSync(folder, join(root, folder), { recursive: true });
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
if (mac) {
  const plist = join(program, "Contents/Info.plist");
  const [number] = policy.desktopVersion.split("-");
  for (const [key, value] of Object.entries({
    CFBundleName: "Script Orchard",
    CFBundleDisplayName: "Script Orchard",
    CFBundleIdentifier: "io.github.pgetsos.ScriptOrchard",
    CFBundleShortVersionString: number,
    CFBundleVersion: number,
  }))
    execFileSync("plutil", ["-replace", key, "-string", value, plist]);
  execFileSync("sips", [
    "-s",
    "format",
    "icns",
    "server/icon-512.png",
    "--out",
    join(resources, "electron.icns"),
  ]);
  // Not a developer's signature. Apple's chips refuse to run code without any.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", program]);
}
