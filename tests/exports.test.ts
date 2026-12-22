import { after, test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import {
  defaultOptions,
  exportUrl,
  noticeHeader,
  readOptions,
  type Format,
} from "../shared/exports.ts";
import type { Project } from "../shared/model.ts";
import { ExportError, exporter } from "../server/export/worker.ts";
import { manuscriptOf } from "../server/export/edition.ts";
import { startApp } from "./inProcess.ts";
import { everything, longBook, png, written } from "./manuscripts.ts";
import { readPdf } from "./read-pdf.ts";

const app = await startApp();
after(() => app.stop());
const owner = await app.login();
const store = (p: Project) =>
  app.store.save(app.store.latest(), p, "Autosave")!;
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());
const get = (path: string, cookie = owner, headers = {}) =>
  app.call(path, cookie, undefined, "GET", headers);
const task =
  (p: Project, format: Format = "epub") =>
  () => {
    const options = defaultOptions(format);
    const extra = { date: new Date(0) };
    return { manuscript: manuscriptOf(p, options), options, extra };
  };
const small = written("Tides", "<p>Text</p>");

test("export options survive an address, and wrong ones are refused", async () => {
  const chosen = {
    ...defaultOptions("word"),
    page: "a5",
    style: "manuscript",
    contents: false,
    comments: true,
  } as const;
  const query = Object.fromEntries(
    new URL(exportUrl("main", chosen), "http://x").searchParams,
  );
  assert.deepEqual(readOptions("word", query), chosen);
  assert.equal(exportUrl("b", defaultOptions("pdf")), "/api/pdf?book=b");
  store(small);
  for (const wrong of [
    "page=letterpress",
    "page=constructor",
    "style=x",
    "titles=yes",
    "contents=1&contents=0",
  ]) {
    const r = await get("/api/pdf?" + wrong);
    assert.equal(r.status, 400, wrong);
    assert.match((await r.json()).error, /^Unknown value/);
  }
});

test("each format downloads under the title of the book", async () => {
  const p = everything();
  p.title = "Ο φάρος: Μέρος 1/2";
  store(p);
  const expected = [
    ["/api/epub", "application/epub+zip", "epub"],
    ["/api/pdf", "application/pdf", "pdf"],
    ["/api/pdf?layout=screenplay", "application/pdf", "pdf"],
    [
      "/api/word",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "docx",
    ],
    ["/api/manuscript", "text/markdown; charset=utf-8", "md"],
  ];
  for (const [path, type, extension] of expected) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get("content-type"), type);
    assert.ok(
      r.headers
        .get("content-disposition")!
        .endsWith(
          "filename*=UTF-8''" +
            encodeURIComponent("Ο φάρος Μέρος 1 2") +
            "." +
            extension,
        ),
      r.headers.get("content-disposition")!,
    );
    // Browsers keep no copy of a manuscript.
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.ok((await bytes(r)).length > 500);
  }
  const [title] = readPdf(
    await bytes(await get("/api/pdf?page=trade&titles=1")),
  ).pages;
  assert.equal(title.width, 432);
});

test("Markdown has the same chapters as the other formats", async () => {
  const p = written("Tides *1*", "<p>One <em>two</em> *three*</p><hr><p>x</p>");
  p.author = "Ann";
  p.acts[0].chapters[0].scenes.push({
    ...structuredClone(p.acts[0].chapters[0].scenes[0]),
    id: "second",
    title: "Dawn",
    body: "<h2>Letter</h2><p>Later</p>",
  });
  store(p);
  const text = async (path: string) => (await get(path)).text();
  assert.equal(
    await text("/api/manuscript"),
    "# Tides \\*1\\*\n\nby Ann\n\n### Chapter 1\n\nOne _two_ \\*three\\*\n\n***\n\nx\n\n* * *\n\n###### Letter\n\nLater\n",
  );
  assert.ok(
    (await text("/api/manuscript?titles=1")).includes("\n\n#### Dawn\n\n"),
  );
});

test("a file is made once for each revision and choice", async () => {
  const rev = store(small);
  const first = await get("/api/epub");
  const tag = first.headers.get("etag")!;
  assert.match(tag, /^W\/"[\w-]{27}"$/);
  const { size } = app.services.exports;
  assert.ok(size > 0);
  const again = await get("/api/epub");
  assert.equal(again.headers.get("etag"), tag);
  assert.deepEqual(await bytes(again), await bytes(first));
  assert.equal(app.services.exports.size, size);
  assert.equal(
    (await get("/api/epub", owner, { "If-None-Match": tag })).status,
    304,
  );
  const others = [
    (await get("/api/epub?contents=0")).headers.get("etag"),
    (await get("/api/pdf")).headers.get("etag"),
  ];
  assert.ok(store({ ...small, title: "New" }) > rev);
  others.push((await get("/api/epub")).headers.get("etag"));
  assert.equal(new Set([tag, ...others]).size, 4);
  assert.equal(
    (await get("/api/epub", owner, { "If-None-Match": tag })).status,
    200,
  );
});

test("an EPUB keeps its identifier, and the first project has its own", async () => {
  store(small);
  const id = async () =>
    /urn:uuid:([^<]+)/.exec(
      strFromU8(unzipSync(await bytes(await get("/api/epub")))["package.opf"]),
    )![1];
  const before = await id();
  assert.match(before, /^[\da-f-]{36}$/);
  store({ ...small, title: "Another name" });
  assert.equal(await id(), before);
});

test("a cover comes from the media library", async () => {
  const add = app.store.db.prepare(
    "INSERT OR REPLACE INTO media VALUES('main',?,?,?,?)",
  );
  add.run("cover-good", "Cover", "image/png", png);
  add.run("cover-text", "Cover", "image/png", Buffer.from("not a picture"));
  const damaged = Buffer.from(png);
  damaged.fill(0, damaged.indexOf("IDAT") + 4, damaged.indexOf("IDAT") + 10);
  add.run("cover-damaged", "Cover", "image/png", damaged);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(60_000, 16);
  huge.writeUInt32BE(60_000, 20);
  add.run("cover-huge", "Cover", "image/png", huge);
  const results: Record<string, [boolean, string]> = {};
  for (const id of ["good", "text", "damaged", "huge", "missing"]) {
    store({ ...small, publishing: { cover: "media:cover-" + id } });
    for (const path of ["/api/epub", "/api/pdf"]) {
      const r = await get(path);
      assert.equal(r.status, 200);
      const data = await bytes(r);
      results[id + path] = [
        path === "/api/epub"
          ? "cover-image.png" in unzipSync(data)
          : data.includes("/Subtype /Image"),
        decodeURIComponent(r.headers.get(noticeHeader) ?? ""),
      ];
    }
  }
  for (const path of ["/api/epub", "/api/pdf"]) {
    assert.deepEqual(results["good" + path], [true, ""]);
    assert.match(results["text" + path][1], /not a PNG or JPEG/);
    assert.match(results["damaged" + path][1], /damaged/);
    assert.match(results["huge" + path][1], /megapixels/);
    assert.match(results["missing" + path][1], /not a PNG or JPEG/);
  }
  assert.ok(Object.values(results).every(([shown, note]) => shown === !note));
});

test("a PDF says which letters it can't show", async () => {
  store(written("Tides", "<p>a Ա b</p>"));
  const r = await get("/api/pdf");
  const notice = r.headers.get(noticeHeader)!;
  assert.match(notice, /^[\x21-\x7e]+$/);
  assert.match(decodeURIComponent(notice), /Ա/);
  assert.equal((await get("/api/epub")).headers.get(noticeHeader), null);
  // The answer from memory says so too.
  assert.equal((await get("/api/pdf")).headers.get(noticeHeader), notice);
});

test("readers never get comments or the address of the writer", async () => {
  const p = written("Tides", "<p>Some words</p>");
  p.publishing = { contact: "1 Secret Road" };
  p.acts[0].chapters[0].scenes[0].comments = [
    {
      id: "c",
      quote: "words",
      body: "Secret",
      author: "Ann",
      from: 6,
      resolved: false,
    },
  ];
  store(p);
  const viewer = await app.person("reader", "viewer");
  const all = async (cookie: string) =>
    Object.values(
      unzipSync(
        await bytes(await get("/api/word?comments=1&style=manuscript", cookie)),
      ),
    )
      .map((x) => strFromU8(x))
      .join();
  const mine = await all(owner);
  assert.ok(mine.includes("1 Secret Road") && mine.includes(">Secret<"));
  assert.ok(!(await all(viewer)).includes("Secret"));
});

test("other requests are answered while a long book is made", async () => {
  store(longBook(60_000));
  let running = true;
  const files = Promise.all(
    ["/api/pdf", "/api/word", "/api/epub"].map((path) => get(path)),
  ).then((all) => {
    running = false;
    return all;
  });
  const waits: number[] = [];
  while (running) {
    const start = performance.now();
    assert.equal((await app.call("/health")).status, 200);
    waits.push(performance.now() - start);
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.ok((await files).every((r) => r.status === 200));
  assert.ok(waits.length > 20);
  // Reading and copying the book is all that happens on this thread. The limit
  // is far above what that takes, for a busy computer.
  assert.ok(Math.max(...waits) < 500, "waited " + Math.max(...waits));
});

test("requests for the same file share the work", async () => {
  const make = exporter();
  let started = 0;
  const counted = () => (started++, task(small)());
  const files = await Promise.all([
    make.make("a", counted),
    make.make("a", counted),
    make.make("b", counted),
  ]);
  assert.equal(files[0], files[1]);
  assert.equal(started, 2);
  assert.equal(await make.make("a", counted), files[0]);
  assert.equal(started, 2);
  await make.close();
  assert.equal(make.awake, false);
  await assert.rejects(make.make("c", counted), ExportError);
});

test("memory for finished files is limited", async () => {
  const one = exporter({ room: 1 });
  const { data } = await one.make("a", task(small));
  assert.equal(one.size, 0);
  await one.close();
  const some = exporter({ room: data.byteLength * 4.5 });
  for (const key of "abcdefgh") await some.make(key, task(small));
  assert.equal(some.size, data.byteLength * 4);
  let again = 0;
  const counted = () => (again++, task(small)());
  await some.make("h", counted);
  assert.equal(again, 0);
  await some.make("a", counted);
  assert.equal(again, 1);
  await some.close();
});

test("slow, failed and abandoned exports end clearly", async () => {
  const slow = exporter({ timeout: 300, most: 2 });
  const long = slow.make("long", task(longBook(400_000), "word"));
  const next = slow.make("next", task(small)).catch((error) => error);
  const gone = new AbortController();
  let begun = false;
  const left = slow.make(
    "left",
    () => ((begun = true), task(small)()),
    gone.signal,
  );
  await assert.rejects(slow.make("more", task(small)), {
    busy: true,
    message: /^Other files are still being made/,
  });
  gone.abort();
  await assert.rejects(left, ExportError);
  await assert.rejects(long, { busy: false, message: /took too long/ });
  assert.equal(begun, false);
  await next;
  await slow.close();

  const make = exporter();
  // A manuscript without acts can't happen. It stands for any mistake of ours.
  await assert.rejects(
    make.make("bad", () => ({ ...task(small)(), manuscript: {} as never })),
    { message: "Could not make this file." },
  );
  assert.ok((await make.make("good", task(small))).data.length > 500);
  await make.close();

  const tight = exporter({ resourceLimits: { maxOldGenerationSizeMb: 40 } });
  await assert.rejects(
    tight.make("big", task(longBook(600_000), "word")),
    ExportError,
  );
  assert.ok((await tight.make("small", task(small))).data.length > 500);
  await tight.close();
});

test("an idle worker rests and lets go of finished files", async () => {
  const make = exporter({ idle: 50 });
  await make.make("a", task(small));
  assert.ok(make.awake && make.size > 0);
  await new Promise((done) => setTimeout(done, 200));
  assert.ok(!make.awake);
  assert.equal(make.size, 0);
  assert.ok((await make.make("a", task(small))).data.length > 500);
  await make.close();
});
