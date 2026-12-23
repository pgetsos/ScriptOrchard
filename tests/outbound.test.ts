import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { moved, outbound, reach, webAddress } from "../server/outbound.ts";

type Test = { after: (fn: () => void) => void };
async function listen(t: Test, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}
const named = (...addresses: string[]) => {
  const asked: string[] = [];
  const out = outbound(async (name) => {
    asked.push(name);
    return addresses.map((address) => ({
      address,
      family: address.includes(":") ? 6 : 4,
    }));
  });
  return { ...out, asked };
};

test("every way to write an address is recognised for what it is", () => {
  for (const address of [
    "8.8.8.8",
    "172.32.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ])
    assert.equal(reach(address), "public", address);
  for (const address of [
    "127.0.0.1",
    "127.9.9.9",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fd12:3456::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::7f00:1",
    "64:ff9b::7f00:1",
    "64:ff9b::192.168.1.1",
  ])
    assert.equal(reach(address), "private", address);
  for (const address of [
    "0.0.0.0",
    "169.254.169.254",
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe",
    "100.100.100.200",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%eth0",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "ff02::1",
    "2002:7f00:1::",
    "2001:0:7f00:1::",
    "not an address",
    "",
  ])
    assert.equal(reach(address), "never", address);
});

test("private addresses need the owner's consent, and some never pass", async () => {
  const check = (url: string, allow = false, ...found: string[]) =>
    named(...found)
      .check(new URL(url), allow)
      .then(
        ({ address }) => address,
        (error) => error.message as string,
      );
  assert.equal(await check("https://a.example", false, "8.8.8.8"), "8.8.8.8");
  const refused = /on a private network\. Allow private addresses/;
  for (const url of [
    "https://127.0.0.1",
    "https://127.1",
    "https://0x7f000001",
    "https://2130706433",
    "https://[::1]",
    "https://[::ffff:127.0.0.1]",
    "https://192.168.0.10:9000",
  ]) {
    assert.match(await check(url), refused, url);
    assert.doesNotMatch(await check(url, true), / /, url);
  }
  assert.match(await check("https://a.example", false, "10.0.0.1"), refused);
  assert.equal(await check("http://nas", true, "10.0.0.1"), "10.0.0.1");
  // One public address among several proves nothing.
  assert.match(
    await check("https://a.example", false, "8.8.8.8", "127.0.0.1"),
    refused,
  );
  for (const allow of [false, true])
    for (const address of ["169.254.169.254", "0.0.0.0", "::ffff:a9fe:a9fe"])
      assert.match(
        await check("https://a.example", allow, address),
        /never used for such a service/,
      );
  // Plain HTTP only where the owner's own network carries it.
  assert.match(
    await check("http://a.example", true, "8.8.8.8"),
    /^Use an https address/,
  );
  assert.match(await check("http://a.example", true), /is not known/);
});

test("the connection goes to the address that was checked", async (t) => {
  const hosts: string[] = [];
  const port = await listen(t, (req, res) => {
    hosts.push(req.headers.host!);
    res.end("here");
  });
  // A name that means something else each time it is asked for.
  let turn = 0;
  const out = outbound(async () => {
    turn++;
    return [{ address: turn === 1 ? "127.0.0.1" : "10.255.255.1", family: 4 }];
  });
  const { body } = await out.send({
    url: new URL(`http://rebind.example:${port}/x`),
    allowPrivate: true,
  });
  assert.equal(body.toString(), "here");
  assert.equal(turn, 1);
  assert.deepEqual(hosts, ["rebind.example:" + port]);
  await assert.rejects(
    out.send({ url: new URL(`http://rebind.example:${port}/`) }),
    /on a private network/,
  );
  assert.equal(hosts.length, 1);
});

test("redirects are not followed and answers are limited in size and time", async (t) => {
  let asked = 0;
  const port = await listen(t, (req, res) => {
    asked++;
    if (req.url === "/redirect") res.writeHead(302, { location: "/big" }).end();
    else if (req.url === "/big") {
      const more = () => {
        while (!res.destroyed && res.write(Buffer.alloc(65536, "x")));
      };
      res.on("drain", more);
      more();
    } else if (req.url === "/cut") {
      res.writeHead(200, { "content-length": "100" });
      res.write("only a part");
      setTimeout(() => res.destroy(), 20);
    } else if (req.url === "/slow") {
      const timer = setInterval(() => res.write("."), 30);
      res.on("close", () => clearInterval(timer));
    }
    // Everything else gets no answer at all.
  });
  const out = named("127.0.0.1");
  const send = (path: string, more = {}) =>
    out.send({
      url: new URL(`http://nas.example:${port}${path}`),
      allowPrivate: true,
      ...more,
    });
  const { status } = await send("/redirect");
  assert.equal(status, 302);
  assert.equal(asked, 1);
  assert.equal((await send("/big", { most: 1000 })).body.length, 1000);
  await assert.rejects(send("/cut"), /ended the connection too early/);
  await assert.rejects(
    send("/silent", { idle: 100 }),
    /did not answer in time/,
  );
  // A trickle keeps the connection busy, but not for ever.
  await assert.rejects(
    send("/slow", { timeout: 250 }),
    /did not answer in time/,
  );
});

test("a file that was not taken whole is not a success", async (t) => {
  let received = 0;
  const port = await listen(t, (req, res) => {
    if (req.url === "/early") return void res.writeHead(201).end();
    if (req.url === "/full") return void res.writeHead(507).end("full");
    if (req.url === "/drop")
      return void req.once("data", () => req.socket.destroy());
    req.on("data", (d) => (received += d.length));
    req.on("end", () => res.writeHead(201).end());
  });
  const out = named("127.0.0.1");
  const size = 40;
  async function* file() {
    for (let i = 0; i < size; i++) {
      await new Promise((done) => setTimeout(done, 2));
      yield Buffer.alloc(100000, i);
    }
  }
  const send = (path: string) =>
    out.send({
      url: new URL(`http://nas.example:${port}${path}`),
      method: "PUT",
      headers: { "Content-Length": String(size * 100000) },
      body: file(),
      allowPrivate: true,
    });
  assert.equal((await send("/ok")).status, 201);
  assert.equal(received, size * 100000);
  // A server that closes at once can end the connection before its answer is
  // read. The file counts as not taken either way.
  const closed = /ended the connection too early/;
  await assert.rejects(send("/early"), (error: Error) => {
    assert.match(error.message, /did not take the whole file|too early/);
    return true;
  });
  const full = await send("/full").catch((error: Error) => error);
  if (full instanceof Error) assert.match(full.message, closed);
  else assert.equal(full.status, 507);
  await assert.rejects(send("/drop"), closed);
});

test("addresses with credentials or a query are refused, and secrets stay", () => {
  assert.equal(webAddress(" https://a.example/x ").href, "https://a.example/x");
  for (const wrong of [
    "",
    "a.example",
    "ftp://a.example",
    "file:///etc/passwd",
  ])
    assert.throws(() => webAddress(wrong));
  assert.throws(() => webAddress("https://me:secret@a.example"), /user name/);
  assert.throws(() => webAddress("https://a.example/?key=1"), /query/);
  assert.equal(moved("https://a.example/1", "https://a.example/2"), false);
  assert.equal(moved("https://a.example", "http://a.example"), true);
  assert.equal(moved("https://a.example", "https://a.example:8443"), true);
  assert.equal(moved(undefined, "https://a.example"), false);
});
