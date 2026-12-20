const fs = require("node:fs");
const { join, isAbsolute, relative, sep } = require("node:path");
const { randomUUID } = require("node:crypto");
const { write, read, outsideWebRoot } = require("./profile.cjs");

function locations(userData, root) {
  const pointer = join(userData, "location.json");
  const original = join(userData, "local");
  const marker = (path) => join(path, "orchard-workspace.json");
  const database = (path) => join(path, "workspace", "writer.sqlite");
  function checkDatabase(path, info) {
    const missing = !fs.existsSync(database(path));
    if (
      missing &&
      (info?.initialized ||
        (!info?.pending && fs.existsSync(join(path, "owner.key"))) ||
        fs.existsSync(join(path, "owner-password.txt")))
    )
      throw Error(
        "Workspace database is missing. Restore your backup before reopening.",
      );
    return path;
  }
  function active() {
    const record = read(pointer);
    if (!record?.path) return checkDatabase(original, read(marker(original)));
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
    return checkDatabase(path, read(marker(path)));
  }
  function begin(home) {
    const info = read(marker(home));
    checkDatabase(home, info);
    if (fs.existsSync(database(home))) return initialized(home);
    if (!info?.pending) {
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      write(marker(home), { id: info?.id || randomUUID(), pending: true });
    }
  }
  function initialized(home) {
    const info = read(marker(home));
    if (!info?.initialized)
      write(marker(home), { id: info?.id || randomUUID(), initialized: true });
  }
  function choose(parent) {
    if (!parent) {
      checkDatabase(original, read(marker(original)));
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
      const info = read(marker(path));
      checkDatabase(path, info);
      id = info?.id;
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
    });
    return path;
  }
  return { active, choose, begin, initialized, original };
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
