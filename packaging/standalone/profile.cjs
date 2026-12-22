const policy = require("./policy.json");
const fs = require("node:fs");
const { join, dirname, relative, isAbsolute, sep } = require("node:path");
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

// Resolve existing ancestors too, so junctions cannot redirect a new folder into dist.
function outsideWebRoot(folder, root) {
  if (!root) return;
  let parent = folder;
  while (!fs.existsSync(parent) && parent !== dirname(parent))
    parent = dirname(parent);
  const resolved = join(fs.realpathSync(parent), relative(parent, folder));
  const path = relative(fs.realpathSync(root), resolved);
  if (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep))
    throw Error("Choose a backup location outside the application web root.");
}

function profile(home, storage, { root, checkKey, warn = () => {} } = {}) {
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
      if (fs.existsSync(db)) {
        const evidence = await checkKey?.(db, password);
        if (evidence === "mismatch")
          throw Error("This recovery key does not match the workspace.");
        if (evidence !== "match" && !record && !fs.existsSync(legacy))
          throw Error(
            "Cannot verify this key. Restore the original owner.key or Preview 1 owner-password.txt alongside the workspace.",
          );
      }
      save(password, phrase);
    }
    if (fs.existsSync(legacy)) {
      if (fs.readFileSync(legacy, "utf8").trim() !== password)
        throw Error("Conflicting Preview 1 key. Check your workspace backup.");
      fs.unlinkSync(legacy);
    }
    return password;
  }
  const stateFile = join(home, "desktop.json");
  let state = {};
  try {
    state = read(stateFile) || {};
  } catch {
    warn("Could not read the previous window layout. Opening with defaults.");
  }
  const validBook = (id) =>
    typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  const recent = () =>
    Array.isArray(state.recent)
      ? state.recent.filter(validBook).slice(0, 8)
      : [];
  function remember(values) {
    const next = { ...state, ...values };
    write(stateFile, next);
    state = next;
  }
  /** Reads or changes a choice that only matters on this computer. */
  function choice(name, value) {
    if (!["godot", "dictionaries"].includes(name))
      throw Error("Unknown choice");
    if (value !== undefined) remember({ [name]: value });
    return state[name] || undefined;
  }
  function visit(id) {
    if (!validBook(id)) throw Error("Invalid project");
    if (recent()[0] !== id)
      remember({
        recent: [id, ...recent().filter((other) => other !== id)].slice(0, 8),
      });
    return recent();
  }
  function startup(value) {
    if (typeof value !== "string" || !Object.hasOwn(policy.startup, value))
      throw Error("Invalid startup preference");
    remember({ startup: value });
    return settings();
  }
  function destination(books) {
    const available = (id) => !books || books.has(id);
    const draft = pendingBook(available);
    if (draft) return "/?book=" + encodeURIComponent(draft);
    if (state.startup === "projects") return "/#/projects";
    const last = recent().find(available);
    if (state.startup === "main" || !last) return "/";
    return "/?book=" + encodeURIComponent(last);
  }
  function windowBounds(displays) {
    const bounds = state.window;
    if (
      !bounds ||
      ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isInteger)
    )
      return;
    const { x, y, width, height } = bounds;
    // Keep the title bar reachable after monitors are disconnected.
    if (
      width < 740 ||
      height < 540 ||
      !displays.some(
        (d) =>
          x >= d.x &&
          x + width <= d.x + d.width &&
          y >= d.y &&
          y + height <= d.y + d.height,
      )
    )
      return;
    return { x, y, width, height };
  }
  const defaultFolder = join(home, "workspace/backups");
  let warnedBackup = false;
  function settings() {
    const saved = read(preferences);
    if (saved?.folder && saved.folder !== defaultFolder) {
      try {
        outsideWebRoot(saved.folder, root);
        if (!saved.workspaceId) return configure(saved, saved.folder);
      } catch {
        // A missing drive or an unsafe old preference must not lock out the editor.
        if (!warnedBackup)
          warn(
            "The selected backup folder cannot be used. Using the default folder for this session. Check Settings → Workspace.",
          );
        warnedBackup = true;
        saved.folder = defaultFolder;
      }
    }
    const folder = saved?.folder || defaultFolder;
    outsideWebRoot(folder, root);
    return {
      schedule: "daily",
      keep: 14,
      ...saved,
      folder,
      startup:
        typeof state.startup === "string" &&
        Object.hasOwn(policy.startup, state.startup)
          ? state.startup
          : "last",
      lock: record?.kind === "phrase",
      system: !!storage,
    };
  }
  function configure({ schedule, keep, folderAction }, destination) {
    if (
      !["daily", "hourly", "off"].includes(schedule) ||
      !Number.isInteger(keep) ||
      keep < 1 ||
      keep > 365
    )
      throw Error("Choose a schedule and keep 1 to 365 backups.");
    const saved = read(preferences);
    const workspaceId = saved?.workspaceId || randomBytes(16).toString("hex");
    if (!/^[a-f0-9]{32}$/.test(workspaceId))
      throw Error("Invalid workspace ID");
    const folder = destination
      ? join(destination, workspaceId)
      : folderAction === "default"
        ? defaultFolder
        : settings().folder;
    outsideWebRoot(folder, root);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    outsideWebRoot(folder, root);
    fs.accessSync(folder, fs.constants.W_OK);
    write(preferences, { schedule, keep, folder, workspaceId });
    return settings();
  }
  // A journal belongs to a single book. Only clear the revision acknowledged by the editor.
  const draftFile = (book) => join(home, "recovery", hash(book) + ".json");
  const warned = new Set();
  function damaged(file) {
    if (warned.has(file)) return;
    warned.add(file);
    warn(
      "A recovery draft could not be read. The saved project is still available. Check the recovery folder under Workspace → Show local files.",
    );
  }
  function readDraft(file) {
    try {
      const draft = read(file);
      if (draft === undefined) return;
      if (
        typeof draft?.book !== "string" ||
        !draft.book ||
        draft.book.length > 256 ||
        draftFile(draft.book) !== file ||
        typeof draft.id !== "string" ||
        !Number.isInteger(draft.rev) ||
        !Number.isFinite(draft.time) ||
        typeof draft.project?.title !== "string"
      )
        throw Error("Invalid recovery draft");
      return draft;
    } catch {
      try {
        fs.renameSync(
          file,
          file + "." + randomBytes(8).toString("hex") + ".damaged",
        );
      } catch {
        // A locked file must not prevent startup either.
      }
      damaged(file);
    }
  }
  function journal(book, data) {
    if (typeof book !== "string" || !book || book.length > 256)
      throw Error("Invalid project");
    const target = draftFile(book);
    if (!data) return readDraft(target);
    if (typeof data.id !== "string") throw Error("Invalid draft");
    if (data.clear) {
      if (readDraft(target)?.id === data.id) fs.unlinkSync(target);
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
  function* pendingDrafts() {
    const folder = join(home, "recovery");
    if (!fs.existsSync(folder)) return;
    const files = [];
    try {
      for (const f of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!f.isFile() || !/^[a-f0-9]{64}\.json$/.test(f.name)) continue;
        const file = join(folder, f.name);
        try {
          files.push({ file, time: fs.statSync(file).mtimeMs });
        } catch {
          damaged(file);
        }
      }
    } catch {
      damaged(folder);
    }
    for (const { file } of files.sort((a, b) => b.time - a.time)) {
      const draft = readDraft(file);
      if (draft)
        yield {
          book: draft.book,
          id: draft.id,
          title: draft.project.title,
          time: draft.time,
        };
    }
  }
  function pendingBook(available = () => true) {
    for (const draft of pendingDrafts())
      if (available(draft.book)) return draft.book;
  }
  return {
    open,
    save,
    settings,
    configure,
    journal,
    pendingBook,
    drafts: () => [...pendingDrafts()],
    recent,
    choice,
    visit,
    startup,
    destination,
    windowBounds,
    maximized: () => state.maximized === true,
    saveWindow: (bounds, maximized) => remember({ window: bounds, maximized }),
  };
}
module.exports = { protect, unlock, profile, write, read, outsideWebRoot };
