import { test } from "node:test";
import assert from "node:assert/strict";
import { createLive, type LiveEnv } from "../src/live.ts";
import { fakeClock } from "./clock.ts";

type Stream = Parameters<LiveEnv["stream"]>[0];
function setup() {
  const clock = fakeClock();
  const s = {
    clock,
    /** What the server answers, or an error to fail with. */
    answer: { rev: 5, names: [] as string[], cursors: [] } as unknown,
    slow: 0,
    visible: true,
    polls: 0,
    rev: 5,
    heard: [] as number[],
    calls: [] as string[],
    names: ["someone"],
    streams: [] as (Stream & { closed?: boolean })[],
    live: undefined as unknown as ReturnType<typeof createLive>,
  };
  s.live = createLive({
    clock,
    api: async (path) => {
      s.polls++;
      assert.match(path, /^live\?client=tab&rev=9007199254740991$/);
      const answer = s.answer;
      if (s.slow) await new Promise<void>((r) => clock.after(s.slow, r));
      if (answer instanceof Error) throw answer;
      return answer as any;
    },
    visible: () => s.visible,
    place: () => ({ client: "tab" }),
    seen: (names) => (s.names = names),
    stream(on) {
      const stream: (typeof s.streams)[0] = { ...on };
      s.streams.push(stream);
      return () => (stream.closed = true);
    },
    sync: {
      get rev() {
        return s.rev;
      },
      hear: async (rev) => void s.heard.push(rev),
      sameAccess: (role) => !role || role === "editor",
      verify: async () => void s.calls.push("verify"),
      wake: () => void s.calls.push("wake"),
    },
  });
  return s;
}

test("it asks rarely while the stream is open and never while hidden", async () => {
  const s = setup();
  s.live.start();
  s.streams[0].opened();
  await s.clock.pass(60_000);
  assert.ok(s.polls >= 14 && s.polls <= 18, s.polls + " polls in a minute");
  assert.deepEqual(s.names, []);
  assert.deepEqual(s.heard, []);
  s.visible = false;
  await s.clock.pass(5000);
  const before = s.polls;
  await s.clock.pass(600_000);
  s.streams[0].event("", "changed");
  await s.clock.pass(1000);
  assert.equal(s.polls, before);
  s.visible = true;
  s.live.resume();
  await s.clock.pass(100);
  assert.equal(s.polls, before + 1);
  // Others see where this writer is, so it says so more often to company.
  s.answer = { rev: 5, names: ["Ann"], cursors: [] };
  await s.clock.pass(5000);
  const together = s.polls;
  await s.clock.pass(9000);
  assert.ok(s.polls - together >= 5);
  s.live.stop();
  const end = s.polls;
  await s.clock.pass(60_000);
  assert.equal(s.polls, end);
  assert.equal(s.streams[0].closed, true);
});

test("news arrives at once, also when a request is under way", async () => {
  const s = setup();
  s.live.start();
  s.streams[0].opened();
  await s.clock.pass(100);
  s.slow = 500;
  s.streams[0].event("", "changed");
  await s.clock.pass(100);
  s.answer = { rev: 6, names: [], cursors: [] };
  s.streams[0].event("", "changed");
  await s.clock.pass(1200);
  assert.deepEqual(s.heard, [6]);
});

test("a save that finished meanwhile is not mistaken for a restore", async () => {
  const s = setup();
  s.slow = 500;
  s.live.start();
  await s.clock.pass(100);
  s.rev = 6;
  await s.clock.pass(600);
  assert.deepEqual(s.heard, []);
  s.answer = { rev: 6, names: [], cursors: [] };
  await s.clock.pass(3000);
  s.answer = { rev: 4, names: [], cursors: [] };
  await s.clock.pass(3000);
  assert.equal(s.heard[0], 4);
});

test("an outage slows the requests down and its end wakes the save", async () => {
  const s = setup();
  s.live.start();
  s.streams[0].opened();
  await s.clock.pass(100);
  s.names = ["Ann"];
  s.answer = new TypeError("Failed to fetch");
  s.streams[0].failed(false);
  const before = s.polls;
  await s.clock.pass(300_000);
  assert.ok(s.polls - before < 20, s.polls - before + " polls");
  // A failed request says nothing about who is here.
  assert.deepEqual(s.names, ["Ann"]);
  s.answer = { rev: 5, names: [] };
  await s.clock.pass(40_000);
  assert.deepEqual(s.names, ["Ann"]);
  assert.deepEqual(s.calls, []);
  s.answer = { rev: 5, names: [], cursors: [] };
  await s.clock.pass(40_000);
  assert.deepEqual(s.calls, ["wake", "verify"]);
  assert.deepEqual(s.names, []);
});

test("a stream the browser gave up on is opened again, with pauses", async () => {
  const s = setup();
  s.live.start();
  for (let i = 0; i < 8; i++) {
    const n = s.streams.length;
    s.streams.at(-1)!.failed(true);
    assert.equal(s.streams.at(-1)!.closed, true);
    await s.clock.pass(100);
    assert.equal(s.streams.length, n, "not at once");
    await s.clock.pass(40_000);
    assert.equal(s.streams.length, n + 1);
  }
  let opened = 0;
  const events: string[] = [];
  const leave = s.live.join({
    opened: () => opened++,
    event: (x) => events.push(x),
  });
  s.streams.at(-1)!.opened();
  s.streams.at(-1)!.event("room", "one");
  // An old stream has nothing more to say.
  s.streams[0].event("room", "old");
  leave();
  s.streams.at(-1)!.event("room", "two");
  assert.equal(opened, 1);
  assert.deepEqual(events, ["one"]);
});

test("the server can ask for a longer pause", async () => {
  const s = setup();
  s.answer = Object.assign(Error("Too many"), { status: 429, retryAfter: 60 });
  s.live.start();
  await s.clock.pass(100);
  const before = s.polls;
  await s.clock.pass(55_000);
  assert.equal(s.polls, before);
  await s.clock.pass(10_000);
  assert.ok(s.polls > before);
});

test("news isn't fetched once this person's access changed", async () => {
  const s = setup();
  s.answer = { rev: 12, names: [], cursors: [], role: "editor" };
  s.live.start();
  s.streams[0].opened();
  await s.clock.pass(100);
  assert.ok(s.heard.length);
  s.heard.length = 0;
  s.answer = { rev: 13, names: [], cursors: [], role: "viewer" };
  await s.clock.pass(20_000);
  assert.deepEqual(s.heard, []);
});
