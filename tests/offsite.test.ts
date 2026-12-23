import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scheduledBackup } from "../server/accounts.ts";
import { outbound } from "../server/outbound.ts";
import { s3, sign } from "../server/s3.ts";
import { missingFiles } from "../server/verification.ts";
import { atEnd } from "./atEnd.ts";
import { ownerPassword, serve, testFolder } from "./serve.ts";
import { davStub, davUser, s3Keys, s3Stub } from "./storage-stubs.ts";

const passphrase = "old paper under a wooden floor";
const plan = { backupPlan: { schedule: "daily", keep: 14 } } as const;
type Stub = Awaited<ReturnType<typeof s3Stub>>;
type Served = Awaited<ReturnType<typeof serve>>;

const s3Settings = (stub: Stub, more = {}) => ({
  password: ownerPassword,
  on: true,
  kind: "s3",
  url: stub.url,
  region: stub.region,
  bucket: stub.bucket,
  folder: "writing/copies",
  keyId: s3Keys.keyId,
  secret: s3Keys.secret,
  passphrase,
  allowPrivate: true,
  keep: 3,
  ...more,
});
/** Waits for the copy that is being sent. */
async function settled(s: Served, owner: string) {
  for (let i = 0; i < 400; i++) {
    const status = await s.json("server/offsite", owner);
    if (!status.running) return status;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw Error("Sending did not end");
}
async function sendNow(s: Served, owner: string) {
  const r = await s.call("server/offsite/send", owner, {});
  assert.equal(r.status, 202, await r.text());
  return settled(s, owner);
}
/** The command as somebody types it. */
async function command(args: string[], secret: string) {
  const child = spawn(process.execPath, ["server/restore.mjs", ...args], {
    env: { ...process.env, BACKUP_PASSPHRASE: secret },
  });
  let out = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => (out += data));
  const [status] = await once(child, "close");
  return { status, out };
}

// The examples that Amazon publishes for Signature Version 4 and S3.
test("requests are signed as the documentation of S3 shows", () => {
  const keys = {
    region: "us-east-1",
    keyId: "AKIAIOSFODNN7EXAMPLE",
    secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  };
  const nothing =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const signature = (request: Partial<Parameters<typeof sign>[0]>) =>
    sign(
      {
        method: "GET",
        host: "examplebucket.s3.amazonaws.com",
        path: "/",
        hash: nothing,
        ...request,
      },
      keys,
      new Date("2013-05-24T00:00:00Z"),
    ).authorization.split("Signature=")[1];
  assert.equal(
    signature({ path: "/test.txt", headers: { Range: "bytes=0-9" } }),
    "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  );
  assert.equal(
    signature({
      method: "PUT",
      path: "/test$file.text",
      hash: "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
      headers: {
        Date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
    }),
    "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  );
  assert.equal(
    signature({ query: { lifecycle: "" } }),
    "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
  );
  assert.equal(
    signature({ query: { "max-keys": "2", prefix: "J" } }),
    "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
  );
});

for (const kind of ["S3", "WebDAV"] as const)
  test(`a workspace sent to ${kind} storage comes back whole`, async (t) => {
    const { dir, remove } = testFolder();
    atEnd(t, remove);
    const bucket = await s3Stub(),
      dav = await davStub();
    atEnd(t, () => Promise.all([bucket.close(), dav.close()]));
    const s = await serve(join(dir, "first"), plan);
    let open = true;
    atEnd(t, async () => {
      if (open) await s.close();
    });
    // Two projects with history, a picture, a second person and an old draft.
    const owner = await s.login();
    await s.add(owner, "anna");
    const picture = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      randomBytes(700000),
    ]);
    const uploaded = await fetch(s.base + "/api/media?title=Map", {
      method: "POST",
      headers: {
        cookie: owner,
        "X-Writer": "1",
        "Content-Type": "application/octet-stream",
      },
      body: picture,
    });
    const { id: media } = (await uploaded.json()) as { id: string };
    const project = structuredClone(s.store.head("main")!.project);
    for (const body of ["First words", "Second words", "Third words, ένα"]) {
      project.acts[0].chapters[0].scenes[0].body = `<p>${body}</p>`;
      const { rev } = s.store.head("main")!;
      s.store.save(
        rev,
        project,
        "Draft",
        "main",
        "anna",
        undefined,
        true,
        true,
      );
    }
    s.store.create("Second book");
    const books = s.store.books();
    assert.equal(books.length, 2);

    const settings =
      kind === "S3"
        ? s3Settings(bucket)
        : s3Settings(bucket, {
            kind: "webdav",
            url: dav.url + "/dav/My copies/",
            user: davUser.user,
            secret: davUser.password,
          });
    const saved = await s.call("server/offsite", owner, settings, "PUT");
    assert.equal(saved.status, 200, await saved.clone().text());
    const tested = await s.call("server/offsite/test", owner, {});
    assert.equal(tested.status, 200, await tested.text());
    const status = await sendNow(s, owner);
    assert.equal(status.failed, undefined);
    assert.equal(status.warning, undefined);
    assert.equal(status.copies, 1);

    const { files } = kind === "S3" ? bucket : dav;
    assert.equal(files.size, 1);
    const [[name, sent]] = files;
    assert.match(
      name,
      kind === "S3"
        ? /^writing\/copies\/script-orchard-[0-9a-f]{8}-\d{8}T\d{6}Z\.sorchbk$/
        : /^\/dav\/My copies\/script-orchard-[0-9a-f]{8}-\d{8}T\d{6}Z\.sorchbk$/,
    );
    assert.equal(sent.length, status.sent.size);
    for (const plain of ["SQLite", "Third words", "anna", "Second book"])
      assert.equal(sent.includes(plain), false, plain);
    const rows = (db: Served["db"]) =>
      ["books", "revisions", "media", "writers", "project_access"].map(
        (table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
      );
    const before = rows(s.db),
      history = await s.json("history", owner);
    assert.ok(before[1].length >= 5);
    await s.close();
    open = false;

    // Another computer: only the fetched file, the command and the passphrase.
    const fetched = join(dir, "fetched.sorchbk"),
      target = join(dir, "second");
    writeFileSync(fetched, sent);
    mkdirSync(target);
    const wrong = await command([fetched, target], passphrase + "?");
    assert.deepEqual(wrong, { status: 1, out: "The passphrase is wrong.\n" });
    assert.deepEqual(readdirSync(target), []);
    const done = await command([fetched, target], passphrase);
    assert.equal(done.status, 0, done.out);
    assert.match(
      done.out,
      /It holds projects: 2, saved versions: \d+, media files: 1/,
    );

    const again = await serve(target, plan);
    atEnd(t, again.close);
    assert.deepEqual(rows(again.db), before);
    const cookie = await again.login();
    assert.deepEqual(await again.json("history", cookie), history);
    const { project: shown } = await again.json("workspace", cookie);
    assert.match(shown.acts[0].chapters[0].scenes[0].body, /Third words, ένα/);
    const image = await again.call("media/" + media, cookie);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), picture);
    // The copy must not send anything until its owner says so.
    const paused = await again.json("server/offsite", cookie);
    assert.equal(paused.settings.paused, true);
    assert.equal(paused.secret, "saved");
    assert.equal((await again.json("notices", cookie)).offsite, "paused");
    await scheduledBackup(again.db, join(target, "backups"));
    again.services.backupDone(true);
    await again.services.background.run("offsite");
    assert.equal(files.size, 1);
  });

test("copies follow the daily backup and old ones of this workspace go", async (t) => {
  const { dir, remove } = testFolder();
  const bucket = await s3Stub();
  const s = await serve(dir, plan);
  t.after(async () => {
    await s.close();
    await bucket.close();
    remove();
  });
  const owner = await s.login(),
    backups = join(dir, "backups");
  const strangers = [
    "writing/copies/holiday.jpg",
    "writing/copies/script-orchard-00000000-20200101T000000Z.sorchbk",
    "writing/copies/deeper/script-orchard.sorchbk",
    "writing/other.txt",
  ];
  for (const name of strangers) bucket.files.set(name, Buffer.from("mine"));
  const mine = () =>
    [...bucket.files.keys()].filter((name) => !strangers.includes(name));
  await s.call("server/offsite", owner, s3Settings(bucket, { keep: 2 }), "PUT");
  await settled(s, owner);
  // There is no daily backup yet.
  assert.equal(mine().length, 0);

  const { offsite } = s.services,
    never = new AbortController().signal;
  const seen: string[] = [];
  for (const [i, date] of [
    "2026-01-01",
    "2026-01-02",
    "2026-01-03",
  ].entries()) {
    await scheduledBackup(s.db, backups, new Date(date));
    await offsite.due(never, Date.now());
    // The next check finds nothing new to send.
    await offsite.due(never, Date.now());
    assert.equal(offsite.status().failed, undefined);
    assert.equal(mine().length, Math.min(i + 1, 2));
    seen.push(offsite.status().sent!.name);
    // Names are exact to the second.
    await new Promise((done) => setTimeout(done, 1050));
  }
  assert.deepEqual(
    mine().sort(),
    seen.slice(1).map((name) => "writing/copies/" + name),
  );
  for (const name of strangers) assert.ok(bucket.files.has(name), name);
  assert.deepEqual(
    readdirSync(backups).filter((name) => name.startsWith(".")),
    [],
  );

  // Copies from a clock that was ahead are the first to go, not the new one.
  const future = [2098, 2099].map((year) =>
    ("writing/copies/" + seen[2]).replace(/-\d+T/, `-${year}0101T`),
  );
  for (const name of future) bucket.files.set(name, Buffer.from("old"));
  await sendNow(s, owner);
  const sent = "writing/copies/" + offsite.status().sent!.name;
  assert.deepEqual(mine().sort(), ["writing/copies/" + seen[2], sent]);
  await new Promise((done) => setTimeout(done, 1050));

  // A list that can't be right deletes nothing.
  bucket.fault = (line) =>
    line.startsWith("GET") && line.includes("list-type") ? 403 : undefined;
  const status = await sendNow(s, owner);
  assert.equal(status.failed, undefined);
  assert.match(
    status.warning,
    /^Older copies could not be removed\. The storage refused/,
  );
  assert.equal(mine().length, 3);
  bucket.fault = () => undefined;
  assert.equal((await sendNow(s, owner)).warning, undefined);
  assert.equal(mine().length, 2);

  // A picture that is missing keeps nothing else from being sent.
  const { store } = s.services,
    { rev, project } = store.load()!;
  project.publishing = { cover: "media:0123456789abcdef" } as never;
  assert.ok(store.save(rev, project, "Edit"));
  assert.equal(missingFiles(store)[0].items[0].kind, "cover");
  assert.equal((await sendNow(s, owner)).failed, undefined);
});

test("failures are said clearly, tried again and leave nothing behind", async (t) => {
  const { dir, remove } = testFolder();
  const bucket = await s3Stub(),
    dav = await davStub();
  const s = await serve(dir, plan);
  t.after(async () => {
    await s.close();
    await bucket.close();
    await dav.close();
    remove();
  });
  const owner = await s.login();
  const put = (more: object) =>
    s.call("server/offsite", owner, s3Settings(bucket, more), "PUT");
  const outcome = async (more: object) => {
    const saved = await put({ on: false, ...more });
    assert.equal(saved.status, 200, await saved.clone().text());
    const r = await s.call("server/offsite/test", owner, {});
    return r.ok ? "ok" : ((await r.json()) as { error: string }).error;
  };
  assert.equal(await outcome({}), "ok");
  assert.match(await outcome({ secret: "wrong" }), /refused the secret key/);
  assert.match(
    await outcome({ keyId: "SOMEBODY" }),
    /doesn’t know this access key/,
  );
  assert.match(
    await outcome({ bucket: "nothing-here" }),
    /no bucket with this name/,
  );
  assert.match(await outcome({ region: "test-2" }), /in another region/);
  const webdav = {
    kind: "webdav",
    url: dav.url + "/dav",
    user: davUser.user,
    secret: davUser.password,
  };
  assert.equal(await outcome(webdav), "ok");
  assert.match(
    await outcome({ ...webdav, secret: "wrong" }),
    /refused the user name or password/,
  );
  assert.match(
    await outcome({ ...webdav, url: dav.url + "/dav/not/there" }),
    /no such folder/,
  );
  // A redirect is not followed, because it could lead anywhere.
  dav.fault = () => 302;
  assert.match(await outcome(webdav), /points to another address/);
  dav.fault = () => undefined;
  assert.equal(bucket.files.size + dav.files.size, 0);

  // The connection ends in the middle of the daily copy.
  await scheduledBackup(s.db, join(dir, "backups"));
  dav.fault = (line) => (line.startsWith("PUT") ? "cut" : undefined);
  await put(webdav);
  const { offsite } = s.services,
    never = new AbortController().signal,
    now = Date.now();
  await settled(s, owner);
  const { failed } = offsite.status();
  assert.match(failed!.error, /ended the connection too early/);
  assert.equal(dav.files.size, 0);
  assert.deepEqual((await s.json("notices", owner)).offsite, failed);
  const requests = dav.requests.length;
  await offsite.due(never, now + 60000);
  assert.equal(dav.requests.length, requests);
  await offsite.due(never, now + 3700000);
  assert.ok(dav.requests.length > requests);
  assert.equal(offsite.status().failed!.since, failed!.since);
  // One entry for the owner, however often it was tried.
  const log = (await s.json("audit?show=account", owner)) as any[];
  assert.equal(
    log.filter((x) => x.detail.startsWith("Off-site copy failed")).length,
    1,
  );
  dav.fault = () => undefined;
  await offsite.due(never, now + 2 * 3700000);
  assert.equal(offsite.status().failed, undefined);
  assert.equal(dav.files.size, 1);
  assert.equal((await s.json("notices", owner)).offsite, undefined);
  assert.deepEqual(
    readdirSync(join(dir, "backups")).filter((name) => name.startsWith(".")),
    [],
  );
});

test("large copies go in parts, which are repeated or taken back", async (t) => {
  const { dir, remove } = testFolder();
  const bucket = await s3Stub();
  t.after(async () => {
    await bucket.close();
    remove();
  });
  const file = join(dir, "large"),
    data = randomBytes(1000000),
    never = new AbortController().signal;
  writeFileSync(file, data);
  const settings = {
    ...s3Settings(bucket),
    endpoint: bucket.url,
    pathStyle: true,
  };
  const place = s3(settings, outbound(), { part: 300000, pause: 1 });
  let faults: ("cut" | 500)[] = ["cut", 500];
  bucket.fault = (line) =>
    line.includes("partNumber=2") ? faults.shift() : undefined;
  await place.put("large name (1).bin", file, never);
  assert.deepEqual(bucket.files.get("writing/copies/large name (1).bin"), data);
  assert.equal(bucket.requests.filter((x) => /partNumber=2/.test(x)).length, 3);
  assert.equal(bucket.requests.filter((x) => /partNumber=4/.test(x)).length, 1);

  faults = ["cut", "cut", "cut"];
  await assert.rejects(place.put("lost", file, never), /too early/);
  assert.equal(bucket.files.size, 1);
  assert.equal(bucket.uploads.size, 0);
  // The bucket as part of the host name, looked up like any other name.
  const names: string[] = [];
  const web = outbound(async (name) => {
    names.push(name);
    return [{ address: "127.0.0.1", family: 4 }];
  });
  const other = s3(
    {
      ...settings,
      pathStyle: false,
      endpoint: bucket.url.replace("127.0.0.1", "storage.example"),
    },
    web,
  );
  await other.put("small", join(dir, "large"), never);
  assert.deepEqual([...new Set(names)], ["copies.storage.example"]);
  const found = await other.list(never);
  assert.deepEqual([...found.keys()].sort(), ["large name (1).bin", "small"]);
});

test("the settings keep secrets, and only the owner's password changes them", async (t) => {
  const { dir, remove } = testFolder();
  const bucket = await s3Stub();
  const s = await serve(dir, plan);
  t.after(async () => {
    await s.close();
    await bucket.close();
    remove();
  });
  const owner = await s.login();
  await s.add(owner, "anna");
  const anna = await s.login("anna", "a-throwaway-writer-password");
  const put = async (more: object, cookie = owner) => {
    const r = await s.call(
      "server/offsite",
      cookie,
      s3Settings(bucket, more),
      "PUT",
    );
    const reply = await r.text();
    for (const secret of [s3Keys.secret, passphrase, "a new secret"])
      assert.equal(reply.includes(secret), false);
    return r.ok ? "ok" : (JSON.parse(reply).error as string);
  };
  assert.match(await put({}, anna), /Only the workspace owner/);
  assert.equal((await s.call("server/offsite", anna)).status, 403);
  assert.equal((await s.call("server/offsite/send", anna, {})).status, 403);
  assert.match(await put({ password: "guess" }), /Check the owner password/);
  assert.match(
    await put({ passphrase: "too short" }),
    /at least 16 characters/,
  );
  assert.match(await put({ passphrase: undefined }), /Choose a passphrase/);
  assert.match(await put({ secret: undefined }), /secret access key/);
  assert.match(await put({ bucket: "../x" }), /name of the bucket/);
  assert.match(await put({ folder: "a/../b" }), /for the folder/);
  assert.match(await put({ url: "ftp://x" }), /http or https/);
  assert.match(await put({ url: "https://a:b@x" }), /without a user name/);
  assert.match(await put({ keep: 0 }), /between 1 and 365/);
  assert.match(await put({ kind: "webdav", user: "a:b" }), /user name/);
  assert.equal((await s.json("server/offsite", owner)).settings, undefined);

  assert.equal(await put({}), "ok");
  // Later changes don't need the secrets again, unless they go elsewhere.
  assert.equal(await put({ secret: "", passphrase: "", keep: 9 }), "ok");
  assert.match(
    await put({ secret: undefined, url: "https://storage.example" }),
    /not sent to another address/,
  );
  assert.match(
    await put({ secret: undefined, kind: "webdav", user: "me" }),
    /not sent to another address/,
  );
  const { settings } = await s.json("server/offsite", owner);
  assert.equal(settings.url, bucket.url);

  // Without the switch, nothing on a private network is contacted.
  assert.equal(await put({ allowPrivate: false, on: false }), "ok");
  const count = bucket.requests.length;
  const refused = await s.call("server/offsite/test", owner, {});
  assert.equal(refused.status, 502);
  assert.match(((await refused.json()) as any).error, /on a private network/);
  assert.equal(bucket.requests.length, count);

  // Nowhere in the database, whichever table.
  s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const file = readFileSync(join(dir, "writer.sqlite"));
  for (const secret of [s3Keys.secret, passphrase])
    assert.equal(file.includes(secret), false);
  const everything = JSON.stringify([
    await s.json("audit?show=account", owner),
    await s.json("server", owner),
    await s.json("notices", owner),
  ]);
  assert.match(everything, /Off-site backups/);
  assert.doesNotMatch(everything, /throwaway\/secret|wooden floor/);

  const gone = await s.call(
    "server/offsite",
    owner,
    { password: ownerPassword },
    "DELETE",
  );
  assert.equal(gone.status, 200);
  assert.equal(
    s.db
      .prepare(
        "SELECT count(*) AS n FROM settings WHERE key LIKE 'secret:%' OR key LIKE 'offsite%'",
      )
      .get()!.n,
    0,
  );
});
