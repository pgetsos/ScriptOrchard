import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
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
export type Identity = { name: string; role: "owner" | "editor" | "viewer" };
async function hash(password: string, salt: string) {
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
export function accounts(db: DatabaseSync) {
  return {
    list: () => db.prepare("SELECT name,role FROM writers ORDER BY name").all(),
    exists: (name: string) =>
      !!db.prepare("SELECT 1 FROM writers WHERE name=?").get(name),
    // Keeps the role, project access and two-step sign-in of the account.
    async setPassword(name: string, password: string) {
      if (!strongPassword(password)) throw Error("Invalid password");
      const salt = randomBytes(16).toString("hex");
      const digest = await hash(password, salt);
      if (
        !db
          .prepare("UPDATE writers SET salt=?,digest=? WHERE name=?")
          .run(salt, digest, name).changes
      )
        throw Error("Unknown account");
    },
    async add(name: string, password: string, role: string) {
      if (
        !/^[a-z0-9_.-]{2,32}$/.test(name) ||
        name === "owner" ||
        !strongPassword(password) ||
        !["editor", "viewer"].includes(role)
      )
        throw Error("Invalid account");
      const salt = randomBytes(16).toString("hex");
      db.prepare("INSERT INTO writers VALUES (?,?,?,?)").run(
        name,
        role,
        salt,
        await hash(password, salt),
      );
    },
    remove: (name: string) =>
      db.prepare("DELETE FROM writers WHERE name=?").run(name),
    async verify(name: string, password: string): Promise<Identity | null> {
      const row = db.prepare("SELECT * FROM writers WHERE name=?").get(name);
      const result = await hash(
        password,
        String(row?.salt || "not-an-account"),
      );
      return row && timingSafeEqual(row.digest as Uint8Array, result)
        ? { name, role: row.role as Identity["role"] }
        : null;
    },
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
    const copy = new DatabaseSync(tmp, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
        throw Error("Invalid backup");
    } finally {
      copy.close();
    }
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
