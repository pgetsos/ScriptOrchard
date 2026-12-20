// Runs in the bundled Node process. Passphrases travel only through stdin.
import { DatabaseSync, backup } from "node:sqlite";
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scryptSync,
} from "node:crypto";
import { pipeline } from "node:stream/promises";
import { join, dirname, resolve, relative, sep, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import * as fs from "node:fs";
import { verifyContents, verifyDatabase } from "../../server/verification.ts";
import { protect, unlock, write, read, outsideWebRoot } from "./profile.cjs";
import { locations } from "./workspace.cjs";
const magic = Buffer.from("OrchardWorkspace1");
const database = (home) => join(home, "workspace", "writer.sqlite");
const output = { flag: "wx", mode: 0o600, flush: true };
function key(phrase, salt) {
  if (typeof phrase !== "string" || phrase.length < 12)
    throw Error("Enter at least 12 characters.");
  return scryptSync(phrase, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
}
function check(db, password) {
  verifyContents(db);
  const marker = db
    .prepare("SELECT value FROM settings WHERE key='desktop-owner'")
    .get()?.value;
  if (
    !/^[a-f0-9]{64}$/.test(password) ||
    marker !== createHash("sha256").update(password).digest("hex")
  )
    throw Error("The recovery key does not match.");
}
function validate(path, fn) {
  // Only newly created private copies are opened here. Close their WAL sidecars before transfer.
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA journal_mode=DELETE");
    fn(db);
  } finally {
    db.close();
  }
}
async function snapshot(path, target) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    await backup(db, target);
  } finally {
    db.close();
  }
  fs.chmodSync(target, 0o600);
}
export async function beforeUpgrade(home, version) {
  if (!fs.existsSync(database(home))) return;
  const dir = join(home, "upgrades");
  const record = join(home, "desktop-version.json");
  if (read(record)?.version === version) return;
  if (!/^[\da-z.-]+$/i.test(version)) throw Error("Invalid desktop version");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(
    dir,
    "before-" + version + "-" + Date.now() + "-" + randomUUID() + ".sqlite",
  );
  await snapshot(database(home), path);
  validate(path, verifyDatabase);
  return path;
}
// Run on private copies only. Exercise the same recovery operations before
// sealing so an incomplete queue cannot strand a valid manuscript on restore.
function pauseJobs(db) {
  db.prepare(
    "SELECT id,book,stamp,model,state,task,messages,answer,problem,tag,elapsed FROM jobs LIMIT 0",
  );
  db.prepare(
    "SELECT book,model,stamp,duration,chars,success FROM measurements LIMIT 0",
  );
  db.exec(
    "INSERT OR IGNORE INTO holds(book) SELECT DISTINCT book FROM jobs WHERE state IN ('working','queued')",
  );
}
function prepareQueue(db) {
  verifyDatabase(db);
  pauseJobs(db);
}
function preparePrimary(db, password) {
  check(db, password);
  db.exec("DELETE FROM sessions");
  pauseJobs(db);
}

export function publishArchive(tmp, target, link = fs.linkSync) {
  try {
    link(tmp, target);
  } catch (error) {
    // Removable drives may lack hard links. Never overwrite an existing backup.
    if (
      ![
        "EPERM",
        "ENOTSUP",
        "EOPNOTSUPP",
        "ENOSYS",
        "EINVAL",
        "EXDEV",
        "UNKNOWN",
      ].includes(error.code)
    )
      throw error;
    fs.copyFileSync(tmp, target, fs.constants.COPYFILE_EXCL);
  }
}
async function seal(home, password, phrase, target) {
  const temp = fs.mkdtempSync(join(home, ".backup-"));
  const tmp = join(dirname(target), ".orchard-" + randomUUID() + ".partial");
  try {
    const primary = join(temp, "primary"),
      jobs = join(temp, "jobs");
    await snapshot(database(home), primary);
    validate(primary, (db) => preparePrimary(db, password));
    const queue = join(home, "integrations", "assistant.sqlite");
    if (fs.existsSync(queue)) {
      await snapshot(queue, jobs);
      validate(jobs, prepareQueue);
    }
    const salt = randomBytes(16),
      iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(phrase, salt), iv);
    const header = Buffer.from(
      JSON.stringify({
        // Keep the owner key protected even if restoration is interrupted.
        credential: protect(password, null, phrase),
        settings: read(join(home, "desktop.json")),
        pins: read(join(home, "pinned.json")),
        prefs: read(join(home, "preferences.json")),
        updates: read(join(home, "updates.json")),
        primary: fs.statSync(primary).size,
        jobs: fs.existsSync(jobs) ? fs.statSync(jobs).size : 0,
      }),
    );
    if (header.length > 1048576)
      throw Error("Workspace settings are too large");
    const size = Buffer.alloc(4);
    size.writeUInt32BE(header.length);
    async function* content() {
      yield size;
      yield header;
      yield* fs.createReadStream(primary);
      if (fs.existsSync(jobs)) yield* fs.createReadStream(jobs);
    }
    fs.writeFileSync(tmp, Buffer.concat([magic, salt, iv]), output);
    await pipeline(
      content(),
      cipher,
      fs.createWriteStream(tmp, { flags: "a" }),
    );
    fs.appendFileSync(tmp, cipher.getAuthTag(), { flush: true });
    publishArchive(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
function bytes(file, start, size) {
  const buffer = Buffer.alloc(size);
  const fd = fs.openSync(file, "r");
  try {
    if (fs.readSync(fd, buffer, 0, size, start) !== size)
      throw Error("Incomplete file");
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}
export async function unseal(file, phrase, home) {
  const total = fs.statSync(file).size;
  const start = magic.length + 28;
  const header = bytes(file, 0, start);
  if (!header.subarray(0, magic.length).equals(magic) || total < start + 20)
    throw Error("Invalid archive");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(phrase, header.subarray(magic.length, magic.length + 16)),
    header.subarray(-12),
  );
  decipher.setAuthTag(bytes(file, total - 16, 16));
  const raw = join(home, "payload");
  await pipeline(
    fs.createReadStream(file, { start, end: total - 17 }),
    decipher,
    fs.createWriteStream(raw, { flags: "wx", mode: 0o600 }),
  );
  const n = bytes(raw, 0, 4).readUInt32BE();
  if (n > 1048576) throw Error("Invalid settings");
  const { credential, settings, pins, prefs, updates, primary, jobs } =
    JSON.parse(bytes(raw, 4, n).toString());
  if (
    !Number.isSafeInteger(primary) ||
    !Number.isSafeInteger(jobs) ||
    primary <= 0 ||
    jobs < 0 ||
    primary + jobs + n + 4 !== fs.statSync(raw).size
  )
    throw Error("Invalid archive size");
  async function extract(path, start, length) {
    fs.mkdirSync(dirname(path), { mode: 0o700, recursive: true });
    await pipeline(
      fs.createReadStream(raw, { start, end: start + length - 1 }),
      fs.createWriteStream(path, { flags: "wx", mode: 0o600 }),
    );
  }
  if (credential?.kind !== "phrase") throw Error("Invalid credentials");
  const password = unlock(credential, null, phrase);
  await extract(database(home), 4 + n, primary);
  validate(database(home), (db) => preparePrimary(db, password));
  if (jobs) {
    const queue = join(home, "integrations", "assistant.sqlite");
    await extract(queue, 4 + n + primary, jobs);
    validate(queue, prepareQueue);
  }
  fs.unlinkSync(raw);
  write(join(home, "owner.key"), credential);
  if (settings) write(join(home, "desktop.json"), settings);
  if (Array.isArray(pins)) write(join(home, "pinned.json"), pins);
  if (typeof updates?.automatic === "boolean")
    write(join(home, "updates.json"), { automatic: updates.automatic });
  if (
    ["hourly", "daily", "off"].includes(prefs?.schedule) &&
    Number.isInteger(prefs.keep) &&
    prefs.keep > 0 &&
    prefs.keep <= 365
  )
    write(join(home, "preferences.json"), {
      schedule: prefs.schedule,
      keep: prefs.keep,
    });
}
export async function archive({
  action,
  home,
  userData,
  root,
  password,
  phrase,
  target,
  file,
  version,
}) {
  if (action === "upgrade") return beforeUpgrade(home, version);
  if (action === "export") {
    outsideWebRoot(dirname(target), root);
    return seal(home, password, phrase, target);
  }
  if (!["move", "restore"].includes(action)) throw Error("Unknown action");
  const parent = fs.realpathSync(target);
  outsideWebRoot(parent, root);
  const diff = relative(fs.realpathSync(home), parent);
  if (!isAbsolute(diff) && diff !== ".." && !diff.startsWith(".." + sep))
    throw Error("Choose a separate directory");
  const next = join(parent, "ScriptOrchard");
  if (fs.existsSync(next)) throw Error("Destination already exists");
  const staging = fs.mkdtempSync(join(parent, ".orchard-"));
  try {
    if (action === "restore") await unseal(file, phrase, staging);
    else {
      // Move only after the backend has stopped. Retain the original for rollback.
      fs.cpSync(home, staging, {
        recursive: true,
        filter: (path) => {
          const stat = fs.lstatSync(path);
          if (!stat.isDirectory() && !stat.isFile())
            throw Error("Unsupported workspace entry");
          return true;
        },
      });
      validate(database(staging), (db) => check(db, password));
      const preferences = join(staging, "preferences.json");
      const saved = read(preferences);
      if (saved)
        write(preferences, { schedule: saved.schedule, keep: saved.keep });
    }
    write(join(staging, "orchard-workspace.json"), {
      id: randomUUID(),
      initialized: true,
    });
    fs.renameSync(staging, next);
    locations(userData, root).choose(parent);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    await archive(JSON.parse(fs.readFileSync(0, "utf8")));
  } catch {
    process.stderr.write(
      "Workspace operation failed. Check the passphrase, free space and destination.\n",
    );
    process.exitCode = 1;
  }
}
