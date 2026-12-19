const fs = require("node:fs");
const { join, dirname } = require("node:path");
const {
  randomBytes,
  createHash,
  scryptSync,
  createCipheriv,
  createDecipheriv,
} = require("node:crypto");

function write(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(value), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
const read = (file) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const bytes = (s) => Buffer.from(s, "base64");
const key = (phrase, salt) =>
  scryptSync(phrase, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
function protect(password, storage, phrase) {
  const check = hash(password);
  if (!phrase) {
    if (!storage) throw Error("Choose a passphrase to protect this workspace.");
    return {
      check,
      kind: "system",
      data: storage.encryptString(password).toString("base64"),
    };
  }
  if (phrase.length < 12) throw Error("Use at least 12 characters.");
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(phrase, salt), iv);
  const data = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return {
    check,
    kind: "phrase",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    data: data.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}
function unlock(record, storage, phrase) {
  if (record.kind === "system")
    return storage.decryptString(bytes(record.data));
  const cipher = createDecipheriv(
    "aes-256-gcm",
    key(phrase, bytes(record.salt)),
    bytes(record.iv),
  );
  cipher.setAuthTag(bytes(record.tag));
  return Buffer.concat([
    cipher.update(bytes(record.data)),
    cipher.final(),
  ]).toString("utf8");
}

function profile(home, storage) {
  const file = join(home, "owner.key"),
    legacy = join(home, "owner-password.txt");
  const db = join(home, "workspace/writer.sqlite");
  const preferences = join(home, "preferences.json");
  let record = read(file);
  function verify(value) {
    if (
      !/^[a-f0-9]{64}$/.test(value) ||
      (record && hash(value) !== record.check)
    )
      throw Error("This recovery key does not match the workspace.");
    return value;
  }
  function save(password, phrase) {
    verify(password);
    const next = protect(password, storage, phrase);
    if (unlock(next, storage, phrase) !== password)
      throw Error("Could not verify protected storage.");
    write(file, next);
    record = next;
  }
  async function open(prompt) {
    let password,
      recoveredKey = false;
    if (record) {
      try {
        const phrase =
          record.kind === "phrase" ? await prompt("unlock") : undefined;
        if (phrase === null) return null;
        password = verify(unlock(record, storage, phrase));
      } catch {
        // Never rotate a key automatically. Saved provider secrets depend on it.
        const recovered = await prompt("recover");
        if (!recovered) return null;
        if (recovered === "retry") return open(prompt);
        password = verify(recovered);
        recoveredKey = true;
      }
    }
    if (!password || recoveredKey || (record?.kind === "system" && !storage)) {
      if (!password) {
        if (fs.existsSync(legacy))
          password = verify(fs.readFileSync(legacy, "utf8").trim());
        else if (fs.existsSync(db)) {
          const recovered = await prompt("missing");
          if (!recovered) return null;
          password = verify(recovered);
        } else password = randomBytes(32).toString("hex");
      }
      const phrase =
        storage && record?.kind !== "phrase"
          ? undefined
          : await prompt("create");
      if (phrase === null || (!storage && !phrase)) return null;
      save(password, phrase);
    }
    if (fs.existsSync(legacy)) {
      if (fs.readFileSync(legacy, "utf8").trim() !== password)
        throw Error("Conflicting Preview 1 key. Check your workspace backup.");
      fs.unlinkSync(legacy);
    }
    return password;
  }
  function settings() {
    return {
      folder: join(home, "workspace/backups"),
      schedule: "daily",
      keep: 14,
      ...read(preferences),
      lock: record?.kind === "phrase",
      system: !!storage,
    };
  }
  function configure({ schedule, keep }, folder = settings().folder) {
    if (
      !["daily", "hourly", "off"].includes(schedule) ||
      !Number.isInteger(keep) ||
      keep < 1 ||
      keep > 365
    )
      throw Error("Choose a schedule and keep 1 to 365 backups.");
    write(preferences, { schedule, keep, folder });
    return settings();
  }
  // A journal belongs to a single book. Only clear the revision acknowledged by the editor.
  const draftFile = (book) => join(home, "recovery", hash(book) + ".json");
  function journal(book, data) {
    if (typeof book !== "string" || !book || book.length > 256)
      throw Error("Invalid project");
    const target = draftFile(book);
    if (!data) return read(target);
    if (typeof data.id !== "string") throw Error("Invalid draft");
    if (data.clear) {
      if (read(target)?.id === data.id) fs.unlinkSync(target);
    } else {
      if (!Number.isInteger(data.rev) || !data.project)
        throw Error("Incomplete draft");
      write(target, {
        book,
        id: data.id,
        rev: data.rev,
        project: data.project,
        time: Date.now(),
      });
    }
  }
  function pendingBook() {
    const folder = join(home, "recovery");
    if (!fs.existsSync(folder)) return;
    const latest = fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((f) => f.isFile() && /^[a-f0-9]{64}\.json$/.test(f.name))
      .map((f) => join(folder, f.name))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (latest) return read(latest).book;
  }
  return { open, save, settings, configure, journal, pendingBook };
}
module.exports = { profile, write, read };
