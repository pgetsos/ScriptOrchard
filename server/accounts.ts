import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { join } from "node:path";
import {
  mkdirSync,
  existsSync,
  renameSync,
  chmodSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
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
export function accounts(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS writers(name TEXT PRIMARY KEY,role TEXT,salt TEXT,digest BLOB)",
  );
  return {
    list: () => db.prepare("SELECT name,role FROM writers ORDER BY name").all(),
    async add(name: string, password: string, role: string) {
      if (
        !/^[a-z0-9_.-]{2,32}$/.test(name) ||
        name === "owner" ||
        password.length < 16 ||
        password.length > 256 ||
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
export async function dailyBackup(
  db: DatabaseSync,
  dir: string,
  date = new Date(),
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = join(
    dir,
    "writer-" + date.toISOString().slice(0, 10) + ".sqlite",
  );
  if (existsSync(target)) return;
  const tmp = target + ".partial";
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
  for (const name of readdirSync(dir)
    .filter((n) => /^writer-\d{4}-\d\d-\d\d\.sqlite$/.test(n))
    .sort()
    .slice(0, -30))
    unlinkSync(join(dir, name));
}
export function schedule(db: DatabaseSync, dir: string) {
  let busy = false;
  async function run() {
    if (busy) return;
    busy = true;
    try {
      await dailyBackup(db, dir);
    } catch {
      console.error("Daily SQLite backup failed. Check BACKUP_DIR.");
    } finally {
      busy = false;
    }
  }
  void run();
  setInterval(run, 3600000).unref();
}
