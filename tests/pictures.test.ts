import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  foreignPicture,
  pictureKind,
  readPicture,
} from "../shared/pictures.ts";
import { png, pngPart } from "./figures-and-notes.ts";
import { startApp } from "./inProcess.ts";
import { written } from "./manuscripts.ts";
import { cameraData, photo, samples } from "./picture-samples.ts";
import { random } from "./random.ts";

const secret = (bytes: Uint8Array) => Buffer.from(bytes).includes("SECRET");

test("a photo loses its place, camera and hidden parts, and stays upright", () => {
  const read = readPicture(photo())!;
  // Held on its side, so it is shown 2 wide and 4 high.
  assert.deepEqual(
    { ...read, clean: undefined },
    {
      kind: "image/jpeg",
      width: 2,
      height: 4,
      orientation: 6,
      moving: false,
      clean: undefined,
    },
  );
  assert.ok(!secret(read.clean));
  assert.ok(Buffer.from(read.clean).includes("ICC_PROFILE\0\x01\x01COLOURS"));
  const again = readPicture(read.clean)!;
  assert.equal(again.orientation, 6);
  assert.deepEqual(again.clean, read.clean);
  // An upright photo needs no camera data, and a plain one doesn't change.
  assert.ok(!Buffer.from(readPicture(photo(1))!.clean).includes("Exif"));
  assert.deepEqual(Buffer.from(readPicture(samples.jpeg)!.clean), samples.jpeg);
});

test("PNG, WebP and GIF lose their notes too", () => {
  const clean = png(4, 2);
  const noted = png(4, 2, [
    pngPart("tEXt", Buffer.from("Author\0SECRET")),
    pngPart("gAMA", Buffer.from([0, 0, 177, 143])),
    pngPart("eXIf", cameraData(1)),
  ]);
  assert.deepEqual(Buffer.from(readPicture(clean)!.clean), clean);
  const read = readPicture(noted)!;
  assert.ok(!secret(read.clean));
  assert.ok(Buffer.from(read.clean).includes("gAMA"));
  assert.deepEqual([read.width, read.height, read.moving], [4, 2, false]);

  const chunk = (name: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  };
  const body = Buffer.concat([
    Buffer.from("WEBP"),
    chunk("VP8X", Buffer.from([0x0c, 0, 0, 0, 3, 0, 0, 1, 0, 0])),
    samples.webp.subarray(12),
    chunk("EXIF", cameraData(8)),
    chunk("XMP ", Buffer.from("SECRET")),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  const webp = readPicture(Buffer.concat([Buffer.from("RIFF"), size, body]))!;
  assert.ok(!secret(webp.clean));
  assert.deepEqual([webp.width, webp.height, webp.orientation], [2, 4, 8]);
  assert.equal(readPicture(webp.clean)!.orientation, 8);
  assert.equal(readPicture(samples.webp)!.width, 4);

  assert.ok(secret(samples.gif));
  const gif = readPicture(samples.gif)!;
  assert.ok(!secret(gif.clean));
  assert.ok(gif.moving);
  assert.ok(Buffer.from(gif.clean).includes("NETSCAPE2.0"));
});

test("damaged pictures end in an answer", () => {
  const files = [photo(), png(4, 2), samples.webp, samples.gif];
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    let bytes = Buffer.from(r.pick(files));
    for (let i = 0; i < 1 + r.below(6); i++)
      bytes[12 + r.below(bytes.length - 12)] = r.below(256);
    if (r.chance(0.5)) bytes = bytes.subarray(0, 12 + r.below(bytes.length));
    const read = readPicture(bytes);
    if (read) assert.ok(read.clean.length <= bytes.length + 40);
  }
  assert.equal(readPicture(Buffer.alloc(0)), undefined);
});

test("other files are named in the message", () => {
  const says = (bytes: Buffer, what: RegExp) => {
    assert.equal(pictureKind(bytes), "");
    assert.match(foreignPicture(bytes), what);
  };
  says(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0"), /HEIC/);
  says(Buffer.from("\0\0\0\x18ftypavif\0\0\0\0"), /AVIF/);
  says(Buffer.from("\0\0\0\x18ftypisom\0\0\0\0"), /video/);
  says(
    Buffer.from('<?xml version="1.0"?><svg xmlns="x"><script/></svg>'),
    /SVG/,
  );
  says(Buffer.from("%PDF-1.7 and more"), /PDF/);
  says(Buffer.from("plain words in a file"), /not a picture/);
});

const app = await startApp();
after(() => app.stop());

test("the server keeps pictures without their notes", async () => {
  const owner = await app.login();
  const kept = (id: string) =>
    app.store.db.prepare("SELECT mime,body FROM media WHERE id=?").get(id)!;
  for (const [bytes, mime] of [
    [photo(), "image/jpeg"],
    [samples.gif, "image/gif"],
  ] as const) {
    const reply = await app.call("/api/media", owner, bytes);
    assert.equal(reply.status, 200);
    const item = kept((await reply.json()).id);
    assert.equal(item.mime, mime);
    assert.ok(!secret(item.body as Uint8Array));
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const refused = await app.call("/api/media", owner, svg);
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /PNG, JPEG, GIF or WebP/);
});

test("text from another project brings its pictures, if one may see them", async () => {
  const owner = await app.login();
  const made = await app.call("/api/projects", owner, { title: "Second" });
  const other = (await made.json()).id as string;
  const add = async (book: string, bytes = png(4, 2)) => {
    const reply = await app.call("/api/media", owner, bytes, "POST", {
      "X-Project": book,
    });
    return (await reply.json()).id as string;
  };
  const shown = await add(other),
    draft = await add(other);
  const p = written(
    "Second",
    `<p>One</p><figure><img src="/api/media/${shown}" alt=""></figure>`,
  );
  app.store.save(app.store.latest(other), p, "Autosave", other);
  const copy = (cookie: string, ids: string[], from = other) =>
    app.call("/api/media/copy", cookie, { from, ids });
  const here = () =>
    app.store.db
      .prepare("SELECT id FROM media WHERE book='main' AND id IN(?,?)")
      .all(shown, draft)
      .map((x) => x.id);

  // Someone who can't open the other project learns nothing about it.
  const ann = await app.person("ann", "editor");
  assert.equal((await copy(ann, [shown])).status, 404);
  assert.equal((await copy(ann, [shown], "no-such-project")).status, 404);
  assert.deepEqual(here(), []);
  // A reader of it can take what readers see.
  app.services.access.assign("ann", other, "viewer");
  const some = await copy(ann, [shown, draft, "made-up-0001"]);
  assert.deepEqual(await some.json(), { copied: [shown] });
  assert.deepEqual(here(), [shown]);
  // Asking twice changes nothing.
  assert.deepEqual(await (await copy(owner, [shown])).json(), {
    copied: [shown],
  });
  // Readers of this project add nothing to it.
  const bob = await app.person("bob", "viewer");
  assert.equal((await copy(bob, [draft])).status, 403);
  assert.equal((await copy(owner, ["../../etc"])).status, 400);
  assert.deepEqual(here(), [shown]);
});
