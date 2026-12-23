import { rehearse } from "./verification.ts";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { join } from "node:path";
import {
  mkdirSync,
  existsSync,
  renameSync,
  chmodSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { log } from "./log.ts";
import { settings } from "./settings.ts";
export type Identity = { name: string; role: "owner" | "editor" | "viewer" };
export async function hash(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 67108864 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}
// The same length rule applies to new accounts, changes and resets.
export const strongPassword = (password: string) =>
  password.length >= 16 && password.length <= 256;
/** What is stored of a password. */
type Sealed = { salt: string; digest: Buffer };
async function seal(password: string): Promise<Sealed> {
  const salt = randomBytes(16).toString("hex");
  return { salt, digest: await hash(password, salt) };
}
/** Whether a new account can have this name. */
const fits = (name: string) =>
  /^[a-z0-9_.-]{2,32}$/.test(name) && name !== "owner";
export function accounts(db: DatabaseSync) {
  const insert = (name: string, role: string, { salt, digest }: Sealed) =>
    db
      .prepare("INSERT INTO writers VALUES (?,?,?,?)")
      .run(name, role, salt, digest);
  return {
    fits,
    seal,
    insert,
    list: () =>
      db
        .prepare("SELECT name,role FROM writers ORDER BY name")
        .all() as Identity[],
    exists: (name: string) =>
      !!db.prepare("SELECT 1 FROM writers WHERE name=?").get(name),
    /** An account as it is now, or undefined once it is gone. */
    find: (name: string): Identity | undefined =>
      name === "owner"
        ? { name, role: "owner" }
        : (db
            .prepare("SELECT name,role FROM writers WHERE name=?")
            .get(name) as Identity | undefined),
    /**
     * Keeps the role, project access and two-step sign-in of the account. Asks
     * whether the change is still `allowed` right before it counts, and tells
     * whether it was.
     */
    async setPassword(name: string, password: string, allowed = () => true) {
      if (!strongPassword(password)) throw Error("Invalid password");
      const { salt, digest } = await seal(password);
      if (!allowed()) return false;
      if (
        !db
          .prepare("UPDATE writers SET salt=?,digest=? WHERE name=?")
          .run(salt, digest, name).changes
      )
        throw Error("Unknown account");
      return true;
    },
    async add(name: string, password: string, role: string) {
      if (
        !fits(name) ||
        !strongPassword(password) ||
        !["editor", "viewer"].includes(role)
      )
        throw Error("Invalid account");
      insert(name, role, await seal(password));
    },
    remove: (name: string) =>
      db.prepare("DELETE FROM writers WHERE name=?").run(name),
    async verify(name: string, password: string): Promise<Identity | null> {
      const find = () =>
        db.prepare("SELECT * FROM writers WHERE name=?").get(name);
      const row = find();
      const result = await hash(
        password,
        String(row?.salt || "not-an-account"),
      );
      if (!row || !timingSafeEqual(row.digest as Uint8Array, result))
        return null;
      // The password may have been replaced, or the account removed, meanwhile.
      const now = find();
      return now?.salt === row.salt
        ? { name, role: now.role as Identity["role"] }
        : null;
    },
  };
}

const digest = (s: string) => createHash("sha256").update(s).digest();
export const same = (a: string, b: string) =>
  timingSafeEqual(digest(a), digest(b));

/**
 * The owner signs in with WRITER_PASSWORD until they choose a password in the
 * app, which then replaces it. A new WRITER_PASSWORD undoes that when the
 * server starts, see keys.ts.
 */
export function ownerPassword(db: DatabaseSync, first: string) {
  const { read, write, drop } = settings(db);
  type Chosen = { salt: string; digest: string };
  const chosen = () => read<Chosen>("owner-password");
  return {
    chosen: () => !!chosen(),
    async verify(password: string) {
      const saved = chosen();
      if (!saved) return same(password, first);
      const result = await hash(password, saved.salt);
      return (
        timingSafeEqual(Buffer.from(saved.digest, "hex"), result) &&
        chosen()?.salt === saved.salt
      );
    },
    /** Like setPassword above. */
    async set(password: string, allowed = () => true) {
      if (!strongPassword(password)) throw Error("Invalid password");
      const { salt, digest } = await seal(password);
      if (!allowed()) return false;
      write("owner-password", { salt, digest: digest.toString("hex") });
      return true;
    },
    forget: () => drop("owner-password"),
  };
}
// Returns the file name when a new scheduled copy was written.
export async function scheduledBackup(
  db: DatabaseSync,
  dir: string,
  date = new Date(),
  keep = 14,
  hourly = false,
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = join(
    dir,
    "writer-" + date.toISOString().slice(0, hourly ? 13 : 10) + ".sqlite",
  );
  if (existsSync(target)) return;
  const tmp = target + ".partial";
  try {
    await backup(db, tmp);
    chmodSync(tmp, 0o600);
    await rehearse(tmp);
    renameSync(tmp, target);
  } catch (e) {
    if (existsSync(tmp)) unlinkSync(tmp);
    throw e;
  }
  // Hourly and daily filenames do not sort in creation order. Never prune the new copy.
  const previous = readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /^writer-\d{4}-\d\d-\d\d(?:T\d\d)?\.sqlite$/.test(entry.name),
    )
    .map((entry) => join(dir, entry.name))
    .filter((file) => file !== target)
    .map((file) => ({ file, time: statSync(file).mtimeMs }))
    .sort((a, b) => b.time - a.time || b.file.localeCompare(a.file));
  for (const { file } of previous.slice(Math.max(0, keep - 1)))
    unlinkSync(file);
  return target;
}
// Checks for a new UTC date at startup and hourly.
export function schedule(
  db: DatabaseSync,
  dir: string,
  keep = 14,
  hourly = false,
  report?: (ok: boolean) => void,
) {
  const frequency = hourly ? "Hourly" : "Daily";
  let running: Promise<void> | undefined;
  function run() {
    running ??= (async () => {
      try {
        const file = await scheduledBackup(db, dir, new Date(), keep, hourly);
        report?.(true);
        if (file) log("info", frequency + " backup written", { file, keep });
      } catch (error) {
        report?.(false);
        log("error", frequency + " backup failed", { dir, error });
      } finally {
        running = undefined;
      }
    })();
    return running;
  }
  void run();
  const timer = setInterval(run, 3600000);
  timer.unref();
  return {
    run,
    // Waits for a copy in progress so the database can close safely.
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
