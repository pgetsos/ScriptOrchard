// The random key behind sessions and sealed values. It lives in secret.key in
// the data folder. The database keeps a copy locked with WRITER_PASSWORD, so a
// restored backup opens with that password and is of no use without it.
import { createHash, randomBytes, scryptSync } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { ownerPassword } from "./accounts.ts";
import { resealFactors } from "./factors.ts";
import { log } from "./log.ts";
import { transaction } from "./migrate.ts";
import { resealEndpoint } from "./openai.ts";
import { passkeyTables } from "./passkeys.ts";
import { sealer } from "./seal.ts";
import { resealSecrets } from "./secrets.ts";
import { settings } from "./settings.ts";
import { tokenTables } from "./tokens.ts";

/** The key locked with a password. The id tells which key it is. */
type Locked = { id: string; salt: string; box: string };
const idOf = (key: string) =>
  createHash("sha256")
    .update("id:" + key)
    .digest("hex")
    .slice(0, 16);
const locker = (password: string, salt: string) =>
  sealer(
    scryptSync(password, salt, 32, {
      N: 32768,
      r: 8,
      p: 3,
      maxmem: 67108864,
    }).toString("hex"),
    "workspace-key",
  );
function lock(key: string, password: string): Locked {
  const salt = randomBytes(16).toString("hex");
  return { id: idOf(key), salt, box: locker(password, salt).seal(key) };
}
const unlock = (locked: Locked | undefined, password: string) =>
  locked && locker(password, locked.salt).open(locked.box)?.toString("utf8");

function readKey(path: string) {
  let text: string;
  try {
    text = readFileSync(path, "utf8").trim();
  } catch (error) {
    // Anything but a missing file, such as wrong permissions, needs a person.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (/^[a-f0-9]{64}$/.test(text)) return text;
  const aside = path + ".damaged-" + Date.now();
  renameSync(path, aside);
  log("error", "The workspace key file is damaged and was set aside", {
    file: aside,
  });
}
function writeKey(path: string, key: string) {
  const partial = path + "." + randomBytes(6).toString("hex") + ".partial";
  const fd = openSync(partial, "wx", 0o600);
  try {
    writeSync(fd, key + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    chmodSync(partial, 0o600);
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/** Seals what is still readable, or sealed with another key, with this one. */
function reseal(db: DatabaseSync, from: string, to: string) {
  resealFactors(db, from, to);
  resealEndpoint(db, from, to);
  resealSecrets(db, from, to);
}

/**
 * Finds or creates the key when the server starts. A changed WRITER_PASSWORD
 * is how an owner gets back in: it ends every session, removes the owner's
 * passkeys and tokens and replaces a password the owner had chosen in the app.
 */
export function workspaceKey(db: DatabaseSync, dir: string, password: string) {
  const path = join(dir, "secret.key"),
    { read, write, drop } = settings(db);
  const file = readKey(path),
    copy = read<Locked>("secret-key"),
    opened = unlock(copy, password);
  const key = opened ?? file ?? randomBytes(32).toString("hex");
  // The file comes first. If the server stops here, the next start finishes.
  if (key !== file) writeKey(path, key);
  if (!copy)
    transaction(db, () => {
      // From a release that used WRITER_PASSWORD itself as the key.
      reseal(db, password, key);
      write("secret-key", lock(key, password));
    });
  else if (!opened)
    transaction(db, () => {
      ownerPassword(db, password).forget();
      passkeyTables(db);
      tokenTables(db);
      db.exec(
        "DELETE FROM sessions; DELETE FROM passkeys WHERE name='owner'; DELETE FROM tokens WHERE name='owner'",
      );
      // Its values stay unreadable until a start with the password it needs.
      if (copy.id !== idOf(key))
        write(
          "secret-key-locked",
          [...(read<Locked[]>("secret-key-locked") ?? []), copy].slice(-5),
        );
      write("secret-key", lock(key, password));
      log(
        copy.id === idOf(key) ? "warn" : "error",
        copy.id === idOf(key)
          ? "WRITER_PASSWORD changed. It is the owner's password again and every session ended."
          : "This database was last used with another WRITER_PASSWORD. Two-step sign-in needs recovery codes and the AI key must be entered again. Starting once with the earlier WRITER_PASSWORD restores both.",
      );
    });
  const locked = read<Locked[]>("secret-key-locked") ?? [];
  const remaining = locked.filter((item) => {
    const earlier = unlock(item, password);
    if (earlier)
      transaction(db, () => {
        reseal(db, earlier, key);
      });
    return !earlier;
  });
  if (remaining.length) {
    if (remaining.length < locked.length) write("secret-key-locked", remaining);
  } else if (locked.length) drop("secret-key-locked");
  // Standard output stays silent until the server is ready, so main.ts logs this.
  const origin = key === file ? "kept" : opened ? "restored" : "created";
  return { key, origin };
}

/** Desktop keeps its own protected key, so nothing else is stored. */
export function desktopKey(db: DatabaseSync, password: string) {
  resealFactors(db, password, password);
  return { key: password, origin: "desktop" };
}
