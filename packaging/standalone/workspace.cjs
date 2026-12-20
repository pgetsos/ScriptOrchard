const fs = require("node:fs");
const { join, resolve, isAbsolute, relative, sep } = require("node:path");
const { randomUUID } = require("node:crypto");
const { write, read, outsideWebRoot } = require("./profile.cjs");

function locations(userData, root) {
  const pointer = join(userData, "location.json");
  const original = join(userData, "local");
  const marker = (path) => join(path, "orchard-workspace.json");
  function active() {
    const record = read(pointer);
    if (!record?.path) return original;
    const path = record.path;
    if (
      !isAbsolute(path) ||
      !record.id ||
      read(marker(path))?.id !== record.id ||
      fs.realpathSync(path) !== path
    )
      throw Error(
        "Workspace folder is unavailable. Reconnect its drive or switch to the default workspace.",
      );
    outsideWebRoot(path, root);
    if (
      record.initialized &&
      !fs.existsSync(join(path, "workspace", "writer.sqlite"))
    )
      throw Error(
        "Workspace database is missing. Restore your backup before reopening.",
      );
    return path;
  }
  function initialized(home) {
    const info = read(pointer);
    if (info?.path === home && !info.initialized)
      write(pointer, { ...info, initialized: true });
  }
  function choose(parent) {
    if (!parent) {
      write(pointer, {});
      return original;
    }
    const folder = fs.realpathSync(parent);
    outsideWebRoot(folder, root);
    const inside = relative(original, folder);
    if (
      !isAbsolute(inside) &&
      inside !== ".." &&
      !inside.startsWith(".." + sep)
    )
      throw Error("Choose a directory outside the default workspace.");
    const path = join(folder, "ScriptOrchard");
    let id;
    if (fs.existsSync(path)) {
      if (
        fs.lstatSync(path).isSymbolicLink() ||
        !fs.statSync(path).isDirectory()
      )
        throw Error("Choose a local directory.");
      id = read(marker(path))?.id;
      if (typeof id !== "string" || !id)
        throw Error(
          "The ScriptOrchard folder already exists here. Choose a different location.",
        );
    } else {
      fs.mkdirSync(path, { mode: 0o700 });
      id = randomUUID();
      write(marker(path), { id });
    }
    write(pointer, {
      path: fs.realpathSync(path),
      id,
      initialized: fs.existsSync(join(path, "workspace", "writer.sqlite")),
    });
    return path;
  }
  return { active, choose, initialized, original };
}
function report(userData, version, event) {
  const target = join(userData, "desktop-diagnostics.json");
  let events = [];
  try {
    const prior = read(target);
    if (Array.isArray(prior))
      events = prior
        .filter(
          (x) =>
            x &&
            Number.isFinite(x.time) &&
            ["renderer", "backend", "startup"].includes(x.reason),
        )
        .map(({ time, reason }) => ({ time, reason }))
        .slice(-19);
  } catch {}
  if (event) {
    events.push({ time: Date.now(), reason: event });
    try {
      write(target, events);
    } catch {}
  }
  return {
    version,
    platform: process.platform,
    architecture: process.arch,
    electron: process.versions.electron,
    events,
  };
}
module.exports = { locations, report };
