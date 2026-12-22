import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { totp } from "../server/factors.ts";
import { sealer } from "../server/seal.ts";
import { ownerPassword, serve, testFolder, writerPassword } from "./serve.ts";

const second = "another-throwaway-owner-password",
  chosen = "the-password-chosen-in-the-app";
const now = () => Math.floor(Date.now() / 30000);
const apiKey = "sk-test-secret-value";

/**
 * Turns the database into what 0.12.0 left behind: no workspace key, plain
 * authenticator secrets, and WRITER_PASSWORD behind the sessions and API key.
 */
function age(file: string, secrets: Record<string, Buffer>) {
  const db = new DatabaseSync(file);
  db.exec(
    "DELETE FROM settings WHERE key IN ('secret-key','secret-key-locked','owner-password'); DROP TABLE session_details; DROP TRIGGER IF EXISTS session_ended; DELETE FROM sessions; DELETE FROM factors",
  );
  const cookies: Record<string, string> = {};
  for (const [name, secret] of Object.entries(secrets)) {
    const token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(
      createHmac("sha256", ownerPassword).update(token).digest("hex"),
      name,
      name === "owner" ? "owner" : "editor",
      Date.now() + 86400000,
    );
    cookies[name] = "nw_session=" + token;
    db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
      name,
      secret,
      -1,
      "[]",
    );
  }
  db.prepare("INSERT OR REPLACE INTO settings VALUES('openai',?)").run(
    JSON.stringify({
      baseUrl: "http://127.0.0.1:9/v1",
      key: sealer(ownerPassword, "openai-api-key").seal(apiKey),
    }),
  );
  db.exec("VACUUM");
  db.close();
  return cookies;
}
const keyFile = (dir: string) => join(dir, "secret.key");
const database = (dir: string) => join(dir, "writer.sqlite");
const read = (dir: string) => readFileSync(keyFile(dir), "utf8").trim();

/** A workspace with an owner, a writer, two-step sign-in and an API key. */
async function workspace(t: { after: (fn: () => void) => void }) {
  const { dir, remove } = testFolder();
  t.after(remove);
  const s = await serve(dir);
  await s.add(await s.login(), "mara");
  await s.close();
  rmSync(keyFile(dir));
  const secrets = { owner: randomBytes(20), mara: randomBytes(20) };
  return { dir, secrets, cookies: age(database(dir), secrets) };
}
type Server = Awaited<ReturnType<typeof serve>>;
const readable = (s: Server) => {
  const { keySaved, keyUnreadable } = s.services.endpoint.describe();
  return keySaved && !keyUnreadable;
};
/** Signs in with an authenticator code no earlier sign-in used up. */
function withCode(s: Server, name: string, secret: Buffer, password: string) {
  s.db.prepare("UPDATE factors SET counter=-1 WHERE name=?").run(name);
  return s.login(name, password, totp(secret, now()));
}

test("a 0.12.0 workspace opens with its sessions, accounts, two-step sign-in and AI key", async (t) => {
  const { dir, secrets, cookies } = await workspace(t);
  assert.ok(
    readFileSync(database(dir)).includes(secrets.mara),
    "stored as plain bytes before",
  );
  let s = await serve(dir);
  assert.equal(await s.who(cookies.owner), "owner");
  assert.equal(await s.who(cookies.mara), "mara");
  assert.ok(readable(s));
  assert.match(await withCode(s, "owner", secrets.owner, ownerPassword), /=/);
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  assert.equal(await s.login("mara", writerPassword, "000000"), "403");
  await s.close();
  const key = read(dir);
  assert.match(key, /^[a-f0-9]{64}$/);
  if (process.platform !== "win32")
    assert.equal(statSync(keyFile(dir)).mode & 0o777, 0o600);
  const bytes = readFileSync(database(dir));
  for (const secret of [secrets.owner, secrets.mara, key, apiKey])
    assert.ok(!bytes.includes(secret), "no secret in the database file");
  // A normal start changes nothing.
  s = await serve(dir);
  assert.equal(read(dir), key);
  assert.equal(await s.who(cookies.owner), "owner");
  assert.ok(readable(s));
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  await s.close();
});

test("the owner chooses a password in the app and a new WRITER_PASSWORD undoes it", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  let s = await serve(dir);
  let owner = await s.login();
  const elsewhere = await s.login();
  await s.add(owner, "mara");
  const mara = await s.login("mara", writerPassword);
  s.services.endpoint.save({
    baseUrl: "http://127.0.0.1:9",
    apiKey,
  });
  const change = (current: string, password: string) =>
    s.call("password", owner, { current, password });
  assert.equal((await change("not it at all", chosen)).status, 403);
  assert.equal((await change(ownerPassword, "short")).status, 400);
  assert.deepEqual(await (await change(ownerPassword, chosen)).json(), {
    ok: true,
    revoked: 1,
  });
  assert.equal(await s.who(elsewhere), undefined);
  assert.equal(await s.who(owner), "owner");
  assert.equal(await s.login("owner", ownerPassword), "401");
  // Backups ask for the password the owner uses now.
  const copy = (password: string) => s.call("copies", owner, { password });
  assert.equal((await copy(ownerPassword)).status, 403);
  assert.equal((await copy(chosen)).status, 200);
  assert.ok(
    !JSON.stringify(s.db.prepare("SELECT value FROM settings").all()).includes(
      chosen,
    ),
  );
  await s.close();

  // The same WRITER_PASSWORD keeps the chosen one across a restart.
  s = await serve(dir);
  assert.equal(await s.who(owner), "owner");
  owner = await s.login("owner", chosen);
  assert.match(owner, /=/);
  await s.close();

  const key = read(dir);
  s = await serve(dir, { password: second });
  assert.equal(await s.who(owner), undefined, "every session ended");
  assert.equal(await s.who(mara), undefined);
  assert.equal(await s.login("owner", chosen), "401");
  assert.equal(await s.login("owner", ownerPassword), "401");
  assert.match(await s.login("owner", second), /=/);
  assert.match(await s.login("mara", writerPassword), /=/);
  assert.ok(readable(s), "the AI key survives a new WRITER_PASSWORD");
  assert.equal(read(dir), key);
  await s.close();
});

test("a backup and its WRITER_PASSWORD restore everything on another computer", async (t) => {
  const { dir, secrets, cookies } = await workspace(t);
  let s = await serve(dir);
  await backup(s.db, join(dir, "copy.sqlite"));
  await s.close();
  const other = testFolder();
  t.after(other.remove);
  copyFileSync(join(dir, "copy.sqlite"), database(other.dir));
  s = await serve(other.dir);
  assert.equal(read(other.dir), read(dir), "the key came from the backup");
  assert.equal(await s.who(cookies.mara), "mara");
  assert.ok(readable(s));
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  await s.close();

  // Restored over a workspace that has a key of its own: the database wins.
  writeFileSync(keyFile(other.dir), randomBytes(32).toString("hex"));
  s = await serve(other.dir);
  assert.equal(read(other.dir), read(dir));
  assert.ok(readable(s));
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  await s.close();

  // A damaged key file is set aside, not trusted or lost.
  writeFileSync(keyFile(other.dir), "half a k");
  s = await serve(other.dir);
  assert.equal(read(other.dir), read(dir));
  assert.ok(
    readdirSync(other.dir).some((f) => f.startsWith("secret.key.damaged-")),
  );
  await s.close();
});

for (const own of [false, true])
  test(
    "a backup opened with another WRITER_PASSWORD keeps the writing and names a way back" +
      (own ? ", over an existing key" : ""),
    async (t) => {
      const { dir, secrets, cookies } = await workspace(t);
      let s = await serve(dir);
      s.db
        .prepare("UPDATE factors SET codes=? WHERE name='owner'")
        // sha256 of "recovery-code"
        .run(
          JSON.stringify([
            (await import("node:crypto"))
              .createHash("sha256")
              .update("recovery-code")
              .digest("hex"),
          ]),
        );
      await s.services.owner.set(chosen);
      await s.close();
      if (own) writeFileSync(keyFile(dir), randomBytes(32).toString("hex"));
      else rmSync(keyFile(dir));
      s = await serve(dir, { password: second });
      assert.equal(await s.who(cookies.owner), undefined);
      assert.ok(!readable(s));
      // Codes from the authenticator cannot be checked, and that is not a guess.
      const refused = await s.call("login", "", {
        name: "mara",
        password: writerPassword,
        code: totp(secrets.mara, now()),
      });
      assert.equal(refused.status, 403);
      assert.match(((await refused.json()) as any).error, /recovery code/);
      assert.equal(s.db.prepare("SELECT count(*) n FROM lockouts").get()!.n, 0);
      const owner = await s.login("owner", second, "recovery-code");
      assert.match(owner, /=/);
      assert.equal(typeof (await s.json("workspace", owner)).rev, "number");
      await s.close();

      // Starting once with the password of the backup makes both readable.
      s = await serve(dir, { password: ownerPassword });
      assert.ok(readable(s));
      assert.match(
        await withCode(s, "mara", secrets.mara, writerPassword),
        /=/,
      );
      await s.close();
      s = await serve(dir, { password: second });
      assert.ok(readable(s));
      assert.match(await withCode(s, "owner", secrets.owner, second), /=/);
      assert.equal(
        s.db
          .prepare("SELECT 1 FROM settings WHERE key='secret-key-locked'")
          .get(),
        undefined,
      );
      await s.close();
    },
  );

test("a 0.12.0 backup restored next to an existing key uses that key", async (t) => {
  const { dir, secrets, cookies } = await workspace(t);
  // The server stopped between writing the key and the database, or an older
  // backup was put back.
  const key = randomBytes(32).toString("hex");
  writeFileSync(keyFile(dir), key + "\n");
  const s = await serve(dir);
  assert.equal(read(dir), key);
  assert.equal(await s.who(cookies.owner), "owner");
  assert.ok(readable(s));
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  await s.close();
});

test("an unreadable key file stops the server instead of replacing the key", async (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0)
    return t.skip("needs file permissions");
  const { dir, remove } = testFolder();
  t.after(remove);
  await (await serve(dir)).close();
  const { chmodSync } = await import("node:fs");
  chmodSync(keyFile(dir), 0);
  await assert.rejects(serve(dir), /EACCES/);
  chmodSync(keyFile(dir), 0o600);
  await (await serve(dir)).close();
  assert.ok(existsSync(keyFile(dir)));
});

test("two-step sign-in set up now is sealed for one account", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  let s = await serve(dir);
  const owner = await s.login();
  await s.add(owner, "mara");
  const mara = await s.login("mara", writerPassword);
  const bare = await s.call("factor", mara, {}, "POST", {
    "Content-Type": "text/plain",
  });
  assert.equal(bare.status, 400, "a request without JSON is refused");
  const enable = async (cookie: string, password: string) => {
    const step = async (data: object) => {
      const r = await s.call("factor", cookie, { password, ...data });
      assert.equal(r.status, 200);
      return (await r.json()) as any;
    };
    const { key } = await step({ action: "setup" });
    const bits = [...key]
      .map((c) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
          .indexOf(c)
          .toString(2)
          .padStart(5, "0"),
      )
      .join("");
    const secret = Buffer.from(
      bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)),
    );
    await step({ action: "confirm", code: totp(secret, now()) });
    return secret;
  };
  const secrets = {
    owner: await enable(owner, ownerPassword),
    mara: await enable(mara, writerPassword),
  };
  await s.close();
  const bytes = readFileSync(database(dir));
  assert.ok(!bytes.includes(secrets.owner) && !bytes.includes(secrets.mara));
  s = await serve(dir);
  assert.match(await withCode(s, "mara", secrets.mara, writerPassword), /=/);
  // Someone who can write to the database cannot pass on their own code.
  s.db.exec(
    "UPDATE factors SET secret=(SELECT secret FROM factors WHERE name='mara') WHERE name='owner'",
  );
  assert.equal(await withCode(s, "owner", secrets.mara, ownerPassword), "403");
  await s.close();
});
