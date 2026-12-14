import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  mkdtempSync,
  lstatSync,
  chmodSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { unzipSync } from "fflate";
import * as tar from "tar";

const run = promisify(execFile);
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
export const day = 86400000;
export const platform = process.platform === "win32" ? "windows" : "linux";
export function newer(v, installed) {
  if (!stable.test(v) || !stable.test(installed)) return false;
  const a = v.split(".").map(Number),
    b = installed.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
export function compatibility(local, remote) {
  if (!remote || !stable.test(remote))
    return "Server version unknown. Check compatibility.";
  return local === remote
    ? ""
    : "Server " +
        remote +
        " differs from bridge " +
        local +
        ". Use matching versions.";
}
export function archiveName(v, os = platform) {
  if (!stable.test(v)) throw Error("Invalid release version.");
  return (
    "ScriptOrchard-DesktopBridge-" +
    v +
    "-" +
    os +
    "-x64" +
    (os === "windows" ? ".zip" : ".tar.gz")
  );
}
export function github(repo, privateAccess) {
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repo))
    throw Error("Release source is not configured.");
  let useCli = false;
  return async function readAsset(asset, limit) {
    const binary = asset !== undefined;
    if (binary && !Number.isSafeInteger(asset))
      throw Error("Invalid release asset.");
    const path =
      "repos/" + repo + "/releases/" + (binary ? "assets/" + asset : "latest");
    const accept = binary
      ? "application/octet-stream"
      : "application/vnd.github+json";
    const timeout = binary ? 180000 : 20000;
    if (useCli) {
      try {
        const { stdout } = await run(
          process.platform === "win32" ? "gh.exe" : "gh",
          ["api", "--hostname", "github.com", "-H", "Accept: " + accept, path],
          {
            encoding: "buffer",
            maxBuffer: limit,
            timeout,
            windowsHide: true,
            env: {
              ...process.env,
              GH_PROMPT_DISABLED: "1",
              GH_NO_UPDATE_NOTIFIER: "1",
            },
          },
        );
        return stdout;
      } catch {
        throw Error(
          "GitHub CLI check failed. Verify gh auth status and repository access.",
        );
      }
    }
    const r = await fetch("https://api.github.com/" + path, {
      headers: { Accept: accept, "User-Agent": "Script-Orchard-Bridge" },
      signal: AbortSignal.timeout(timeout),
    });
    if (privateAccess && [403, 404, 429].includes(r.status)) {
      await r.body?.cancel();
      useCli = true;
      return readAsset(asset, limit);
    }
    if (!r.ok)
      throw Error(
        r.status === 404
          ? "Release unavailable. Private repositories need GitHub CLI access."
          : "GitHub returned " + r.status + ". Try again later.",
      );
    if (new URL(r.url).protocol !== "https:") throw Error("Insecure download.");
    const parts = [];
    let total = 0;
    for await (const part of r.body) {
      total += part.length;
      if (total > limit) throw Error("Release exceeds size limit.");
      parts.push(part);
    }
    return Buffer.concat(parts);
  };
}
export async function latest(read, os = platform) {
  const r = JSON.parse((await read(undefined, 1024 * 1024)).toString());
  if (
    r.draft ||
    r.prerelease ||
    !/^v/.test(r.tag_name) ||
    !stable.test(r.tag_name.slice(1))
  )
    throw Error("No stable release found.");
  const version = r.tag_name.slice(1);
  const find = (name) => {
    const matches = r.assets.filter(
      (a) => a.name === name && a.state === "uploaded",
    );
    if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id))
      throw Error("Incomplete release. Try again later.");
    return matches[0];
  };
  return {
    version,
    archive: find(archiveName(version, os)),
    sums: find("SHA256SUMS"),
  };
}
const hash = (data) => createHash("sha256").update(data).digest("hex");
export async function verified(read, { archive, sums }) {
  const get = async (item, limit) => {
    if (item.size > limit) throw Error("Oversized asset.");
    const b = await read(item.id, limit);
    if (
      b.length !== item.size ||
      (item.digest && item.digest !== "sha256:" + hash(b))
    )
      throw Error("GitHub asset digest or size mismatch.");
    return b;
  };
  const lines = (await get(sums, 65536))
    .toString()
    .split(/\r?\n/)
    .filter((l) => l.slice(66) === archive.name);
  if (lines.length !== 1 || !/^[a-f0-9]{64}  /.test(lines[0]))
    throw Error("Missing or ambiguous checksum.");
  const data = await get(archive, 160 * 1024 * 1024);
  if (hash(data) !== lines[0].slice(0, 64))
    throw Error("Package checksum mismatch.");
  return data;
}
export function atomicJson(file, object) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(object, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(temp, file);
}
export function slot(root, key) {
  if (!key) return root;
  if (!/^slot-[a-zA-Z0-9_-]{6}$/.test(key))
    throw Error("Invalid installation slot.");
  const path = join(root, ".updates", key);
  if (lstatSync(path).isSymbolicLink())
    throw Error("Invalid installation folder.");
  return path;
}
export function versionAt(dir) {
  return JSON.parse(readFileSync(join(dir, "app/package.json"), "utf8"))
    .version;
}
export async function extract(root, version, data, os = platform) {
  const parent = join(root, ".updates");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (lstatSync(parent).isSymbolicLink()) throw Error("Invalid update folder.");
  const dir = mkdtempSync(join(parent, "slot-"));
  const prefix =
    archiveName(version, os).replace(/(\.tar\.gz|\.zip)$/, "") + "/";
  const windows = os === "windows";
  let count = 0,
    size = 0;
  function validate(name, len) {
    const relative = name.slice(prefix.length);
    if (
      !name.startsWith(prefix) ||
      !relative ||
      relative
        .split("/")
        .some(
          (part) =>
            !part ||
            /[\\:\x00-\x1f]|[. ]$/.test(part) ||
            /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),
        ) ||
      ++count > 30000 ||
      !Number.isSafeInteger(len) ||
      len < 0 ||
      (size += len) > 512 * 1024 * 1024
    )
      throw Error("Invalid archive entry.");
    return relative;
  }
  function save(name, bytes) {
    const path = join(dir, validate(name, bytes.length));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
  }
  try {
    if (windows) {
      const files = unzipSync(data, {
        filter: (e) => {
          if (e.name.endsWith("/")) return false;
          validate(e.name, e.originalSize);
          return true;
        },
      });
      count = size = 0;
      for (const [name, bytes] of Object.entries(files)) save(name, bytes);
    } else {
      const archive = join(dir, "package.tar.gz");
      writeFileSync(archive, data, { flag: "wx" });
      let invalid = false;
      await tar.t({
        file: archive,
        strict: true,
        filter: (name, e) => {
          if (e.type === "Directory") return false;
          if (e.type !== "File") {
            invalid = true;
            return false;
          }
          try {
            validate(name, e.size);
          } catch {
            invalid = true;
            return false;
          }
          return true;
        },
      });
      if (invalid) throw Error("Invalid archive entry.");
      await tar.x({
        file: archive,
        cwd: dir,
        strip: 1,
        strict: true,
        keep: true,
        filter: (name, e) => e.type === "File" && name.startsWith(prefix),
      });
      rmSync(archive);
      chmodSync(join(dir, "runtime/node"), 0o700);
      chmodSync(join(dir, "script-orchard-desktop-bridge.sh"), 0o700);
    }
    if (
      versionAt(dir) !== version ||
      ![
        "app/packaging/launcher.mjs",
        "app/packaging/desktop.mjs",
        "app/dist/index.html",
        windows ? "runtime/node.exe" : "runtime/node",
        windows ? "ScriptOrchard.exe" : "app/packaging/tray.py",
      ].every((path) => existsSync(join(dir, path)))
    )
      throw Error("Incomplete or mismatched installation.");
    writeFileSync(join(dir, ".managed-slot"), version, {
      flag: "wx",
      mode: 0o600,
    });
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

// The working version remains selected on disk until the replacement has
// actually connected, bound its socket and passed the local health check.
export async function switchWorker({ stage, stop, start, commit, restore }) {
  const dir = await stage();
  await stop();
  try {
    await start(dir);
    await commit(dir);
  } catch (error) {
    await restore();
    throw Error("Update failed. Previous version restored. " + error.message);
  }
}
