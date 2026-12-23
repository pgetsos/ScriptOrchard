#!/usr/bin/env node
// Checks and opens the encrypted copies that Script Orchard sends to other
// storage. It needs Node.js 24 or later and nothing else, so this one file and the
// passphrase are enough when the server is gone.
//
//   node restore.mjs check FILE          reads all of it and writes nothing
//   node restore.mjs FILE DATA_FOLDER    puts the workspace in place
//
// The passphrase comes from BACKUP_PASSPHRASE, from standard input, or is
// asked for. It is never an argument, because other programs can see those.
//
// The format, with numbers written high byte first:
//
//   0   8   "SORCHBK1"
//   8   1   scrypt cost N as a power of two
//   9   1   scrypt block size r
//   10  1   scrypt parallelism p
//   11  1   0
//   12  4   bytes of the database in each piece
//   16  16  scrypt salt, new for each file
//   32  7   start of each nonce, new for each file
//   39  1   0
//   40  8   bytes of the database
//   48  16  check of the passphrase
//   64  32  SHA-256 of the 64 bytes before
//   96      the pieces, each followed by its tag of 16 bytes
//
// scrypt turns the passphrase (UTF-8, normalised to NFC, without spaces around
// it) into 64 bytes. The first 32 are the key of AES-256-GCM. The others are
// the HMAC-SHA256 key that makes the check, the first 16 bytes over the text
// "passphrase". The nonce of a piece is the 7 bytes from the header, its number
// from 0 in 4 bytes, and 1 for the last piece or 0. All 96 bytes of the header
// are associated data of every piece. So a piece that is missing, moved,
// changed or taken from another file does not open.
import { createDecipheriv, createHash, createHmac, scrypt } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { chmod, mkdir, open, rename, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const magic = "SORCHBK1",
  headerSize = 96,
  tagSize = 16;
const sha256 = (data) => createHash("sha256").update(data).digest();

/** The two keys of a file. Takes about half a second and 128 MB of memory. */
export function keys(passphrase, { cost, block, lanes, salt }) {
  const N = 2 ** cost;
  return new Promise((done, fail) =>
    scrypt(
      passphrase.normalize("NFC").trim(),
      salt,
      64,
      { N, r: block, p: lanes, maxmem: 128 * block * (N + lanes + 4) + 65536 },
      (error, key) =>
        error
          ? fail(error)
          : done({ content: key.subarray(0, 32), check: key.subarray(32) }),
    ),
  );
}
export const checkOf = (key) =>
  createHmac("sha256", key).update("passphrase").digest().subarray(0, 16);
export function nonce(start, number, last) {
  const value = Buffer.alloc(12);
  start.copy(value);
  value.writeUInt32BE(number, 7);
  value[11] = last ? 1 : 0;
  return value;
}
/** Number of pieces. An empty database still has one. */
export const pieces = (size, piece) => Math.max(1, Math.ceil(size / piece));

/** Reads the header, or says what is wrong with it. */
export function readHeader(bytes) {
  if (bytes.subarray(0, 8).toString("latin1") !== magic)
    throw Error("This is not an encrypted backup of Script Orchard.");
  if (bytes.length < headerSize)
    throw Error("The file is cut off. Fetch it again.");
  const header = Buffer.from(bytes.subarray(0, headerSize));
  if (!sha256(header.subarray(0, 64)).equals(header.subarray(64)))
    throw Error("The start of the file is damaged. Use another copy.");
  const info = {
    header,
    cost: header[8],
    block: header[9],
    lanes: header[10],
    piece: header.readUInt32BE(12),
    salt: header.subarray(16, 32),
    start: header.subarray(32, 39),
    size: Number(header.readBigUInt64BE(40)),
    check: header.subarray(48, 64),
  };
  // Nobody should need gigabytes of memory to learn that a file is no good.
  if (
    info.cost < 10 ||
    info.cost > 20 ||
    info.block < 1 ||
    info.block > 16 ||
    info.lanes < 1 ||
    info.lanes > 16 ||
    info.piece < 1024 ||
    info.piece > 64 * 1024 * 1024 ||
    !Number.isSafeInteger(info.size) ||
    pieces(info.size, info.piece) > 0xffffffff
  )
    throw Error("This file needs a newer version of this command.");
  return info;
}

/** Reads exactly this many bytes. */
async function read(handle, length, position) {
  const bytes = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(
      bytes,
      filled,
      length - filled,
      position + filled,
    );
    if (!bytesRead) throw Error("The file is cut off. Fetch it again.");
    filled += bytesRead;
  }
  return bytes;
}

/**
 * Opens an encrypted copy piece by piece and hands each one to `write`. Throws
 * before anything is handed over when the passphrase is wrong or the file has
 * another length than it should have.
 */
export async function decrypt(file, passphrase, write = async () => {}) {
  const handle = await open(file, "r");
  try {
    const { size: length } = await handle.stat();
    const info = readHeader(
      await read(handle, Math.min(length, headerSize), 0),
    );
    const count = pieces(info.size, info.piece),
      expected = headerSize + info.size + count * tagSize;
    if (length < expected)
      throw Error(
        `The file is cut off: ${expected - length} of ${expected} bytes are missing. Fetch it again.`,
      );
    if (length > expected)
      throw Error("The file has more data than it should. Use another copy.");
    const key = await keys(passphrase, info);
    if (!checkOf(key.check).equals(info.check))
      throw Error("The passphrase is wrong.");
    let position = headerSize;
    for (let i = 0; i < count; i++) {
      const last = i === count - 1;
      const bytes = last ? info.size - i * info.piece : info.piece;
      const sealed = await read(handle, bytes + tagSize, position);
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key.content,
        nonce(info.start, i, last),
        { authTagLength: tagSize },
      )
        .setAAD(info.header)
        .setAuthTag(sealed.subarray(bytes));
      let plain;
      try {
        plain = Buffer.concat([
          decipher.update(sealed.subarray(0, bytes)),
          decipher.final(),
        ]);
      } catch {
        throw Error(
          `The file was changed or damaged between byte ${position} and ${position + sealed.length}. Use another copy.`,
        );
      }
      await write(plain);
      position += sealed.length;
    }
    return { size: info.size };
  } finally {
    await handle.close();
  }
}

/** Checks the database inside and counts what it holds. */
function inspect(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("damaged");
    const count = (table) =>
      Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
    return {
      projects: count("books"),
      versions: count("revisions"),
      files: count("media"),
    };
  } catch {
    throw Error("The database in this copy can’t be read. Use another copy.");
  } finally {
    db.close();
  }
}

/**
 * Ends every sign-in and every visit through a reader link. Those that ended
 * since the copy was made would work again.
 */
function signOut(file) {
  const db = new DatabaseSync(file);
  try {
    for (const table of ["sessions", "session_details", "reader_visits"])
      if (
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          .get(table)
      )
        db.exec("DELETE FROM " + table);
    // The other files next to it don't follow when it gets its name.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
}

/** Folds pending changes into the file, which only works when nobody has it open. */
function release(file) {
  let db;
  try {
    db = new DatabaseSync(file, { timeout: 0 });
    db.exec("PRAGMA journal_mode=DELETE");
  } catch (error) {
    if (/locked|busy/i.test(error.message))
      throw Error(
        "The server is still running with this folder. Stop it first, then try again.",
      );
    // A damaged database is a reason to be here. It is set aside as it is.
  } finally {
    db?.close();
  }
}

/**
 * Puts the database of a copy into a data folder. A database that is there is
 * renamed, never deleted. Until the copy is decrypted and checked completely,
 * nothing in the folder changes except for one new file.
 */
export async function restore(file, folder, passphrase) {
  if (existsSync(folder) && !statSync(folder).isDirectory())
    throw Error("Name the data folder of the server, not a file.");
  await mkdir(folder, { recursive: true });
  const target = join(folder, "writer.sqlite"),
    partial = target + ".restoring";
  await rm(partial, { force: true });
  try {
    const out = await open(partial, "wx", 0o600);
    try {
      await decrypt(file, passphrase, async (data) => {
        for (let at = 0; at < data.length;)
          at += (await out.write(data, at)).bytesWritten;
      });
      await out.sync();
    } finally {
      await out.close();
    }
    const found = inspect(partial);
    signOut(partial);
    // Reading leaves these behind. They are empty now.
    for (const end of ["-wal", "-shm"])
      await rm(partial + end, { force: true });
    let aside;
    if (existsSync(target)) {
      release(target);
      const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
      aside = `${target}.before-${stamp}`;
      // Changes that were not folded in stay next to the database they are of.
      for (const end of ["-wal", "-shm", ""])
        if (existsSync(target + end)) {
          await rename(target + end, aside + end);
          await chmod(aside + end, 0o600);
        }
    } else
      for (const end of ["-wal", "-shm"])
        await rm(target + end, { force: true });
    await rename(partial, target);
    return { ...found, target, aside };
  } catch (error) {
    for (const end of ["", "-journal", "-wal", "-shm"])
      await rm(partial + end, { force: true });
    throw error;
  }
}

/** Reads a passphrase without showing it. */
function askPassphrase() {
  const { stdin, stderr } = process;
  if (!stdin.isTTY)
    return new Promise((done, fail) => {
      let text = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (data) => {
        text += data;
        if (text.length > 10000) fail(Error("The passphrase is too long."));
      });
      stdin.on("end", () => done(text.split(/\r?\n/, 1)[0]));
      stdin.on("error", fail);
    });
  return new Promise((done) => {
    stderr.write("Passphrase: ");
    const lines = createInterface({ input: stdin, terminal: true });
    lines.once("line", (line) => {
      stderr.write("\n");
      lines.close();
      done(line);
    });
    lines.once("SIGINT", () => process.exit(130));
  });
}

async function main([first, second, extra]) {
  if (!first || !second || extra)
    throw Error(
      "Use: node restore.mjs check FILE, or node restore.mjs FILE DATA_FOLDER",
    );
  const file = first === "check" ? second : first;
  if (!existsSync(file) || !statSync(file).isFile())
    throw Error(`There is no file at ${file}.`);
  const passphrase = process.env.BACKUP_PASSPHRASE || (await askPassphrase());
  if (!passphrase) throw Error("Enter the passphrase of the backup.");
  if (first === "check") {
    const { size } = await decrypt(file, passphrase);
    return `${basename(file)} is complete and the passphrase opens it. The database in it has ${size} bytes. Nothing was written.`;
  }
  const done = await restore(file, resolve(second), passphrase);
  return [
    `Restored ${done.target}`,
    `It holds projects: ${done.projects}, saved versions: ${done.versions}, media files: ${done.files}.`,
    ...(done.aside ? [`The database that was there is now ${done.aside}`] : []),
    "Everyone has to sign in again. People and their passwords, reader links, invitations and access tokens are as they were when the backup was made: look through Settings → Team, and Settings → Account for tokens, and remove what has ended since.",
    "Start the server with the WRITER_PASSWORD it had when the backup was made. With another one your writing opens as well, but two-step sign-in needs a recovery code and saved keys must be entered again.",
  ].join("\n");
}

const started = process.argv[1];
if (
  started &&
  existsSync(started) &&
  realpathSync(started) === fileURLToPath(import.meta.url)
)
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
