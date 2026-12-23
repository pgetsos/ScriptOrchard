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

export const node = "26.15.1";
const entry = (target, sha256) => ({
  file: "node-v" + node + "-" + target,
  sha256,
});
export const runtimes = {
  "windows-x64": entry(
    "win-x64.zip",
    "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e",
  ),
  "linux-x64": entry(
    "linux-x64.tar.gz",
    "1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd",
  ),
  "linux-arm64": entry(
    "linux-arm64.tar.gz",
    "445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5",
  ),
  "macos-arm64": entry(
    "darwin-arm64.tar.gz",
    "61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515",
  ),
  "macos-x64": entry(
    "darwin-x64.tar.gz",
    "e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32",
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
