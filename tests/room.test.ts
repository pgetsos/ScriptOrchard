import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { createRoom, decode, encode, type RoomEnv } from "../src/room.ts";
import { resend, unsentRooms } from "../src/unsent.ts";
import { fakeClock } from "./clock.ts";
import { random } from "./random.ts";

const fail = (status: number) =>
  Object.assign(Error("No " + status), { status });
type Fault = "gone" | "lost" | { fail: Error } | undefined;

/** One shared draft, with the rules of the real server. */
function fakeRoom() {
  let prior: { base: string; doc: Y.Doc; revision: number } | undefined,
    count = 0;
  const listeners = new Set<Parameters<RoomEnv["listen"]>[0]>();
  const server = {
    fault: (_name: string, _method: string): Fault => undefined,
    /** Drops events to these people. */
    deaf: new Set<string>(),
    log: [] as string[],
    text: () => prior?.doc.getText("t").toString(),
    base: () => prior?.base,
    close(event = true) {
      prior = undefined;
      if (event) server.send({ scene: "s", closed: true });
    },
    send(data: unknown, from = "") {
      for (const l of listeners)
        if (!server.deaf.has((l as any).name) || !from)
          l.event(JSON.stringify(data));
    },
    api(name: string): RoomEnv["api"] {
      return (async (path: string, method = "GET", data: any) => {
        assert.equal(path, "room/s");
        server.log.push(name + " " + method);
        const fault = server.fault(name, method);
        await new Promise((r) => setImmediate(r));
        if (fault === "gone") throw new TypeError("Failed to fetch");
        if (fault && typeof fault === "object") throw fault.fail;
        const answer = server.answer(name, method, data);
        if (fault === "lost") throw new TypeError("Failed to fetch");
        return answer;
      }) as RoomEnv["api"];
    },
    answer(name: string, method: string, data: any) {
      if (method === "GET")
        return (
          (prior && {
            base: prior.base,
            revision: prior.revision,
            version: "v" + prior.revision,
            state: encode(Y.encodeStateAsUpdate(prior.doc)),
          }) ??
          null
        );
      const { init, base, update } = data;
      if ((init && prior) || (!init && String(base) !== prior?.base))
        throw fail(409);
      const previous = prior?.revision;
      prior ??= { base: String(base), doc: new Y.Doc(), revision: 0 };
      Y.applyUpdate(prior.doc, decode(update));
      prior.revision = ++count;
      const stamp = {
        version: "v" + count,
        revision: count,
        previous,
      };
      server.send(
        { scene: "s", base: prior.base, update, ...stamp, actor: name },
        name,
      );
      return stamp;
    },
    listen(name: string): RoomEnv["listen"] {
      return (on) => {
        const l = Object.assign(on, { name });
        listeners.add(l);
        return () => void listeners.delete(l);
      };
    },
    reconnect: () => listeners.forEach((l) => l.opened()),
  };
  return server;
}
function writer(
  server: ReturnType<typeof fakeRoom>,
  clock: ReturnType<typeof fakeClock>,
  name: string,
) {
  const w = {
    doc: new Y.Doc(),
    rescued: [] as string[],
    restarts: 0,
    room: undefined as unknown as ReturnType<typeof createRoom>,
    text: () => w.doc.getText("t").toString(),
    type(text: string, at = w.text().length) {
      w.doc.getText("t").insert(at, text);
    },
    open() {
      w.doc = new Y.Doc();
      const { doc } = w;
      w.room = createRoom("s", doc, {
        api: server.api(name),
        clock,
        listen: server.listen(name),
        html: () => doc.getText("t").toString(),
        rescue: (_, html) => void w.rescued.push(html),
        restart: () => {
          w.restarts++;
          void w.open();
        },
      });
      return w.room.join(
        async () => 7,
        () => doc.getText("t").insert(0, "Seed. "),
      );
    },
  };
  return w;
}
const setup = async () => {
  const server = fakeRoom(),
    clock = fakeClock();
  const [a, b] = ["Ann", "Ben"].map((x) => writer(server, clock, x));
  await a.open();
  await b.open();
  return { server, clock, a, b };
};

test("text typed while the server is away is sent afterwards", async () => {
  for (const fault of [
    "gone",
    "lost",
    { fail: fail(502) },
    { fail: fail(503) },
    { fail: Object.assign(fail(429), { retryAfter: 5 }) },
    { fail: fail(401) },
  ] as Fault[]) {
    const { server, clock, a, b } = await setup();
    a.type("One. ");
    await clock.pass(10);
    server.fault = (name) => (name === "Ann" ? fault : undefined);
    a.type("Two. ");
    await clock.pass(100);
    assert.equal(a.room.state.get().phase, "waiting");
    assert.equal(a.room.state.get().unsent, true);
    a.type("Three. ");
    server.deaf.add("Ann");
    b.type("Ben. ", 0);
    const before = server.log.length;
    await clock.pass(120_000);
    assert.ok(server.log.length - before < 20, "it doesn't ask all the time");
    assert.equal(unsentRooms().length, 1);
    server.deaf.clear();
    server.fault = () => undefined;
    await clock.pass(31_000);
    assert.equal(server.text(), "Ben. Seed. One. Two. Three. ");
    assert.equal(a.text(), server.text());
    assert.equal(b.text(), server.text());
    assert.deepEqual(
      [a.room.state.get().phase, a.room.state.get().text],
      ["open", "In sync"],
    );
    assert.equal(a.room.version, b.room.version);
    assert.equal(unsentRooms().length, 0);
    a.room.leave();
    b.room.leave();
  }
});

test("the connection's return is noticed at once", async () => {
  const { server, clock, a, b } = await setup();
  server.fault = () => "gone";
  a.type("One. ");
  await clock.pass(60_000);
  server.fault = () => undefined;
  server.reconnect();
  await clock.pass(0);
  assert.equal(server.text(), "Seed. One. ");
  assert.equal(b.text(), "Seed. One. ");
});

test("a missed event is fetched before the draft counts as in sync", async () => {
  const { server, clock, a, b } = await setup();
  server.deaf.add("Ann");
  b.type("Ben. ");
  await clock.pass(10);
  assert.equal(a.text(), "Seed. ");
  a.type("Ann. ", 0);
  await clock.pass(10);
  assert.equal(a.text(), "Ann. Seed. Ben. ");
  assert.equal(a.room.version, "v3");
});

test("a dialog that closes too early still sends its text", async () => {
  const { server, clock, a, b } = await setup();
  server.fault = () => "gone";
  a.type("One. ");
  await clock.pass(10);
  a.room.leave();
  const [kept] = unsentRooms();
  assert.equal(kept.html, "Seed. One. ");
  await clock.pass(10_000);
  server.fault = () => undefined;
  await clock.pass(31_000);
  assert.equal(server.text(), "Seed. One. ");
  assert.equal(b.text(), "Seed. One. ");
  assert.equal(unsentRooms().length, 0);

  // Opened again before that worked, the new editor has the text at once.
  await a.open();
  server.fault = (_, method) => (method === "POST" ? "gone" : undefined);
  a.type("Two. ");
  await clock.pass(10);
  a.room.leave();
  await a.open();
  assert.equal(a.text(), "Seed. One. Two. ");
  assert.equal(a.room.state.get().unsent, true);
  server.fault = () => undefined;
  await clock.pass(31_000);
  assert.equal(server.text(), "Seed. One. Two. ");
  assert.deepEqual(a.rescued, []);
});

test("text that comes too late for a closed draft is rescued", async () => {
  const { server, clock, a, b } = await setup();
  server.fault = (name) => (name === "Ann" ? "gone" : undefined);
  a.type("One. ");
  await clock.pass(10);
  server.close(false);
  server.fault = () => undefined;
  await clock.pass(31_000);
  assert.equal(a.room.state.get().phase, "closed");
  assert.deepEqual(a.rescued, ["Seed. One. "]);
  a.room.leave();
  b.type("Ben. ");
  b.room.leave();
  await clock.pass(31_000);
  assert.deepEqual(b.rescued, ["Seed. Ben. "]);
  assert.equal(a.rescued.length, 1);
  assert.equal(unsentRooms().length, 0);
});

test("text left on this device is sent or rescued", async () => {
  const { server, clock, a } = await setup();
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(a.doc));
  copy.getText("t").insert(0, "Left. ");
  const left = {
    scene: "s",
    base: "7",
    update: encode(Y.encodeStateAsUpdate(copy)),
    html: "Left. Seed. ",
  };
  const rescued: string[] = [];
  const env = { api: server.api("Ann"), clock };
  server.fault = () => "gone";
  await resend(left, env, (_, html) => rescued.push(html));
  assert.deepEqual(unsentRooms(), [left]);
  server.fault = () => undefined;
  await clock.pass(2000);
  assert.equal(server.text(), "Left. Seed. ");
  assert.equal(a.text(), "Left. Seed. ");
  assert.deepEqual(unsentRooms(), []);
  server.close();
  await resend(left, env, (_, html) => rescued.push(html));
  assert.deepEqual(rescued, ["Left. Seed. "]);
  assert.deepEqual(unsentRooms(), []);
});

test("everyone hears when a draft is published", async () => {
  const { server, clock, a } = await setup();
  server.close();
  assert.match(a.room.state.get().text, /Draft closed/);
  assert.equal(a.room.state.get().unsent, false);
  a.room.leave();
  await clock.pass(1000);
  assert.deepEqual(a.rescued, []);
});

test("two people who open a draft together don't double the text", async () => {
  const server = fakeRoom(),
    clock = fakeClock();
  const [a, b] = ["Ann", "Ben"].map((x) => writer(server, clock, x));
  await Promise.all([a.open(), b.open()]);
  await clock.pass(5000);
  assert.equal(server.text(), "Seed. ");
  assert.equal(a.text(), "Seed. ");
  assert.equal(b.text(), "Seed. ");
  assert.equal(a.restarts + b.restarts, 1);

  // Also when the answer to opening it was lost.
  const other = fakeRoom(),
    c = writer(other, clock, "Cat");
  let once = true;
  other.fault = (_, method) =>
    method === "POST" && once ? ((once = false), "lost") : undefined;
  await c.open();
  await clock.pass(5000);
  assert.equal(c.room.state.get().phase, "open");
  assert.equal(c.text(), "Seed. ");
  assert.equal(c.restarts, 0);
});

test("a draft waits to be joined until the server answers", async () => {
  const server = fakeRoom(),
    clock = fakeClock(),
    a = writer(server, clock, "Ann");
  server.fault = () => "gone";
  await a.open();
  assert.equal(a.room.state.get().phase, "joining");
  await clock.pass(20_000);
  server.fault = () => undefined;
  await clock.pass(31_000);
  assert.equal(a.room.state.get().phase, "open");
  assert.equal(server.text(), "Seed. ");
});

test("random typing over bad connections ends the same for everyone", async () => {
  for (let seed = 1; seed <= 80; seed++) {
    const r = random(seed);
    const { server, clock, a, b } = await setup();
    const faults: Fault[] = [
      undefined,
      undefined,
      "gone",
      "lost",
      { fail: fail(503) },
    ];
    server.fault = () => r.pick(faults);
    const words: string[] = [];
    for (let i = 0; i < 20; i++) {
      const w = r.pick([a, b]);
      const word = "w" + i + ". ";
      words.push(word);
      w.type(word, r.below(w.text().length + 1));
      if (r.chance(0.2)) server.deaf.add(r.pick(["Ann", "Ben"]));
      if (r.chance(0.2)) server.deaf.clear();
      await clock.pass(r.below(3000));
    }
    server.fault = () => undefined;
    server.deaf.clear();
    await clock.pass(40_000);
    server.reconnect();
    await clock.pass(100);
    for (const w of [a, b]) {
      assert.equal(w.text(), server.text(), "seed " + seed);
      assert.equal(w.room.state.get().text, "In sync", "seed " + seed);
    }
    const letters = [...server.text()!].sort().join("");
    assert.equal(letters, [...("Seed. " + words.join(""))].sort().join(""));
    a.room.leave();
    b.room.leave();
  }
});
