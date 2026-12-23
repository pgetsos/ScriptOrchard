import test from "node:test";
import assert from "node:assert/strict";
import { ImportError } from "../server/imports/problem.ts";
import { convert } from "../server/sceneText.ts";
import type { Block } from "../shared/doc.ts";
import { fromMarkdown } from "../shared/fromMarkdown.ts";
import { copy } from "../shared/patch.ts";
import { sceneText } from "../shared/text.ts";
import { ownerPassword, serve, testFolder } from "./serve.ts";

test("deeply nested Markdown is read in a time that grows with its length", () => {
  const size = 800_000;
  const stairs = (mark: string, step: number) => {
    let text = "";
    for (let i = 0; text.length < size; i++)
      text += " ".repeat(i * step) + mark + " word\n";
    return text;
  };
  const started = performance.now();
  for (const text of [
    ">".repeat(size),
    "> ".repeat(size / 2),
    "1. ".repeat(size / 3),
    "- > ".repeat(size / 4),
    stairs("-", 2),
    stairs("1.", 3),
  ]) {
    // The words still count.
    const blocks = fromMarkdown(text + "\n\nThe end");
    assert.ok(JSON.stringify(blocks.at(-1)).includes("The end"));
  }
  const took = performance.now() - started;
  assert.ok(took < 5000, `took ${took} ms`);

  // Lists and quotations as people write them stay what they are.
  const depth = (block: Block): number =>
    "items" in block
      ? 1 + Math.max(...block.items.map((x) => Math.max(0, ...x.map(depth))))
      : "blocks" in block
        ? 1 + Math.max(0, ...block.blocks.map(depth))
        : 0;
  const outline = (points: number) =>
    Array.from(
      { length: points },
      (_, i) => "  ".repeat(i % 12) + "- A point of some length",
    ).join("\n");
  const mail = (lines: number) =>
    ("> ".repeat(12) + "As you said\n").repeat(lines);
  for (const [short, long] of [
    [outline(12), outline(6000)],
    [mail(1), mail(3000)],
  ]) {
    const deepest = Math.max(...fromMarkdown(short).map(depth));
    assert.ok(deepest > 3);
    assert.equal(Math.max(...fromMarkdown(long).map(depth)), deepest);
  }
});

test("programs send and read long Markdown without holding up anybody", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login();
  await s.call("server/features", owner, { tokens: true }, "PUT");
  const made = await s.call("tokens", owner, {
    label: "Script",
    book: "main",
    scopes: ["read", "write"],
    days: 30,
    password: ownerPassword,
  });
  const { token } = (await made.json()) as { token: string };
  const [{ id }] = (await s.json("tokens", owner)).tokens;
  const { texts } = s.services,
    inWorker = texts.convert;
  let long = 0;
  texts.convert = (...work) => {
    long++;
    return inWorker(...work);
  };
  const first = () =>
    s.store.head("main")!.project.acts[0].chapters[0].scenes[0];
  const ask = async (body?: object, query = "") => {
    const r = await fetch(
      `${s.base}/api/v1/projects/main/scenes/${first().id}${query}`,
      {
        method: body ? "PUT" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: body && JSON.stringify(body),
      },
    );
    return {
      ...((await r.json()) as any),
      status: r.status,
      after: r.headers.get("Retry-After"),
    };
  };
  const send = (text: string, format = "markdown") =>
    ask({ revision: s.store.latest(), format, text });

  assert.equal((await send("Short *and* sweet")).status, 200);
  assert.equal(long, 0);
  const text = "It **rained** on the roof.\n\n- one\n- two\n\n".repeat(2000);
  assert.equal((await send(text)).status, 200);
  assert.equal(long, 1);
  assert.ok(first().body.startsWith("<p>It <strong>rained</strong> on"));
  assert.equal(sceneText(first()).match(/rained/g)!.length, 2000);

  // A scene from before the editor stored HTML.
  const p = copy(s.store.head("main")!.project);
  Object.assign(p.acts[0].chapters[0].scenes[0], { html: false, body: text });
  s.store.save(s.store.latest(), p, "Snapshot");
  for (const to of ["html", "markdown"] as const) {
    const got = await ask(undefined, "?format=" + to);
    assert.equal(got.status, 200);
    assert.equal(got.text, convert({ scene: first(), to }));
  }
  assert.equal(long, 3);
  assert.equal((await ask(undefined, "?format=text")).text, text.trim());
  assert.equal(long, 3);

  // Reasons that a program can act on.
  const before = first().body;
  texts.convert = async () => {
    throw new ImportError("busy", true);
  };
  const busy = await send(text);
  assert.deepEqual([busy.status, busy.after], [503, "10"]);
  assert.match(busy.error, /Try again in a moment/);
  assert.equal((await ask()).status, 503);
  texts.convert = async () => {
    throw new ImportError("slow");
  };
  const slow = await send(text);
  assert.equal(slow.status, 422);
  assert.match(slow.error, /Send HTML, or split/);
  assert.match((await ask()).error, /Ask for its text/);
  assert.equal((await send("<p>Fine</p>", "html")).status, 200);
  assert.notEqual(first().body, before);

  // What the program may do counts when the text is ready.
  let ready = (_: string) => {};
  const waiting = new Promise<void>((begun) => {
    texts.convert = () => {
      begun();
      return new Promise((done) => (ready = done));
    };
  });
  const late = send(text);
  await waiting;
  const r = await s.call(
    "tokens",
    owner,
    { id, password: ownerPassword },
    "DELETE",
  );
  assert.equal(r.status, 200);
  ready("<p>Too late</p>");
  assert.equal((await late).status, 401);
  assert.equal(first().body, "<p>Fine</p>");
});
