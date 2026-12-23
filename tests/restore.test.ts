import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encrypt } from "../server/encrypt.ts";
import { links } from "../server/links.ts";
import { decrypt, restore } from "../server/restore.mjs";
import { sessions } from "../server/sessions.ts";
import { openStore } from "../server/storage.ts";
import { testFolder } from "./serve.ts";

const passphrase = "drei Äpfel am alten Baum";
/** Cheap keys, because these tests make many. */
const quick = { cost: 10, piece: 1024 };

test("a copy opens with its passphrase, whatever its size", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  for (const size of [0, 1, 1023, 1024, 1025, 5000]) {
    const plain = join(dir, "plain-" + size),
      sealed = plain + ".sorchbk";
    const data = randomBytes(size);
    writeFileSync(plain, data);
    const length = await encrypt(plain, sealed, passphrase, quick);
    assert.equal(length, readFileSync(sealed).length);
    const read: Buffer[] = [];
    // The same letters typed on another computer can have other bytes.
    // Spaces around it get lost on paper, or come along when it is copied.
    await decrypt(sealed, ` ${passphrase.normalize("NFD")}\n`, async (part) => {
      read.push(part);
    });
    assert.deepEqual(Buffer.concat(read), data);
    if (size > 100)
      assert.equal(readFileSync(sealed).includes(data.subarray(0, 32)), false);
  }
  // Nothing repeats between two copies of the same file.
  const plain = join(dir, "plain-5000");
  await encrypt(plain, join(dir, "again"), passphrase, quick);
  const [a, b] = ["plain-5000.sorchbk", "again"].map((name) =>
    readFileSync(join(dir, name)),
  );
  assert.notDeepEqual(a.subarray(16, 39), b.subarray(16, 39));
  assert.notDeepEqual(a.subarray(96), b.subarray(96));
});

test("a wrong passphrase, a cut file and a changed byte leave everything as it was", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  const plain = join(dir, "plain.sqlite"),
    sealed = join(dir, "copy.sorchbk"),
    folder = join(dir, "data");
  openStore(plain).close();
  await encrypt(plain, sealed, passphrase, quick);
  mkdirSync(folder);
  openStore(join(folder, "writer.sqlite")).close();
  const good = readFileSync(sealed),
    before = readFileSync(join(folder, "writer.sqlite"));
  const bad = join(dir, "bad.sorchbk");
  async function refused(data: Buffer, message: RegExp, secret = passphrase) {
    writeFileSync(bad, data);
    await assert.rejects(restore(bad, folder, secret), { message });
    assert.deepEqual(readdirSync(folder), ["writer.sqlite"]);
    assert.deepEqual(readFileSync(join(folder, "writer.sqlite")), before);
  }
  await refused(good, /^The passphrase is wrong\.$/, passphrase + "x");
  await refused(good, /passphrase is wrong/, "");
  for (const length of [0, 5])
    await refused(good.subarray(0, length), /not an encrypted backup/);
  await refused(good.subarray(0, 60), /cut off/);
  for (const length of [96, 500, 96 + 1040, good.length - 1])
    await refused(
      good.subarray(0, length),
      /^The file is cut off: \d+ of \d+ bytes are missing\. Fetch it again\.$/,
    );
  await refused(Buffer.concat([good, Buffer.from("x")]), /more data/);
  await refused(Buffer.from("SQLite format 3\0 and so on"), /not an encrypted/);
  const change = (at: number) => {
    const data = Buffer.from(good);
    data[at] ^= 1;
    return data;
  };
  for (const at of [8, 12, 20, 35, 47, 50, 70, 95])
    await refused(change(at), /start of the file is damaged/);
  for (const at of [96, 1500, good.length - 1, good.length - 20])
    await refused(
      change(at),
      /^The file was changed or damaged between byte \d+ and \d+\./,
    );
  // Whole pieces in another order.
  const swapped = Buffer.from(good),
    piece = 1024 + 16;
  good.copy(swapped, 96, 96 + piece, 96 + 2 * piece);
  good.copy(swapped, 96 + piece, 96, 96 + piece);
  await refused(swapped, /changed or damaged between byte 96 /);
  // A piece from another copy with the same passphrase.
  await encrypt(plain, join(dir, "other"), passphrase, quick);
  const mixed = Buffer.from(good);
  readFileSync(join(dir, "other")).copy(mixed, 96, 96, 96 + piece);
  await refused(mixed, /changed or damaged/);
  // Encrypted well, but not a workspace.
  writeFileSync(plain + ".txt", randomBytes(9000));
  await encrypt(plain + ".txt", join(dir, "text"), passphrase, quick);
  await refused(readFileSync(join(dir, "text")), /can’t be read/);
  // The file itself is fine.
  writeFileSync(bad, good);
  const done = await restore(bad, folder, passphrase);
  assert.deepEqual(readFileSync(done.target), readFileSync(plain));
  // Nothing else stays behind, and only the owner of the files reads them.
  assert.deepEqual(
    readdirSync(dirname(done.aside!))
      .filter((name) => name.startsWith("writer.sqlite"))
      .toSorted(),
    ["writer.sqlite", basename(done.aside!)],
  );
  if (process.platform !== "win32")
    for (const file of [done.target, done.aside!])
      assert.equal(statSync(file).mode & 0o777, 0o600);
  const aside = new DatabaseSync(done.aside!, { readOnly: true });
  assert.equal(aside.prepare("SELECT count(*) AS n FROM books").get()!.n, 1);
  aside.close();
});

test("nobody is signed in after a restore, and the rest is as it was", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  const plain = join(dir, "plain.sqlite"),
    sealed = join(dir, "copy.sorchbk");
  const store = openStore(plain);
  const signedIn = sessions(store.db, "key"),
    readers = links(store.db);
  signedIn.start({ name: "owner", role: "owner" }, "Firefox on Linux");
  const { token } = (await readers.create({
    book: "main",
    creator: "owner",
    name: "Mara",
    role: "viewer",
    days: 30,
  }))!;
  readers.enter(readers.byToken(token)!, "Mara");
  store.close();
  const count = (file: string) => {
    using db = new DatabaseSync(file, { readOnly: true });
    return [
      "sessions",
      "session_details",
      "reader_visits",
      "reader_links",
      "revisions",
    ].map((table) =>
      Number(db.prepare("SELECT count(*) AS n FROM " + table).get()!.n),
    );
  };
  assert.deepEqual(count(plain), [1, 1, 1, 1, 1]);
  await encrypt(plain, sealed, passphrase, quick);
  const { target } = await restore(sealed, join(dir, "data"), passphrase);
  assert.deepEqual(readdirSync(dirname(target)), ["writer.sqlite"]);
  assert.deepEqual(count(target), [0, 0, 0, 1, 1]);
});

test("a running server is never replaced", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  const plain = join(dir, "plain.sqlite"),
    sealed = join(dir, "copy.sorchbk"),
    file = join(dir, "writer.sqlite");
  openStore(plain).close();
  await encrypt(plain, sealed, passphrase, quick);
  const store = openStore(file);
  await assert.rejects(restore(sealed, dir, passphrase), {
    message:
      "The server is still running with this folder. Stop it first, then try again.",
  });
  assert.equal(existsSync(file + ".restoring"), false);
  store.db.exec("CREATE TABLE still_here(a)");
  store.close();
  // After a crash, changes that were not folded in are set aside as well.
  const crashed = new DatabaseSync(file);
  crashed.exec("PRAGMA journal_mode=WAL; INSERT INTO still_here VALUES(7)");
  for (const end of ["", "-wal"]) copyFileSync(file + end, plain + ".c" + end);
  crashed.close();
  for (const end of ["", "-wal"]) copyFileSync(plain + ".c" + end, file + end);
  const { aside } = await restore(sealed, dir, passphrase);
  const kept = new DatabaseSync(aside!);
  assert.equal(kept.prepare("SELECT a FROM still_here").get()!.a, 7);
  kept.close();
  // A database that is damaged beyond opening is a reason to restore.
  writeFileSync(file, "no database at all, but long enough to look at");
  const again = await restore(sealed, dir, passphrase);
  assert.match(readFileSync(again.aside!, "utf8"), /^no database/);
});

test("the command works alone, in another folder, without the app", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  const plain = join(dir, "plain.sqlite"),
    sealed = join(dir, "copy.sorchbk"),
    command = join(dir, "tool", "restore.mjs");
  openStore(plain).close();
  await encrypt(plain, sealed, passphrase, quick);
  mkdirSync(join(dir, "tool"));
  copyFileSync("server/restore.mjs", command);
  const run = (args: string[], env = {}, typed = "") =>
    spawnSync(process.execPath, [command, ...args], {
      cwd: dir,
      env: { PATH: process.env.PATH, ...env },
      input: typed,
      encoding: "utf8",
    });
  const secret = { BACKUP_PASSPHRASE: passphrase };
  const checked = run(["check", sealed], secret);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /is complete and the passphrase opens it/);
  assert.match(checked.stdout, /Nothing was written/);
  assert.equal(existsSync(join(dir, "check")), false);

  const wrong = run(["check", sealed], {}, "something else\n");
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stderr, "The passphrase is wrong.\n");
  assert.equal(
    run(["check", sealed]).stderr,
    "Enter the passphrase of the backup.\n",
  );
  assert.match(run([]).stderr, /^Use: node restore\.mjs check FILE/);
  assert.match(run([sealed, "a", "b"], secret).stderr, /^Use:/);
  assert.match(run(["check", "missing"], secret).stderr, /There is no file at/);
  assert.match(run([sealed, plain], secret).stderr, /^Name the data folder/);

  const done = run([sealed, "new data"], {}, passphrase + "\n");
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /It holds projects: 1, saved versions: 1/);
  assert.match(done.stdout, /WRITER_PASSWORD/);
  assert.match(
    done.stdout,
    /Everyone has to sign in again\. .*reader links, invitations and access tokens/,
  );
  assert.doesNotMatch(done.stdout + done.stderr, /Äpfel/);
  assert.deepEqual(
    readFileSync(join(dir, "new data", "writer.sqlite")),
    readFileSync(plain),
  );
});
