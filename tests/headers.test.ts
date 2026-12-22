import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { allowedHosts, hostName, isPrivate } from "../server/network.ts";
import { secureBrowser, serve, testFolder, ownerPassword } from "./serve.ts";
import type { Options } from "../server/app.ts";

async function started(
  t: { after: (fn: () => Promise<void>) => void },
  options: Partial<Options> = {},
) {
  const { dir, remove } = testFolder();
  const s = await serve(dir, options);
  t.after(async () => {
    await s.close();
    remove();
  });
  return s;
}
/** fetch does not let a caller choose the Host header. */
const visit = (base: string, path: string, headers: Record<string, string>) =>
  new Promise<{ status: number; headers: Record<string, any>; body: string }>(
    (resolve, reject) => {
      const r = request(base + path, { headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () =>
          resolve({ status: res.statusCode!, headers: res.headers, body }),
        );
      });
      r.on("error", reject);
      r.end();
    },
  );
function capture(t: { mock: any }) {
  const lines: any[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    t.mock.method(stream, "write", (chunk: any, ...rest: any[]) => {
      for (const line of String(chunk).split("\n"))
        if (line.startsWith('{"time"')) lines.push(JSON.parse(line));
      return String(chunk).startsWith('{"time"') || write(chunk, ...rest);
    });
  }
  return lines;
}

test("the page may only use styles from the build", () => {
  const source = readFileSync(
    "node_modules/@tiptap/core/dist/index.js",
    "utf8",
  );
  const style = /const style = `([^`]*)`/.exec(source)?.[1];
  assert.ok(style, "TipTap still has a base style");
  const squash = (css: string) =>
    css
      .replace(/\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\//g, "")
      .replace(/\s+/g, "")
      .toLowerCase();
  assert.equal(
    squash(readFileSync("src/prosemirror.css", "utf8")),
    squash(style),
    "copy the new base style of TipTap to src/prosemirror.css",
  );
});

test("headers lock down the page, and HTTPS visits stay on HTTPS", async (t) => {
  const s = await started(t);
  const plain = await visit(s.base, "/health", {});
  const csp = String(plain.headers["content-security-policy"]);
  assert.match(csp, /style-src-elem 'self';/);
  assert.match(csp, /report-uri \/csp-report$/);
  // It would make browsers ignore report-uri.
  assert.doesNotMatch(csp, /report-to/);
  assert.equal(plain.headers["cross-origin-opener-policy"], "same-origin");
  assert.equal(plain.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(plain.headers["strict-transport-security"], undefined);
  const secure = await visit(s.base, "/health", {
    "X-Forwarded-Proto": "https",
  });
  assert.equal(
    secure.headers["strict-transport-security"],
    "max-age=15552000",
    "without subdomains, which may belong to something else",
  );
});

test("blocked page content is logged briefly and in limited numbers", async (t) => {
  const s = await started(t);
  const lines = capture(t);
  const report = (body: unknown, type = "application/csp-report") =>
    fetch(s.base + "/csp-report", {
      method: "POST",
      headers: { "Content-Type": type },
      body: JSON.stringify(body),
    });
  const old = (blocked: string) => ({
    "csp-report": {
      "document-uri": "https://write.example/s/private-link",
      "effective-directive": "script-src-elem",
      "blocked-uri": blocked,
    },
  });
  assert.equal(
    (await report(old("https://bad.example/a?b=secret"))).status,
    204,
  );
  await report(old("https://bad.example/other"));
  await report(
    [
      {
        type: "csp-violation",
        body: { effectiveDirective: "img-src", blockedURL: 'x\n{"a":1}' },
      },
      null,
      { body: "text" },
    ],
    "application/reports+json",
  );
  const logged = () =>
    lines.filter((x) => x.msg === "The browser blocked page content");
  assert.deepEqual(
    logged().map((x) => [x.directive, x.blocked]),
    [
      ["script-src-elem", "https://bad.example"],
      ["img-src", "xa:1"],
    ],
  );
  assert.ok(!JSON.stringify(lines).includes("private-link"));
  for (let i = 0; i < 12; i++)
    await report(
      [1, 2, 3, 4, 5, 6].map((n) => ({
        body: { effectiveDirective: "d", blockedURL: "h" + i + "-" + n },
      })),
      "application/reports+json",
    );
  assert.equal(logged().length, 30);
  let last = 0;
  for (let i = 0; i < 10; i++) last = (await report({})).status;
  assert.equal(last, 429);
});

test("only the owner and this computer see the version", async (t) => {
  const s = await started(t);
  const health = async (headers: Record<string, string>) => {
    const r = await visit(s.base, "/health", headers);
    // Installed Desktop Bridges need exactly this from any address.
    assert.equal(r.status, 200);
    assert.equal(r.body, "OK");
    assert.equal(r.headers["x-writer-revision"], "development");
    return r.headers["x-writer-version"];
  };
  assert.match(await health({}), /^\d+\.\d+\.\d+$/);
  // A proxy on this computer passes on requests from anywhere.
  for (const header of ["X-Forwarded-For", "X-Real-IP", "Via"])
    assert.equal(await health({ [header]: "203.0.113.9" }), undefined);
  const outside = { ...secureBrowser, "X-Forwarded-For": "203.0.113.9" };
  const owner = await s.login("owner", ownerPassword, "", secureBrowser);
  assert.match(owner, /^__Host-/);
  assert.match(await health({ ...outside, Cookie: owner }), /^\d/);
  await s.add(owner, "mara", "viewer");
  const mara = await s.login(
    "mara",
    "a-throwaway-writer-password",
    "",
    secureBrowser,
  );
  assert.equal(await health({ ...outside, Cookie: mara }), undefined);

  const behind = await started(t, { trustProxy: "loopback" });
  const seen = async (from: string) =>
    (await visit(behind.base, "/health", { "X-Forwarded-For": from })).headers[
      "x-writer-version"
    ];
  assert.equal(await seen("203.0.113.9"), undefined);
  assert.match(await seen("127.0.0.1"), /^\d/);
});

test("host names are checked once the owner names one", async (t) => {
  assert.equal(allowedHosts("", ""), undefined);
  assert.deepEqual(
    allowedHosts("Write.Example.com:443, *.home.example", "https://x.example/"),
    ["write.example.com", "*.home.example", "x.example"],
  );
  for (const bad of ["https://a.example/", "a b/c", "*x"])
    assert.throws(() => allowedHosts(bad), /ALLOWED_HOSTS/);
  assert.throws(() => allowedHosts("", "write.example"), /PUBLIC_URL/);
  assert.equal(hostName("[::1]:3000"), "::1");
  assert.equal(hostName("Example.COM.:80"), "example.com");
  for (const near of ["::ffff:10.0.0.4", "fd00::1", "172.20.0.1", "127.0.0.9"])
    assert.ok(isPrivate(near), near);
  for (const far of ["8.8.8.8", "172.32.0.1", "2001:db8::1", "", "10.evil"])
    assert.ok(!isPrivate(far), far);

  const lines = capture(t);
  const status = async (base: string, host: string, path = "/health") =>
    (await visit(base, path, { Host: host })).status;
  const open = await started(t);
  for (let i = 0; i < 3; i++)
    assert.equal(await status(open.base, "write.example"), 200);
  assert.equal(lines.filter((x) => x.host === "write.example").length, 1);

  const strict = await started(t, {
    hosts: allowedHosts("*.home.example", "https://write.example"),
  });
  for (const host of [
    "write.example",
    "WRITE.example:443",
    "a.home.example",
    "localhost:3017",
    "127.0.0.1",
    "[::1]:80",
    "192.168.1.20:3017",
    "writer:3000",
  ])
    assert.equal(await status(strict.base, host), 200, host);
  for (const host of [
    "evil.example",
    "home.example",
    "write.example.evil.example",
    "8.8.8.8",
    "localhost.evil.example",
  ])
    assert.equal(await status(strict.base, host), 403, host);
  const api = await visit(strict.base, "/api/workspace", {
    Host: "evil.example",
  });
  assert.match(JSON.parse(api.body).error, /ALLOWED_HOSTS/);
});

test("an unnamed proxy is noticed once and shown to the owner", async (t) => {
  const lines = capture(t);
  const s = await started(t);
  const owner = await s.login();
  assert.deepEqual(await s.json("notices", owner), { proxy: null });
  for (let i = 0; i < 3; i++)
    await visit(s.base, "/health", { "X-Forwarded-For": "203.0.113.9" });
  assert.deepEqual(await s.json("notices", owner), { proxy: "127.0.0.1" });
  assert.equal(lines.filter((x) => /TRUST_PROXY/.test(x.msg)).length, 1);
  await s.add(owner, "mara");
  const mara = await s.login("mara", "a-throwaway-writer-password");
  assert.equal((await s.call("notices", mara)).status, 403);

  const named = await started(t, { trustProxy: "1" });
  await visit(named.base, "/health", { "X-Forwarded-For": "203.0.113.9" });
  assert.deepEqual(await named.json("notices", await named.login()), {
    proxy: null,
  });
});

test("signing out clears cached images", async (t) => {
  const s = await started(t);
  const out = await s.call("logout", await s.login(), {});
  assert.equal(out.headers.get("clear-site-data"), '"cache"');
});
