const { createHash } = require("node:crypto");
const { writeFile, unlink, link } = require("node:fs/promises");
const { join, dirname } = require("node:path");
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
function candidate(releases, current, platform) {
  let choice;
  for (const release of releases) {
    if (release.draft || !/^desktop-v\d/.test(release.tag_name)) continue;
    const tag = release.tag_name.slice("desktop-v".length);
    if (!newer(tag, choice?.version || current)) continue;
    const names =
      platform === "win32"
        ? ["ScriptOrchard-Desktop-" + tag + "-windows-x64-Setup.exe"]
        : [
            "ScriptOrchard-Desktop-" + tag + "-linux-x64.AppImage",
            "script-orchard-desktop_" + tag.replace("-", ".") + "_amd64.deb",
            "ScriptOrchard-Desktop-" + tag + "-linux-x64.rpm",
          ];
    const assets = release.assets.filter(
      (a) =>
        names.includes(a.name) &&
        Number.isSafeInteger(a.id) &&
        a.size > 0 &&
        a.size <= limit &&
        /^sha256:[a-f0-9]{64}$/.test(a.digest),
    );
    if (assets.length) choice = { version: tag, assets };
  }
  return choice;
}
async function check(current, previous) {
  const response = await fetch(repo + "?per_page=30", {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Could not check GitHub for updates.");
  const list = await response.json();
  const match = (tag) =>
    tag &&
    candidate(
      list.filter((r) => r.tag_name === "desktop-v" + tag),
      "0.0.0",
      process.platform,
    );
  return {
    available: candidate(list, current, process.platform),
    installed: match(current),
    rollback:
      previous && newer(current, previous) ? match(previous) : undefined,
  };
}
async function download(asset, path) {
  const response = await fetch(repo + "/assets/" + asset.id, {
    headers: { Accept: "application/octet-stream" },
    signal: AbortSignal.timeout(600000),
  });
  if (!response.ok || !response.body) throw Error("Download failed.");
  const tmp = join(
    dirname(path),
    ".orchard-" + crypto.randomUUID() + ".partial",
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
  const fs = require("node:fs");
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
module.exports = {
  candidate,
  check,
  download,
  newer,
  validateAsset,
  replaceAppImage,
};
