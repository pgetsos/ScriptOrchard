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
  chmodSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, zipSync } from "fflate";
import * as tar from "tar";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";

const node = "24.24.0";
const digests = {
  "win-x64.zip":
    "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
  "linux-x64.tar.gz":
    "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
};
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages;
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const output = "release/packages";
mkdirSync(output, { recursive: true });
mkdirSync("release/runtime", { recursive: true });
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
for (const dep of ["express", "zod", "fflate", "tar"]) dependency("", dep);

async function runtime(target, root) {
  const file = "node-v" + node + "-" + target;
  const path = join("release/runtime", file);
  if (!existsSync(path)) {
    const r = await fetch("https://nodejs.org/dist/v" + node + "/" + file, {
      signal: AbortSignal.timeout(240000),
    });
    if (!r.ok || !r.body) throw Error("Could not fetch " + file);
    await pipeline(
      Readable.fromWeb(r.body),
      createWriteStream(path, { flags: "wx" }),
    );
  }
  if (hash(path) !== digests[target])
    throw Error("Invalid runtime checksum for " + file);
  const dir = join(root, "runtime");
  mkdirSync(dir);
  if (target.startsWith("win")) {
    const prefix = file.slice(0, -4) + "/";
    const data = unzipSync(readFileSync(path), {
      filter: (entry) =>
        [prefix + "node.exe", prefix + "LICENSE"].includes(entry.name),
    });
    for (const name of ["node.exe", "LICENSE"])
      writeFileSync(join(dir, name), data[prefix + name]);
  } else {
    const prefix = file.split(".tar.gz")[0] + "/";
    await tar.x({
      file: path,
      cwd: dir,
      strip: 1,
      strict: true,
      filter: (f) => [prefix + "bin/node", prefix + "LICENSE"].includes(f),
    });
    cpSync(join(dir, "bin/node"), join(dir, "node"));
    rmSync(join(dir, "bin/node"));
    chmodSync(join(dir, "node"), 0o755);
    statSync(join(dir, "LICENSE"));
  }
}
function copyApp(root) {
  const app = join(root, "app");
  mkdirSync(app);
  for (const name of [
    "bridge.mjs",
    "providers.mjs",
    "codex.mjs",
    "sync-game.mjs",
    "desktop.mjs",
    "packaging/launcher.mjs",
    "packaging/origin.mjs",
    "packaging/pairing.mjs",
    "packaging/desktop.mjs",
    "packaging/updates.mjs",
    "packaging/entry.mjs",
    "packaging/tray.py",
    "package.json",
    "server/jobs.ts",
    "server/log.ts",
    "server/ai.ts",
    "shared/categories.ts",
    "shared/model.ts",
    "shared/production.ts",
    "shared/csv.ts",
    "shared/storyboard.ts",
    "shared/screenplay.ts",
    "shared/script.ts",
    "shared/exchange.ts",
    "shared/game.ts",
    "shared/schema.ts",
    "server/memory.ts",
    "shared/voice.ts",
    "shared/text.ts",
    "shared/entities.ts",
    "shared/mentions.ts",
    "shared/doc.ts",
    "shared/toMarkdown.ts",
    "src/storyboard.gd",
    "src/script_orchard.gd",
    "LICENSE",
    "dist",
  ]) {
    cpSync(name, join(app, name), { recursive: true });
  }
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
for (const target of Object.keys(digests)) {
  const windows = target.startsWith("win");
  const name =
    "ScriptOrchard-DesktopBridge-" +
    pkg.version +
    "-" +
    (windows ? "windows-x64" : "linux-x64");
  const folder = mkdtempSync(join(tmpdir(), "writer-pack-")),
    root = join(folder, name);
  mkdirSync(root);
  try {
    await runtime(target, root);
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
