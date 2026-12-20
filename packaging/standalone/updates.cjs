const { createHash } = require("node:crypto");
const { writeFile, unlink, link } = require("node:fs/promises");
const { join, dirname } = require("node:path");
const repo = "https://api.github.com/repos/pgetsos/ScriptOrchard/releases";
const limit = 700 * 1024 * 1024;
function version(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$/.exec(value);
  return match
    ? [+match[1], +match[2], +match[3], Number(match[4] ?? Infinity)]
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
            "script-orchard-desktop_" +
              tag.replace("-preview.", ".preview.") +
              "_amd64.deb",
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
async function check(current) {
  const response = await fetch(repo + "?per_page=30", {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Could not check GitHub for updates.");
  return candidate(await response.json(), current, process.platform);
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
module.exports = { candidate, check, download };
