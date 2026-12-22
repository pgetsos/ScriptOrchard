// Build both portable distributions from a clean npm ci and npm run build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  readdirSync,
  existsSync,
  mkdtempSync,
  statSync,
  rmSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { zipSync } from "fflate";
import * as tar from "tar";
import { bridge } from "./contents.mjs";
import { addRuntime, released, runtimes } from "./runtime.mjs";

// Name the systems to build, for example: node packaging/build.mjs linux-x64
const chosen = process.argv.slice(2);
const targets = chosen.length ? chosen : released;
for (const name of targets)
  if (!runtimes[name])
    throw Error("Choose from " + Object.keys(runtimes).join(", "));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages;
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const output = "release/packages";
mkdirSync(output, { recursive: true });
if (!existsSync("dist/index.html") || !existsSync("release/source.zip"))
  throw Error("Run npm run build first");
if (!/^\d+\.\d+\.\d+$/.test(pkg.version))
  throw Error("Use a stable numeric version");
const files = [];
const src = "ScriptOrchard-" + pkg.version + "-source.zip";
cpSync("release/source.zip", join(output, src));
files.push(src);

// Only copy the bridge's production dependency graph, preserving npm's nesting.
const included = new Set();
function dependency(parent, name) {
  let from = parent;
  for (;;) {
    const key = (from ? from + "/" : "") + "node_modules/" + name;
    const info = lock[key];
    if (info) {
      if (included.has(key)) return;
      if (info.link || info.os || info.cpu)
        throw Error("Non-portable dependency " + key);
      if (
        JSON.parse(readFileSync(key + "/package.json", "utf8")).version !==
        info.version
      )
        throw Error("Run npm ci before packaging");
      included.add(key);
      for (const dep of Object.keys(info.dependencies || {}))
        dependency(key, dep);
      return;
    }
    if (!from) throw Error("Unresolved dependency " + name);
    from = from.split("/node_modules/").slice(0, -1).join("/node_modules/");
  }
}
const contents = bridge();
for (const dep of contents.packages) dependency("", dep);

function copyApp(root) {
  const app = join(root, "app");
  mkdirSync(app);
  for (const name of [...contents.files, "dist"])
    cpSync(name, join(app, name), { recursive: true });
  let repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    try {
      const remote = execFileSync("git", ["remote", "get-url", "origin"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      repository = remote.match(
        /^https:\/\/github\.com\/([a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+?)(?:\.git)?$/,
      )?.[1];
    } catch {}
  }
  writeFileSync(
    join(app, "packaging/release.json"),
    JSON.stringify({ repository: repository || "" }),
  );
  for (const dep of included)
    cpSync(dep, join(app, dep), {
      recursive: true,
      filter: (f) => basename(f) !== "node_modules",
    });
  cpSync("packaging/bridge.example.json", join(root, "bridge.example.json"));
  cpSync("packaging/BRIDGE.md", join(root, "README.md"));
  cpSync("LICENSE", join(root, "LICENSE"));
  cpSync("release/source.zip", join(root, "source.zip"));
  // Preserve the notices for bundled client libraries and typefaces.
  const notices = [];
  for (const [path, meta] of Object.entries(lock)) {
    if (!path || !existsSync(path)) continue;
    for (const entry of readdirSync(path).filter((f) =>
      /^(license|licence|notice|copyright|ofl)([.\-_].*)?$/i.test(f),
    )) {
      const p = join(path, entry);
      if (statSync(p).isFile())
        notices.push(
          path +
            " " +
            meta.version +
            " " +
            entry +
            "\n" +
            readFileSync(p, "utf8"),
        );
    }
  }
  writeFileSync(join(root, "THIRD-PARTY-NOTICES.txt"), notices.join("\n\n"));
}
for (const target of targets) {
  const windows = target.startsWith("windows");
  const name = "ScriptOrchard-DesktopBridge-" + pkg.version + "-" + target;
  const folder = mkdtempSync(join(tmpdir(), "writer-pack-")),
    root = join(folder, name);
  mkdirSync(root);
  try {
    await addRuntime(target, root);
    copyApp(root);
    if (windows) {
      const onWindows = process.platform === "win32";
      const compiler = onWindows
        ? join(
            process.env.SystemRoot,
            "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
          )
        : "mcs";
      execFileSync(
        compiler,
        [
          "-nologo",
          "-target:winexe",
          "-platform:x64",
          "-r:System.Drawing.dll",
          "-r:System.Windows.Forms.dll",
          "-out:" + join(root, "ScriptOrchard.exe"),
          resolve("packaging/Tray.cs"),
        ],
        { stdio: "inherit", windowsHide: true },
      );
    }
    const script = windows
      ? "ScriptOrchard-DesktopBridge.cmd"
      : "script-orchard-desktop-bridge.sh";
    cpSync("packaging/" + script, join(root, script));
    const file = name + (windows ? ".zip" : ".tar.gz");
    const dest = resolve(output, file);
    if (windows) {
      const entries = {};
      for (const path of readdirSync(root, { recursive: true })) {
        const full = join(root, path);
        if (statSync(full).isFile())
          entries[relative(folder, full).replaceAll("\\", "/")] =
            readFileSync(full);
      }
      writeFileSync(dest, zipSync(entries, { level: 6 }));
    } else {
      await tar.c(
        {
          cwd: folder,
          file: dest,
          gzip: true,
          portable: true,
          strict: true,
          onWriteEntry(entry) {
            if (
              entry.path.endsWith("/runtime/node") ||
              entry.path.endsWith("/" + script)
            )
              entry.mode = 0o755;
          },
        },
        [name],
      );
    }
    files.push(file);
    console.log("Created", file, statSync(dest).size);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
writeFileSync(
  join(output, "SHA256SUMS"),
  files.map((f) => hash(join(output, f)) + "  " + f + "\n").join(""),
);
