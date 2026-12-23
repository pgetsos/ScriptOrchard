import test from "node:test";
import assert from "node:assert/strict";
import type { Request } from "express";
import { totp } from "../server/factors.ts";
import { challenges, siteOf } from "../server/passkeys.ts";
import { device } from "./passkey-device.ts";
import { ownerPassword, serve, testFolder, writerPassword } from "./serve.ts";

const publicUrl = "https://write.example.com";
/** What a proxy for that address adds. */
const https = { "X-Forwarded-Proto": "https" };
type Test = { after: (fn: () => Promise<void>) => void };
async function started(t: Test, { on = true } = {}) {
  const { dir, remove } = testFolder();
  const s = await serve(dir, { publicUrl });
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login();
  if (on) await s.call("server/features", owner, { passkeys: true }, "PUT");
  const post = async (path: string, cookie: string, data: unknown = {}) => {
    const r = await s.call(path, cookie, data, "POST", https);
    return { status: r.status, body: (await r.json()) as any, r };
  };
  /** Adds a passkey to the account behind a cookie. */
  async function add(cookie: string, password: string, key = device()) {
    const asked = await post("passkeys/options", cookie, { password });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    const passkey = key.create(asked.body, publicUrl);
    const made = await post("passkeys", cookie, { passkey, label: "Phone" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return key;
  }
  const ask = async () => (await post("login/passkey/options", "")).body;
  /** Signs in with a passkey alone and returns the name, or the refusal. */
  async function enter(answer: unknown) {
    const { r, body } = await post("login/passkey", "", answer);
    return r.ok
      ? s.who(r.headers.getSetCookie()[0].split(";")[0])
      : (body.error as string);
  }
  return { ...s, owner, post, add, ask, enter };
}
const log = (s: Awaited<ReturnType<typeof started>>) =>
  s.json("audit?show=account", s.owner) as Promise<
    { action: string; detail: string }[]
  >;

test("a passkey signs in without a name or a password, once per question", async (t) => {
  const s = await started(t);
  await s.add(s.owner, ownerPassword);
  await s.add(s.owner, ownerPassword);
  await s.call("accounts", s.owner, {
    name: "anna",
    role: "editor",
    password: writerPassword,
  });
  const anna = await s.login("anna", writerPassword);
  const key = await s.add(anna, writerPassword);
  const asked = await s.ask();
  assert.equal(asked.rpId, "write.example.com");
  assert.equal(asked.userVerification, "required");
  // Nothing tells a stranger which passkeys exist.
  assert.deepEqual(asked.allowCredentials ?? [], []);
  const answer = key.get(asked, publicUrl);
  assert.equal(await s.enter(answer), "anna");
  assert.match(String(await s.enter(answer)), /took too long/);
  assert.equal(await s.enter(key.get(await s.ask(), publicUrl)), "anna");
  // The passkey names the account, so a different handle is refused.
  const other = key.get(await s.ask(), publicUrl, { user: "c29tZW9uZQ" });
  assert.match(String(await s.enter(other)), /not known here/);
  const [entry] = (await log(s)).filter((x) => x.action === "Sign in");
  assert.equal(entry.detail, "editor · passkey Phone");
  const { keys } = await s.json("passkeys", anna);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].alone, true);
  assert.ok(keys[0].used > Date.now() - 10000);
  // Removed with the account, also for a later one of the same name.
  await s.call("accounts", s.owner, { name: "anna", remove: true });
  assert.match(
    String(await s.enter(key.get(await s.ask(), publicUrl))),
    /not known here/,
  );
  assert.equal(
    s.db.prepare("SELECT count(*) AS n FROM passkeys WHERE name='anna'").get()!
      .n,
    0,
  );
});

test("another address, a missing check of the person and a copied key are refused", async (t) => {
  const s = await started(t);
  const key = await s.add(s.owner, ownerPassword);
  const refused = async (
    origin: string,
    options: Parameters<typeof key.get>[2],
  ) => String(await s.enter(key.get(await s.ask(), origin, options)));
  const wrong = /could not be checked/;
  assert.match(
    await refused("https://write.example.com.evil.example", {}),
    wrong,
  );
  assert.match(await refused("http://write.example.com", {}), wrong);
  assert.match(await refused(publicUrl, { site: "evil.example" }), wrong);
  assert.match(await refused(publicUrl, { checked: false }), wrong);
  assert.equal(await refused(publicUrl, { count: 5 }), "owner");
  assert.equal(await refused(publicUrl, { count: 6 }), "owner");
  for (const count of [6, 3, 0])
    assert.match(await refused(publicUrl, { count }), /may have been copied/);
  assert.equal(await refused(publicUrl, { count: 7 }), "owner");
  assert.equal(
    (await log(s)).filter((x) => x.action === "Passkey refused").length,
    3,
  );
  // Another key can't answer for this one.
  const forged = { ...device().get(await s.ask(), publicUrl), id: key.id };
  assert.match(String(await s.enter({ ...forged, rawId: key.id })), wrong);
  for (const nonsense of [{}, { id: 1 }, { ...forged, response: null }])
    assert.match(String(await s.enter(nonsense)), /not known here/);
});

test("nothing works until the owner turns passkeys on", async (t) => {
  const s = await started(t, { on: false });
  assert.deepEqual(await s.json("login/passkey", ""), {});
  assert.equal((await s.json("passkeys", s.owner)).on, false);
  for (const [path, cookie] of [
    ["login/passkey/options", ""],
    ["login/passkey", ""],
    ["passkeys/options", s.owner],
    ["passkeys", s.owner],
  ])
    assert.equal((await s.post(path, cookie)).status, 403, path);
  await s.call("server/features", s.owner, { passkeys: true }, "PUT");
  const key = await s.add(s.owner, ownerPassword);
  assert.equal((await s.json("login/passkey", "")).site, "write.example.com");
  await s.call("server/features", s.owner, { passkeys: false }, "PUT");
  assert.deepEqual(await s.json("login/passkey", ""), {});
  assert.equal((await s.post("login/passkey", "", key)).status, 403);
  // Writers can't change it.
  await s.call("accounts", s.owner, {
    name: "anna",
    role: "editor",
    password: writerPassword,
  });
  const anna = await s.login("anna", writerPassword);
  const r = await s.call("server/features", anna, { passkeys: true }, "PUT");
  assert.equal(r.status, 403);
});

test("adding a passkey asks for the password and stays with its session", async (t) => {
  const s = await started(t);
  const wrong = await s.post("passkeys/options", s.owner, { password: "no" });
  assert.equal(wrong.status, 403);
  const second = await s.login();
  const { body } = await s.post("passkeys/options", s.owner, {
    password: ownerPassword,
  });
  const passkey = device().create(body, publicUrl);
  assert.equal((await s.post("passkeys", second, { passkey })).status, 400);
  // The attempt has used up the question.
  assert.equal((await s.post("passkeys", s.owner, { passkey })).status, 400);
  assert.deepEqual((await s.json("passkeys", s.owner)).keys, []);
});

test("a passkey takes the place of the code after the password", async (t) => {
  const s = await started(t);
  const setup = await s.post("factor", s.owner, {
    action: "setup",
    password: ownerPassword,
  });
  const secret = Buffer.from(
    [...(setup.body.key as string)]
      .map((c) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
          .indexOf(c)
          .toString(2)
          .padStart(5, "0"),
      )
      .join("")
      .match(/.{8}/g)!
      .map((x) => parseInt(x, 2)),
  );
  const code = totp(secret, Math.floor(Date.now() / 30000));
  const on = await s.post("factor", s.owner, {
    action: "confirm",
    password: ownerPassword,
    code,
  });
  assert.equal(on.body.enabled, true);
  const key = await s.add(s.owner, ownerPassword);
  const login = (extra = {}, password = ownerPassword) =>
    s.post("login", "", { name: "owner", password, ...extra });
  // Somebody without the password learns nothing about passkeys.
  assert.equal(
    (await s.call("login", "", { password: "wrong" }, "POST", https)).status,
    401,
  );
  const asked = await login();
  assert.equal(asked.status, 403);
  assert.equal(asked.body.passkey.allowCredentials[0].id, key.id);
  const passkey = key.get(asked.body.passkey, publicUrl, { checked: false });
  assert.equal((await login({ passkey })).status, 200);
  assert.equal((await login({ passkey })).status, 403);
  // An answer to one question is no answer to another.
  const alone = key.get(await s.ask(), publicUrl);
  assert.equal((await login({ passkey: alone })).status, 403);
  const again = key.get((await login()).body.passkey, publicUrl);
  assert.match(String(await s.enter(again)), /took too long/);
  // A right passkey with a wrong password is a wrong password.
  const late = key.get((await login()).body.passkey, publicUrl);
  const r = await s.call(
    "login",
    "",
    { password: "wrong", passkey: late },
    "POST",
    https,
  );
  assert.equal(r.status, 401);
});

test("two-step sign-in can rest on passkeys alone, with recovery codes", async (t) => {
  const s = await started(t);
  const turnOn = async (passkey: unknown) =>
    s.post("factor", s.owner, {
      action: "passkeys",
      password: ownerPassword,
      passkey,
    });
  assert.equal((await turnOn(undefined)).status, 403);
  const key = await s.add(s.owner, ownerPassword);
  const check = async () =>
    key.get((await s.post("passkeys/check", s.owner)).body, publicUrl);
  assert.equal((await turnOn({})).status, 403);
  const { body } = await turnOn(await check());
  assert.equal(body.enabled, true);
  assert.equal(body.codes.length, 8);
  assert.equal((await s.json("factor", s.owner)).passkeys, true);
  const login = (extra = {}) =>
    s.post("login", "", { password: ownerPassword, ...extra });
  const asked = await login();
  assert.equal(asked.status, 403);
  assert.match(asked.body.error, /^Use your passkey, or a recovery code/);
  assert.equal((await login({ code: "123456" })).status, 403);
  assert.equal((await login({ code: body.codes[0] })).status, 200);
  assert.equal((await login({ code: body.codes[0] })).status, 403);
  // The last passkey can't go while the second step needs it.
  const remove = () => s.call("passkeys", s.owner, { id: key.id }, "DELETE");
  assert.equal((await remove()).status, 409);
  const disable = (extra: object) =>
    s.post("factor", s.owner, {
      action: "disable",
      password: ownerPassword,
      ...extra,
    });
  assert.equal((await disable({})).status, 403);
  assert.equal((await disable({ passkey: await check() })).status, 200);
  assert.equal((await remove()).status, 200);
  assert.equal((await remove()).status, 404);
  assert.equal((await login()).status, 200);
});

test("a new WRITER_PASSWORD also ends the owner's passkeys", async (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  let s = await serve(dir, { publicUrl });
  const add = (name: string) =>
    s.db
      .prepare(
        "INSERT INTO passkeys VALUES(?,?,'h','write.example.com',x'00',0,'[]','Phone',1,0,0,NULL)",
      )
      .run("id-" + name, name);
  await s.add(await s.login(), "anna");
  add("owner");
  add("anna");
  await s.close();
  s = await serve(dir, { password: "another-throwaway-password" });
  const names = s.db.prepare("SELECT name FROM passkeys").all();
  await s.close();
  assert.deepEqual(
    names.map((x) => x.name),
    ["anna"],
  );
});

test("a password reset by the owner removes the passkeys of the account", async (t) => {
  const s = await started(t);
  await s.call("accounts", s.owner, {
    name: "anna",
    role: "editor",
    password: writerPassword,
  });
  const anna = await s.login("anna", writerPassword);
  const key = await s.add(anna, writerPassword);
  assert.equal(await s.enter(key.get(await s.ask(), publicUrl)), "anna");
  const reset = await s.post("accounts/password", s.owner, {
    name: "anna",
    password: "the password from the owner",
  });
  assert.deepEqual([reset.status, reset.body.passkeys], [200, 1]);
  assert.match(
    String(await s.enter(key.get(await s.ask(), publicUrl))),
    /not known here/,
  );
});

test("only addresses that browsers accept get passkeys", () => {
  const at = (host: string, proto = "", url = "") =>
    siteOf(
      {
        secure: false,
        get: (name: string) =>
          name === "host"
            ? host
            : name === "x-forwarded-proto"
              ? proto
              : undefined,
      } as unknown as Request,
      url,
    );
  assert.deepEqual(at("localhost:3017"), {
    id: "localhost",
    origin: "http://localhost:3017",
  });
  assert.deepEqual(at("Write.example.com", "https"), {
    id: "write.example.com",
    origin: "https://write.example.com",
  });
  assert.deepEqual(at("write.example.com:8443", "https"), {
    id: "write.example.com",
    origin: "https://write.example.com:8443",
  });
  // The proxy may use a name of its own.
  assert.deepEqual(at("writer:3000", "", "https://write.example.com/"), {
    id: "write.example.com",
    origin: "https://write.example.com",
  });
  const problem = (...x: Parameters<typeof at>) =>
    (at(...x) as { problem: string }).problem;
  assert.match(problem("127.0.0.1:3017"), /Open http:\/\/localhost:3017 on/);
  assert.match(problem("192.168.1.5:3017"), /need HTTPS/);
  assert.match(problem("192.168.1.5", "https"), /host name/);
  assert.match(problem("write.example.com"), /need HTTPS/);
  assert.match(problem("nas", "", "http://nas"), /need HTTPS/);
});

test("challenges expire, work once and are limited in number", () => {
  const open = challenges(1000, 3);
  const site = { id: "localhost", origin: "http://localhost" };
  const at = (now: number) => open.issue("second", "anna", site, "", now);
  const first = at(0);
  assert.equal(open.take(first, "second", "anna", 1000), undefined);
  const second = at(0);
  assert.equal(open.take(second, "second", "bert", 1), undefined);
  // A wrong attempt has used it up.
  assert.equal(open.take(second, "second", "anna", 1), undefined);
  const third = at(0);
  assert.equal(open.take(third, "alone", "anna", 1), undefined);
  const many = [at(0), at(0), at(0), at(0)];
  assert.equal(open.take(many[0], "second", "anna", 1), undefined);
  assert.equal(open.take(many[3], "second", "anna", 1)?.site, site);
});
