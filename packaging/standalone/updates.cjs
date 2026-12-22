const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { writeFile, unlink, link } = require("node:fs/promises");
const { join, dirname, basename, resolve } = require("node:path");
const {
  manifestName,
  signatureName,
  manifestLimit,
  updateKeys,
  signedFiles,
} = require("../signature.cjs");
const repo = "https://api.github.com/repos/pgetsos/ScriptOrchard/releases";
const limit = 700 * 1024 * 1024;
function version(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-(preview|rc)\.(\d+))?$/.exec(value);
  return match
    ? [
        +match[1],
        +match[2],
        +match[3],
        match[4] === "preview" ? 0 : match[4] === "rc" ? 1 : 2,
        Number(match[5] || 0),
      ]
    : null;
}
function newer(a, b) {
  const left = version(a),
    right = version(b);
  if (!left || !right) return false;
  const n = left.findIndex((v, i) => v !== right[i]);
  return n >= 0 && left[n] > right[n];
}
// Builds without this file still work. Their updates are not signed.
const trusted = () => updateKeys(resolve(__dirname, "../update-key.pub"));
/** The files of one release that this platform can install, if any. */
function packages(release, platform, arch = process.arch) {
  if (!release || release.draft || !/^desktop-v\d/.test(release.tag_name))
    return;
  const tag = release.tag_name.slice("desktop-v".length);
  const base = "ScriptOrchard-Desktop-" + tag;
  const names =
    platform === "win32"
      ? [base + "-windows-x64-Setup.exe"]
      : platform === "darwin"
        ? [base + "-macos-" + arch + ".zip"]
        : arch !== "x64"
          ? [base + "-linux-" + arch + ".tar.gz"]
          : [
              base + "-linux-x64.AppImage",
              "script-orchard-desktop_" + tag.replace("-", ".") + "_amd64.deb",
              base + "-linux-x64.rpm",
            ];
  const usable = (a) =>
    Number.isSafeInteger(a.id) &&
    a.size > 0 &&
    a.size <= limit &&
    /^sha256:[a-f0-9]{64}$/.test(a.digest);
  const assets = release.assets.filter(
    (a) => names.includes(a.name) && usable(a),
  );
  const only = (name) => {
    const found = release.assets.filter((a) => a.name === name && usable(a));
    return found.length === 1 ? found[0] : undefined;
  };
  if (assets.length)
    return {
      version: tag,
      assets,
      manifest: only(manifestName),
      signature: only(signatureName),
    };
}
const stable = (tag) => version(tag)?.[3] === 2;
/** The newest release after `current`. Previews go only to preview users. */
function candidate(releases, current, platform) {
  let choice;
  for (const release of releases) {
    const found = packages(release, platform);
    if (!found || !newer(found.version, choice?.version || current)) continue;
    if (stable(current) && (release.prerelease || !stable(found.version)))
      continue;
    choice = found;
  }
  return choice;
}
async function read(asset, most) {
  if (asset.size > most) throw Error("Unexpected download size.");
  const response = await fetch(repo + "/assets/" + asset.id, {
    headers: { Accept: "application/octet-stream" },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Could not check GitHub for updates.");
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== asset.size) throw Error("Unexpected download size.");
  return data;
}
/** Fails unless a trusted key signed every offered file of this release. */
async function signed(release, keys) {
  if (!release || !keys) return release;
  const { version, manifest, signature, assets } = release;
  if (!manifest || !signature)
    throw Error("Version " + version + " is not signed. It was not offered.");
  const files = signedFiles({
    keys,
    product: "desktop",
    version,
    manifest: await read(manifest, manifestLimit),
    signature: await read(signature, 1024),
  });
  for (const asset of assets) {
    const file = files.get(asset.name);
    if (file?.size !== asset.size || "sha256:" + file.sha256 !== asset.digest)
      throw Error("The signed file list does not match this release.");
  }
  return release;
}
async function check(current, previous, keys = trusted()) {
  const response = await fetch(repo + "?per_page=30", {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Could not check GitHub for updates.");
  const list = await response.json();
  const match = (tag) =>
    packages(
      list.find((r) => r.tag_name === "desktop-v" + tag),
      process.platform,
    );
  const result = { installed: match(current) };
  try {
    result.available = await signed(
      candidate(list, current, process.platform),
      keys,
    );
  } catch (error) {
    result.problem = error.message;
  }
  // Going back is the person's own choice, but only to a release we made.
  if (previous && newer(current, previous))
    result.rollback = await signed(match(previous), keys).catch(
      () => undefined,
    );
  return result;
}
async function download(asset, path) {
  const response = await fetch(repo + "/assets/" + asset.id, {
    headers: { Accept: "application/octet-stream" },
    signal: AbortSignal.timeout(600000),
  });
  if (!response.ok || !response.body) throw Error("Download failed.");
  const tmp = join(
    dirname(path),
    ".orchard-update-" + crypto.randomUUID() + ".partial",
  );
  const hash = createHash("sha256");
  async function* verified() {
    let size = 0;
    for await (const part of response.body) {
      size += part.length;
      if (size > asset.size) throw Error("Unexpected download size.");
      hash.update(part);
      yield part;
    }
    if (size !== asset.size || "sha256:" + hash.digest("hex") !== asset.digest)
      throw Error("Update verification failed.");
  }
  try {
    await writeFile(tmp, verified(), {
      flag: "wx",
      mode: asset.name.endsWith(".AppImage") ? 0o700 : 0o600,
    });
    await link(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
async function validateAsset(asset, path) {
  const stat = await fs.promises.lstat(path);
  if (!stat.isFile() || stat.size !== asset.size)
    throw Error("Update file changed.");
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
  if ("sha256:" + hash.digest("hex") !== asset.digest)
    throw Error("Update verification failed.");
}
async function replaceAppImage(current, staged, asset, installed) {
  const fs = require("node:fs/promises");
  if (!current.endsWith(".AppImage") || dirname(current) !== dirname(staged))
    throw Error("Not running an installed AppImage.");
  await validateAsset(installed, current);
  await validateAsset(asset, staged);
  const old = current + "." + crypto.randomUUID() + ".previous";
  await fs.link(current, old);
  await fs.rename(staged, current);
  return old;
}
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * Removes what earlier updates left behind: installers that ran, downloads
 * that never finished, and all but the newest replaced AppImage. Call it at
 * start, before this copy downloads anything.
 */
function tidy(userData, image) {
  const names = (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  };
  const remove = (path) => {
    try {
      fs.rmSync(path, { recursive: true, force: true });
    } catch {
      // Windows keeps a running installer locked. The next start removes it.
    }
  };
  for (const name of names(userData))
    if (/^installer-[a-zA-Z0-9]{6}$/.test(name)) remove(join(userData, name));
  if (!image) return;
  const dir = dirname(image),
    own = basename(image) + ".";
  const unfinished = new RegExp(
    "^\\.orchard-(?:" + uuid + "\\.AppImage|update-" + uuid + "\\.partial)$",
  );
  const replaced = new RegExp("^" + uuid + "\\.previous$");
  const old = [];
  for (const name of names(dir)) {
    const path = join(dir, name);
    if (unfinished.test(name)) remove(path);
    else if (name.startsWith(own) && replaced.test(name.slice(own.length)))
      try {
        // Its own change time says when it was replaced.
        old.push({ path, time: fs.statSync(path).ctimeMs });
      } catch {}
  }
  old.sort((a, b) => b.time - a.time);
  for (const { path } of old.slice(1)) remove(path);
}
module.exports = {
  trusted,
  candidate,
  check,
  download,
  newer,
  validateAsset,
  replaceAppImage,
  tidy,
};
