import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { deviceName } from "../server/device.ts";
import { guesses } from "../server/guesses.ts";
import { migrate } from "../server/migrate.ts";
import { sessions } from "../server/sessions.ts";
import {
  ownerPassword,
  secureBrowser,
  serve,
  testFolder,
  writerPassword,
} from "./serve.ts";

const DAY = 86400000;
async function started(t: { after: (fn: () => Promise<void>) => void }) {
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    remove();
  });
  return s;
}
const cookieOf = (r: Response) => r.headers.getSetCookie();
const old = (s: { db: DatabaseSync }) =>
  s.db.exec("UPDATE session_details SET created=0");

test("browsers on HTTPS get a cookie only the site itself can set", async (t) => {
  const s = await started(t);
  const signIn = (headers = {}) =>
    s.call("login", "", { password: ownerPassword }, "POST", headers);
  const [locked] = cookieOf(await signIn(secureBrowser));
  assert.match(
    locked,
    /^__Host-nw_session=[0-9a-f]{64}; Max-Age=\d+; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Strict$/,
  );
  // The Desktop Bridge and the Desktop app read the first cookie by its name,
  // and the Bridge passes on one only.
  for (const headers of [
    {},
    { "X-Forwarded-Proto": "https" },
    { "Sec-Fetch-Site": "same-origin" },
  ] as Record<string, string>[]) {
    const cookies = cookieOf(await signIn(headers));
    assert.match(cookies[0], /^nw_session=[0-9a-f]{64};.* Path=\/api;/);
    assert.equal(
      /; Secure/.test(cookies[0]),
      headers["X-Forwarded-Proto"] === "https",
    );
    if (!headers["Sec-Fetch-Site"]) assert.equal(cookies.length, 1);
  }
  const cookie = locked.split(";")[0];
  const get = (value: string) =>
    s.call("workspace", value, undefined, "GET", secureBrowser);
  assert.equal(((await (await get(cookie)).json()) as any).user.name, "owner");
  // A plain cookie planted next to it changes nothing.
  const planted = (await signIn()).headers.getSetCookie()[0].split(";")[0];
  assert.equal(await (await get(planted)).json(), null);
  const both = await get(planted + "; " + cookie);
  assert.equal(((await both.json()) as any).user.name, "owner");
  const out = await s.call("logout", cookie, {}, "POST", secureBrowser);
  assert.ok(cookieOf(out).some((c) => /^__Host-nw_session=;/.test(c)));
  assert.equal(await (await get(cookie)).json(), null);
});

test("a cookie from before the update keeps working and is replaced", async (t) => {
  const s = await started(t);
  const cookie = await s.login();
  old(s);
  const get = () =>
    s.call("workspace", cookie, undefined, "GET", secureBrowser);
  // A page sends several requests before it sees the new cookie.
  for (const r of await Promise.all([get(), get(), get()])) {
    assert.equal(((await r.json()) as any).user.name, "owner");
    const [next, gone] = cookieOf(r);
    assert.equal(next.split(";")[0], "__Host-" + cookie);
    assert.match(gone, /^nw_session=; Path=\/api; Expires=Thu, 01 Jan 1970/);
  }
  // The Bridge never sees a cookie it does not know.
  assert.deepEqual(cookieOf(await s.call("workspace", cookie)), []);
});

test("people see their devices and sign out one or all others", async (t) => {
  const s = await started(t);
  const owner = await s.login();
  await s.add(owner, "mara");
  const on = (agent: string) =>
    s.login("mara", writerPassword, "", { "User-Agent": agent });
  const phone = await on(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    ),
    laptop = await on(secureBrowser["User-Agent"]),
    bridge = await on("node");
  const list = async (cookie: string) =>
    (await s.json("sessions", cookie)).sessions as any[];
  const devices = await list(laptop);
  assert.deepEqual(devices.map((x) => [x.device, x.current]).sort(), [
    ["Desktop Bridge", false],
    ["Firefox on Linux", true],
    ["Safari on iPhone", false],
  ]);
  for (const x of devices) {
    assert.match(x.id, /^[0-9a-f]{16}$/);
    assert.ok(x.created <= Date.now() && x.used >= x.created);
  }
  const id = devices.find((x) => x.device === "Safari on iPhone").id;
  const drop = (cookie: string, path: string) =>
    s.call(path, cookie, undefined, "DELETE");
  assert.equal((await drop(owner, "sessions/" + id)).status, 404, "not theirs");
  assert.equal(await s.who(phone), "mara");
  // A stream on the device ends at once, not at the next ping.
  const stream = await s.call("changes", phone);
  const ended = stream.text();
  assert.equal((await drop(laptop, "sessions/" + id)).status, 200);
  assert.match(await ended, /open/);
  assert.equal(await s.who(phone), undefined);
  assert.equal((await drop(laptop, "sessions/" + id)).status, 404);
  assert.deepEqual(await (await drop(laptop, "sessions")).json(), {
    revoked: 1,
  });
  assert.equal(await s.who(bridge), undefined);
  assert.equal(await s.who(laptop), "mara");
  assert.equal(await s.who(owner), "owner");
  assert.equal(
    s.db.prepare("SELECT count(*) n FROM session_details").get()!.n,
    2,
    "details go with their session",
  );
});

test("a session ends after days without use, and with its account", () => {
  using db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  const all = sessions(db, "key", undefined, 14);
  const owner = { name: "owner", role: "owner" as const };
  const { token, session } = all.start(owner, "Test");
  const used = (days: number) =>
    db
      .prepare("UPDATE session_details SET used=?")
      .run(Date.now() - days * DAY);
  used(13);
  assert.ok(all.find(token));
  assert.ok(
    Number(db.prepare("SELECT used FROM session_details").get()!.used) >
      Date.now() - 60000,
    "use is written down",
  );
  used(15);
  assert.equal(all.find(token), undefined);
  assert.equal(all.valid(session), false);
  assert.deepEqual(all.list("owner", session), []);
  assert.ok(sessions(db, "key", undefined, 0).find(token), "0 turns it off");
  used(15);
  all.start(owner, "Next");
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get()!.n, 1);

  // Rights come from the account as it is now.
  db.prepare("INSERT INTO writers VALUES('mara','editor','','')").run();
  const mara = all.start({ name: "mara", role: "editor" }, "Test").token;
  db.exec("UPDATE writers SET role='viewer'");
  assert.equal(all.find(mara)?.user.role, "viewer");
  db.exec("DELETE FROM writers");
  assert.equal(all.find(mara), undefined);
});

test("a sign-in in progress does not survive a reset or removal", async (t) => {
  const s = await started(t);
  const owner = await s.login();
  await s.add(owner, "mara");
  const { users } = s.services;
  // The check of the old password is still running when the password changes.
  const pending = users.verify("mara", writerPassword);
  s.db.prepare("UPDATE writers SET salt='x'").run();
  assert.equal(await pending, null);
  await users.setPassword("mara", writerPassword);
  const removed = users.verify("mara", writerPassword);
  users.remove("mara");
  assert.equal(await removed, null);
  await s.services.owner.set("a-first-choice-of-password");
  const stale = s.services.owner.verify("a-first-choice-of-password");
  s.db
    .prepare("UPDATE settings SET value=? WHERE key='owner-password'")
    .run(JSON.stringify({ salt: "x", digest: "00" }));
  assert.equal(await stale, false);
});

test("guesses at one account are slowed without locking anyone out", async () => {
  const waits: number[] = [];
  let release: (() => void)[] = [];
  const guard = guesses(randomBytes(32).toString("hex"), (ms) => {
    waits.push(ms);
    return new Promise<void>((done) => release.push(done));
  });
  const now = Date.now();
  // The first attempts are not delayed, even at the same moment.
  for (let i = 0; i < 5; i++) assert.ok(await guard.turn("mara", "", now));
  assert.deepEqual(waits, []);
  const waiting = [1, 2, 3].map(() => guard.turn("mara", "", now));
  assert.deepEqual(waits, [500, 1500, 3500], "one after the other");
  assert.equal(await guard.turn("mara", "", now), undefined, "no more in line");
  // Another account, and a browser this account has used, are not affected.
  assert.ok(await guard.turn("ivo", "", now));
  const device = guard.remember("mara");
  const right = await guard.turn("mara", device, now);
  assert.ok(right);
  for (const forged of [
    guard.remember("ivo"),
    device.slice(0, -1) + (device.endsWith("0") ? "1" : "0"),
    "x.y",
    ".",
  ])
    assert.equal(await guard.turn("mara", forged, now), undefined, forged);
  release.forEach((done) => done());
  release = [];
  assert.ok((await Promise.all(waiting)).every(Boolean));
  // The wait has a ceiling, and the right password clears the count.
  let last: (() => void) | undefined;
  for (let i = 0; i < 12; i++) {
    const turn = guard.turn("mara", "", now + 60000 * (i + 1));
    release.forEach((done) => done());
    release = [];
    last = await turn;
  }
  assert.equal(Math.max(...waits), 5000);
  last!();
  const before = waits.length;
  assert.ok(await guard.turn("mara", "", now + 14 * 60000));
  assert.equal(waits.length, before);
  // After a quarter of an hour without attempts the count starts again.
  for (let i = 0; i < 4; i++) await guard.turn("mara", "", now + 15 * 60000);
  assert.ok(await guard.turn("mara", "", now + 31 * 60000));
  assert.equal(waits.length, before);
});

test("a strange name or a flood of names stays bounded", async () => {
  const guard = guesses("key", () => {});
  const started = performance.now();
  for (let i = 0; i < 20000; i++) await guard.turn("n" + i);
  assert.ok(performance.now() - started < 5000);
  assert.ok(await guard.turn("x".repeat(2000), "y".repeat(200)));
});

test("devices get a name people recognise", () => {
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0";
  for (const [agent, name] of [
    [
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/140.0`,
      "Edge on Windows",
    ],
    [
      `Mozilla/5.0 (Linux; Android 15) ${chrome} Mobile Safari/537.36`,
      "Chrome on Android",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
      "Safari on Mac",
    ],
    [
      `Mozilla/5.0 (X11; Linux x86_64) ${chrome} Electron/38.0 Safari/537.36`,
      "Script Orchard Desktop on Linux",
    ],
    ["node", "Desktop Bridge"],
    ["curl/8.0", "Another app"],
    ["", "Another app"],
  ])
    assert.equal(deviceName(agent), name);
});

test("a reset by the owner wins over a password change on its way", async (t) => {
  const s = await started(t);
  const owner = await s.login();
  await s.add(owner, "anna");
  const anna = await s.login("anna"),
    { users } = s.services;
  // Both start at the same time, and hers is ready later.
  const wait = users.setPassword;
  let ready = () => {};
  const held = new Promise<void>((done) => (ready = done));
  users.setPassword = async (name, password, allowed) => {
    if (allowed) await held;
    return wait(name, password, allowed);
  };
  const hers = s.call("password", anna, {
    current: writerPassword,
    password: "the password she wants",
  });
  const reset = await s.call("accounts/password", owner, {
    name: "anna",
    password: "the password from the owner",
  });
  assert.equal(reset.status, 200);
  ready();
  assert.equal((await hers).status, 401);
  assert.ok(await users.verify("anna", "the password from the owner"));
  assert.equal(await users.verify("anna", "the password she wants"), null);
});
