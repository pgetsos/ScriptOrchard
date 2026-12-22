// The Node.js that the Bridge and Desktop packages carry. After changing the
// version, copy the hashes from https://nodejs.org/dist/v<version>/SHASUMS256.txt.
import { createHash } from "node:crypto";
import {
  chmodSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { unzipSync } from "fflate";
import * as tar from "tar";

export const node = "24.24.0";
const entry = (target, sha256) => ({
  file: "node-v" + node + "-" + target,
  sha256,
});
export const runtimes = {
  "windows-x64": entry(
    "win-x64.zip",
    "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
  ),
  "linux-x64": entry(
    "linux-x64.tar.gz",
    "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
  ),
  "linux-arm64": entry(
    "linux-arm64.tar.gz",
    "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
  ),
  "macos-arm64": entry(
    "darwin-arm64.tar.gz",
    "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  ),
  "macos-x64": entry(
    "darwin-x64.tar.gz",
    "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
  ),
};
/** Tested and published with every release. The others are experimental. */
export const released = ["windows-x64", "linux-x64"];

async function matches(path, sha256) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest("hex") === sha256;
}
/** Downloads a file once. It gets its name only when its hash is right. */
export async function download(url, path, sha256) {
  mkdirSync(dirname(path), { recursive: true });
  const invalid = "Invalid checksum for " + basename(path);
  if (existsSync(path)) {
    if (!(await matches(path, sha256)))
      throw Error(invalid + ". Remove the file and try again.");
    return path;
  }
  const part = path + "." + crypto.randomUUID() + ".part";
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(900000) });
    if (!r.ok || !r.body) throw Error("Could not fetch " + url);
    await pipeline(
      Readable.fromWeb(r.body),
      createWriteStream(part, { flags: "wx" }),
    );
    if (!(await matches(part, sha256))) throw Error(invalid);
    renameSync(part, path);
  } finally {
    rmSync(part, { force: true });
  }
  return path;
}
const fetchRuntime = (target) =>
  download(
    "https://nodejs.org/dist/v" + node + "/" + runtimes[target].file,
    join("release/runtime", runtimes[target].file),
    runtimes[target].sha256,
  );
/** Puts only Node.js itself and its license into `runtime` below a folder. */
export async function addRuntime(target, root) {
  const path = await fetchRuntime(target);
  const { file } = runtimes[target];
  const dir = join(root, "runtime");
  mkdirSync(dir);
  if (target.startsWith("windows")) {
    const prefix = file.slice(0, -4) + "/";
    const data = unzipSync(readFileSync(path), {
      filter: (entry) =>
        [prefix + "node.exe", prefix + "LICENSE"].includes(entry.name),
    });
    for (const name of ["node.exe", "LICENSE"])
      writeFileSync(join(dir, name), data[prefix + name]);
    return;
  }
  const prefix = file.split(".tar.gz")[0] + "/";
  await tar.x({
    file: path,
    cwd: dir,
    strip: 1,
    strict: true,
    filter: (f) => [prefix + "bin/node", prefix + "LICENSE"].includes(f),
  });
  renameSync(join(dir, "bin/node"), join(dir, "node"));
  rmSync(join(dir, "bin"), { recursive: true });
  chmodSync(join(dir, "node"), 0o755);
  statSync(join(dir, "LICENSE"));
}
