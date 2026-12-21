const fs = require("node:fs");
const { dirname, join, basename } = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { portableLimit } = require("./policy.json");
const hash = (data) => createHash("sha256").update(data).digest("hex");
function hostedOrigin(input) {
  const text = String(input ?? "").trim();
  // People type a bare host name. Only https is ever assumed.
  const url = URL.parse(text.includes("://") ? text : "https://" + text);
  if (
    !url ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "[::1]", "127.0.0.1"].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Enter an HTTPS server address without a path or credentials.");
  return url.origin;
}
function readProject(path) {
  const stat = fs.lstatSync(path);
  if (
    !/\.scriptorchard$/i.test(path) ||
    !stat.isFile() ||
    stat.size > portableLimit ||
    stat.nlink !== 1
  )
    throw Error("Choose a regular portable project file.");
  return fs.readFileSync(path);
}
function projectFiles() {
  const links = new Map();
  let pending;
  function preview(path, data) {
    pending = {
      path,
      digest: hash(data),
      token: randomUUID(),
      locked: Buffer.from(data).subarray(0, 12).toString() === "OrchardLock1",
    };
    return pending.token;
  }
  function bind(book, token) {
    if (
      !pending ||
      pending.token !== token ||
      typeof book !== "string" ||
      !book
    )
      throw Error("Open this file again to link it.");
    links.set(book, pending);
    pending = undefined;
  }
  function source(book) {
    const link = links.get(book);
    if (!link) return null;
    const data = readProject(link.path);
    if (hash(data) !== link.digest)
      throw Error(
        "File changed outside Script Orchard. Save a separate copy or reopen it.",
      );
    return {
      path: link.path,
      name: basename(link.path),
      locked: link.locked,
      data,
    };
  }
  function writeBack(book, bytes) {
    const link = links.get(book);
    if (
      !link ||
      !(bytes instanceof Uint8Array) ||
      !bytes.length ||
      bytes.length > portableLimit
    )
      throw Error("Invalid portable project.");
    const data = Buffer.from(bytes);
    if (link.locked !== (data.subarray(0, 12).toString() === "OrchardLock1"))
      throw Error("Keep the original encryption setting.");
    const { path } = source(book);
    const tmp = join(dirname(path), ".orchard-" + randomUUID() + ".partial");
    const previous = path + "." + randomUUID() + ".previous";
    fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx", flush: true });
    try {
      source(book);
      fs.copyFileSync(path, previous, fs.constants.COPYFILE_EXCL);
      if (hash(fs.readFileSync(previous)) !== link.digest)
        throw Error("File changed while saving.");
      source(book);
      fs.renameSync(tmp, path);
      link.digest = hash(data);
      return basename(previous);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  return { preview, bind, source, writeBack };
}
function runArchive(node, root, options) {
  return new Promise((resolve, reject) => {
    const child = require("node:child_process").spawn(
      node,
      [join(root, "packaging", "standalone", "archive.mjs")],
      {
        cwd: root,
        windowsHide: true,
        env: { SystemRoot: process.env.SystemRoot },
        stdio: ["pipe", "ignore", "ignore"],
      },
    );
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            Error(
              "Workspace operation failed. Check your backup, passphrase, destination and free space.",
            ),
          ),
    );
    child.stdin.end(JSON.stringify(options));
  });
}
module.exports = { runArchive, hostedOrigin, projectFiles };
