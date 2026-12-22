import { randomUUID } from "node:crypto";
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
  readdirSync,
  lstatSync,
  chmodSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import * as tar from "tar";
import signature from "./signature.cjs";

const {
  manifestName,
  signatureName,
  manifestLimit,
  signedFiles,
  sha256: hash,
} = signature;

const run = promisify(execFile);
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
export const day = 86400000;
/** This computer, in the words of the release files. */
export const platform =
  ({ win32: "windows", darwin: "macos" }[process.platform] || "linux") +
  "-" +
  process.arch;
export function newer(v, installed) {
  if (!stable.test(v) || !stable.test(installed)) return false;
  const a = v.split(".").map(Number),
    b = installed.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
export function compatibility(local, remote) {
  // A server on another computer tells only its owner. The AI settings in the
  // editor compare the versions after sign-in.
  return local === remote || !stable.test(remote)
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
    (os.includes("-") ? os : os + "-x64") +
    (os.startsWith("windows") ? ".zip" : ".tar.gz")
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
/** The keys of this installation. Null means its updates are not signed. */
export const trusted = (
  folder = fileURLToPath(new URL("./", import.meta.url)),
) => signature.updateKeys(join(folder, "update-key.pub"));

export async function latest(read, os = platform, keys = null) {
  const r = JSON.parse((await read(undefined, 1024 * 1024)).toString());
  if (
    r.draft ||
    r.prerelease ||
    !/^v/.test(r.tag_name) ||
    !stable.test(r.tag_name.slice(1))
  )
    throw Error("No stable release found.");
  const version = r.tag_name.slice(1);
  const named = (name) =>
    r.assets.filter((a) => a.name === name && a.state === "uploaded");
  const find = (name) => {
    const matches = named(name);
    if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id))
      throw Error("Incomplete release. Try again later.");
    return matches[0];
  };
  const release = {
    version,
    archive: find(archiveName(version, os)),
    sums: find("SHA256SUMS"),
  };
  if (!keys) return release;
  // Check who made the release before offering it.
  if (![manifestName, signatureName].every((name) => named(name).length))
    throw Error("Version " + version + " is not signed. It was not offered.");
  const signed = signedFiles({
    keys,
    product: "bridge",
    version,
    manifest: await fetchAsset(read, find(manifestName), manifestLimit),
    signature: await fetchAsset(read, find(signatureName), 1024),
  }).get(release.archive.name);
  if (!signed || signed.size !== release.archive.size)
    throw Error("The signed file list does not match this release.");
  return { ...release, signed: signed.sha256 };
}
async function fetchAsset(read, item, limit) {
  if (item.size > limit) throw Error("Oversized asset.");
  const b = await read(item.id, limit);
  if (
    b.length !== item.size ||
    (item.digest && item.digest !== "sha256:" + hash(b))
  )
    throw Error("GitHub asset digest or size mismatch.");
  return b;
}
export async function verified(read, { archive, sums, signed }) {
  const lines = (await fetchAsset(read, sums, 65536))
    .toString()
    .split(/\r?\n/)
    .filter((l) => l.slice(66) === archive.name);
  if (lines.length !== 1 || !/^[a-f0-9]{64}  /.test(lines[0]))
    throw Error("Missing or ambiguous checksum.");
  const data = await fetchAsset(read, archive, 160 * 1024 * 1024);
  const actual = hash(data);
  if (actual !== lines[0].slice(0, 64) || (signed && actual !== signed))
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
/** Reads a small JSON object, or an empty one if it is missing or damaged. */
export function savedJson(file) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}
/**
 * Which installation to run: the one chosen by an in-app update, unless the
 * package under `root` is as new, or that update can no longer be read.
 */
export function selected(root) {
  const { active, previous } = savedJson(join(root, ".updates/current.json"));
  try {
    const dir = slot(root, active);
    if (
      active &&
      newer(versionAt(dir), versionAt(root)) &&
      existsSync(join(dir, "app/packaging/desktop.mjs"))
    )
      return { active, previous };
  } catch {}
  return { active: "" };
}
/**
 * Removes what interrupted or replaced updates left behind. Only call this
 * while holding the lock, or it could remove an update in progress.
 */
export function tidy(root, keep) {
  const updates = join(root, ".updates");
  for (const name of readdirSync(updates)) {
    try {
      if (/^slot-[a-zA-Z0-9_-]{6}$/.test(name) && !keep.includes(name))
        rmSync(slot(root, name), {
          recursive: true,
          force: true,
          maxRetries: 2,
        });
      else if (/^(current|options)\.json\.[a-f0-9-]{36}$/.test(name))
        rmSync(join(updates, name));
    } catch {}
  }
}
export async function extract(root, version, data, os = platform) {
  const parent = join(root, ".updates");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (lstatSync(parent).isSymbolicLink()) throw Error("Invalid update folder.");
  const dir = mkdtempSync(join(parent, "slot-"));
  const prefix =
    archiveName(version, os).replace(/(\.tar\.gz|\.zip)$/, "") + "/";
  const windows = os.startsWith("windows");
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
