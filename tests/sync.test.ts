import { test } from "node:test";
import assert from "node:assert/strict";
import { createSync, type Env, type LocalCopy } from "../src/sync.ts";
import { cleanProject } from "../shared/clean.ts";
import { decide } from "../shared/conflicts.ts";
// sync.ts loads it when it is needed, and the clock here waits for no file.
import "../shared/mend.ts";
import { newScene, outline, type Project } from "../shared/model.ts";
import { apply, copy, diff, digest, same } from "../shared/patch.ts";
import { schema } from "../shared/schema.ts";
import { htmlText } from "../shared/text.ts";
import { discard } from "../shared/trash.ts";
import { fakeClock, type FakeClock } from "./clock.ts";
import { marker, random, randomEdit, sampleBook } from "./random.ts";

const refused = (status: number, message = "Refused", extra = {}) =>
  Object.assign(Error(message), { status, ...extra });
const unreachable = () => new TypeError("Failed to fetch");

/** What a request meets. "lost" stores the change but drops the reply. */
type Fault =
  | "gone"
  | "lost"
  | "hang"
  | { slow: number }
  | { fail: Error; stored?: boolean };
/** The routes that matter here, with the rules of the real server. */
function fakeServer(clock: FakeClock, first: Project) {
  const revisions = [{ id: 10, project: first }];
  const log: string[] = [];
  let id = 10;
  const server = {
    log,
    revisions,
    /** Decides what happens to each request. */
    fault: (_path: string, _method: string): Fault | undefined => undefined,
    /** What the server makes of a project before it stores it. */
    tidy: (p: Project) => p,
    role: undefined as string | undefined,
    head: () => revisions.at(-1)!,
    store(project: Project) {
      const parsed = schema.safeParse(project);
      if (!parsed.success) throw refused(400, "Invalid project data");
      // Numbers are shared with other projects, so they have gaps.
      id += 3;
      revisions.push({ id, project: copy(parsed.data) as Project });
      return id;
    },
    /** Someone else saves. */
    edit(change: (p: Project) => void) {
      const next = copy(server.head().project);
      change(next);
      return server.store(next);
    },
    answer(path: string, method: string, data: any): unknown {
      const head = server.head();
      if (method === "PUT") {
        if (data.rev !== head.id) throw refused(409, "A newer revision exists");
        let next = data.project;
        if (data.patch)
          try {
            next = apply(head.project, data.patch);
          } catch {
            throw refused(400, "Invalid project changes");
          }
        const kept = server.tidy(next);
        const rev = server.store(kept);
        return kept === next ? { rev } : { rev, project: kept };
      }
      const { role } = server;
      if (path === "project")
        return { rev: head.id, project: head.project, user: { role } };
      if (path === "history")
        return revisions.map((r) => ({ id: r.id })).reverse();
      const [, old] = path.split("history/");
      if (old) {
        const r = revisions.find((x) => String(x.id) === old);
        if (!r) throw refused(404);
        return { rev: r.id, project: r.project };
      }
      const from = Number(path.split("from=")[1]);
      const before = revisions.find((r) => r.id === from);
      return before && from <= head.id
        ? {
            rev: head.id,
            from,
            patch: diff(before.project, head.project),
            sum: digest(head.project),
            role,
          }
        : { rev: head.id, project: head.project, role };
    },
    api: (async (path, method = "GET", data, options) => {
      log.push(method + " " + path.split("?")[0]);
      const sent = JSON.parse(JSON.stringify(data ?? null));
      const fault = server.fault(path, method);
      const reply = () =>
        JSON.parse(JSON.stringify(server.answer(path, method, sent)));
      await new Promise((r) => setImmediate(r));
      if (fault === "gone") throw unreachable();
      if (fault === "lost") {
        reply();
        throw unreachable();
      }
      if (fault === "hang")
        return new Promise((_, reject) =>
          options?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          ),
        );
      if (fault && "fail" in fault) {
        if (fault.stored) reply();
        throw fault.fail;
      }
      const answer = reply();
      if (fault)
        await new Promise<void>((r) => void clock.after(fault.slow, r));
      return answer;
    }) as Env["api"],
  };
  return server;
}
function setup(options: Partial<Env> = {}, start?: Partial<LocalCopy>) {
  const clock = fakeClock(),
    base = start?.base ?? sampleBook(random(1));
  const server = fakeServer(clock, base);
  const copies: LocalCopy[] = [];
  const env: Env = {
    api: server.api,
    clock,
    user: { name: "me", role: "editor" },
    online: () => true,
    interval: () => 750,
    day: () => "2026-01-01",
    copy: { on: () => false, write: async (c) => void copies.push(c) },
    ...options,
  };
  const sync = createSync({ rev: 10, project: base, ...start }, env);
  const scene = (p: Project, n = 0) => outline(p)[n].scene;
  return {
    clock,
    server,
    sync,
    base,
    copies,
    scene,
    /** Types into a scene. */
    write(text: string, n = 0) {
      const next = copy(sync.project.get());
      scene(next, n).body = text;
      sync.change(next);
    },
    text: (n = 0) => scene(sync.project.get(), n).body,
    stored: (n = 0) => scene(server.head().project, n).body,
    puts: () => server.log.filter((x) => x.startsWith("PUT")).length,
  };
}
const p = (...list: string[]) => list.map((x) => "<p>" + x + "</p>").join("");

// Like the real server, which stores no formatting the editor doesn't know.
const odd = '<p style="color:red">',
  tidy = (p: Project) => cleanProject(p);

test("an edit is saved after a pause, as a patch", async () => {
  const s = setup();
  s.write(p("One."));
  assert.equal(s.sync.status.get(), "Editing…");
  await s.clock.pass(700);
  assert.equal(s.puts(), 0);
  await s.clock.pass(100);
  assert.equal(s.stored(), p("One."));
  assert.equal(s.sync.status.get(), "Saved");
  assert.equal(s.sync.rev, s.server.head().id);
  assert.equal(s.puts(), 1);
});

test("text typed during an outage arrives by itself, with growing pauses", async () => {
  for (const fault of [
    "gone",
    { fail: refused(502, "Request failed") },
    { fail: refused(503, "The server is restarting. Retry shortly.") },
    { fail: refused(504, "Request failed") },
    { fail: refused(500, "Request failed") },
  ] as Fault[]) {
    const s = setup();
    s.server.fault = () => fault;
    s.write(p("One."));
    await s.clock.pass(5000);
    assert.equal(s.sync.status.get(), "Unsaved");
    assert.ok(s.sync.error.get(), "says what is happening");
    s.write(p("One. Two."));
    await s.clock.pass(300_000);
    const tries = s.server.log.length;
    assert.ok(tries >= 9 && tries <= 24, tries + " tries in five minutes");
    s.server.fault = () => undefined;
    await s.clock.pass(31_000);
    assert.equal(s.stored(), p("One. Two."));
    assert.equal(s.sync.status.get(), "Saved");
    assert.equal(s.sync.error.get(), "");
    // Nothing is left over that would save again.
    const done = s.server.log.length;
    assert.equal(s.server.revisions.length, 2);
    await s.clock.pass(100_000);
    assert.equal(s.server.log.length, done);
  }
});

test("a sign that the connection is back saves at once", async () => {
  const s = setup();
  s.server.fault = () => "gone";
  s.write(p("One."));
  await s.clock.pass(60_000);
  s.server.fault = () => undefined;
  s.sync.wake();
  await s.clock.pass(0);
  assert.equal(s.stored(), p("One."));
  assert.equal(s.sync.status.get(), "Saved");
  // Without anything to save, it does nothing.
  const n = s.server.log.length;
  s.sync.wake();
  await s.clock.pass(100);
  assert.equal(s.server.log.length, n);
});

test("a short interruption is not reported", async () => {
  const s = setup();
  let first = true;
  s.server.fault = () => (first ? ((first = false), "gone") : undefined);
  const seen: string[] = [];
  s.sync.error.subscribe(() => seen.push(s.sync.error.get()));
  s.write(p("One."));
  await s.clock.pass(2000);
  assert.equal(s.stored(), p("One."));
  assert.deepEqual(seen, []);
});

test("the server can ask for a longer pause", async () => {
  const s = setup();
  s.server.fault = () => ({
    fail: refused(429, "Too many requests", { retryAfter: 90 }),
  });
  s.write(p("One."));
  await s.clock.pass(1000);
  assert.equal(s.puts(), 1);
  assert.match(s.sync.error.get(), /about 90 seconds/);
  s.server.fault = () => undefined;
  s.sync.wake();
  s.sync.leave();
  await s.clock.pass(80_000);
  assert.equal(s.puts(), 1);
  await s.clock.pass(11_000);
  assert.equal(s.stored(), p("One."));
});

test("a refusal is shown and not repeated until the text changes", async () => {
  for (const status of [400, 403, 413, 422]) {
    const s = setup();
    s.server.fault = (_, method) =>
      method === "PUT" ? { fail: refused(status, "No " + status) } : undefined;
    s.write(p("One."));
    await s.clock.pass(2000);
    // A patch that isn't accepted is sent once more as a whole project.
    const tries = status === 400 ? 2 : 1;
    assert.equal(s.puts(), tries);
    assert.equal(s.sync.status.get(), "Unsaved");
    assert.match(
      s.sync.error.get(),
      status === 400
        ? /can’t store your last change.* download a copy/
        : RegExp("^No " + status),
    );
    s.sync.wake();
    await s.clock.pass(200_000);
    assert.equal(s.puts(), tries);
    s.server.fault = () => undefined;
    s.write(p("Two."));
    await s.clock.pass(1000);
    assert.equal(s.stored(), p("Two."));
    assert.equal(s.sync.error.get(), "");
  }
});

test("words typed after a change that can't be stored are kept", async () => {
  // One id twice, however that happened: it is put right by itself.
  let s = setup();
  const twice = copy(s.sync.project.get());
  twice.acts[1].chapters[0].scenes.push({
    ...copy(s.scene(twice)),
    body: p("Second."),
  });
  s.sync.change(twice);
  await s.clock.pass(1000);
  s.write(p("Typed after."));
  await s.clock.pass(1000);
  assert.equal(s.sync.status.get(), "Saved");
  assert.equal(s.sync.error.get(), "");
  assert.equal(s.stored(), p("Typed after."));
  assert.equal(
    outline(s.server.head().project).filter(
      (r) => r.scene.body === p("Second."),
    ).length,
    1,
  );

  // Anything else is said at once, and goes to the copy on this device.
  s = setup({
    copy: { on: () => true, write: async (c) => void s.copies.push(c) },
  });
  const before = s.sync.project.get();
  s.sync.change({ ...before, deadline: "tomorrow" });
  await s.clock.pass(1000);
  assert.match(s.sync.error.get(), /can’t store your last change/);
  s.write(p("Typed after."));
  await s.clock.pass(5000);
  assert.equal(s.sync.status.get(), "Unsaved");
  assert.equal(s.scene(s.copies.at(-1)!.project).body, p("Typed after."));
  // Undo of the change is enough.
  s.sync.change({ ...s.sync.project.get(), deadline: undefined });
  await s.clock.pass(1000);
  assert.equal(s.stored(), p("Typed after."));
  assert.equal(s.sync.error.get(), "");
});

test("an expired session keeps the text and saves after signing in", async () => {
  const s = setup();
  s.server.fault = () => ({ fail: refused(401, "Sign in to continue") });
  s.write(p("One."));
  await s.clock.pass(100_000);
  assert.equal(s.puts(), 1);
  assert.equal(s.sync.error.get(), "Sign in to continue");
  assert.equal(s.text(), p("One."));
  s.server.fault = () => undefined;
  await s.sync.save();
  assert.equal(s.stored(), p("One."));
});

test("a lost reply is recognised, whatever happened since", async () => {
  // Nothing else happened.
  let s = setup();
  let once = true;
  const loseOnce = (_: string, method: string): Fault | undefined =>
    method === "PUT" && once ? ((once = false), "lost") : undefined;
  s.server.fault = loseOnce;
  s.write(p("One."));
  await s.clock.pass(3000);
  assert.equal(s.server.revisions.length, 2);
  assert.equal(s.sync.status.get(), "Saved");

  // The writer kept typing in the same sentence.
  s = setup();
  once = true;
  s.server.fault = loseOnce;
  s.write(p("One is"));
  await s.clock.pass(760);
  s.write(p("One is here."));
  await s.clock.pass(3000);
  assert.equal(s.stored(), p("One is here."));
  assert.equal(s.server.revisions.length, 3);
  assert.equal(s.sync.project.get().conflicts, undefined);

  // The connection stayed away, the writer typed on, and someone else saved.
  s = setup();
  let away = false;
  s.server.fault = (_, method) => {
    if (away) return "gone";
    if (method === "PUT") away = true;
    return method === "PUT" ? "lost" : undefined;
  };
  s.write(p("One is"));
  await s.clock.pass(5000);
  s.write(p("One is here."));
  await s.clock.pass(20_000);
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  s.server.edit((x) => (s.scene(x, 2).summary = "Theirs too."));
  s.server.fault = () => undefined;
  await s.clock.pass(31_000);
  assert.equal(s.stored(), p("One is here."));
  assert.equal(s.stored(1), p("Theirs."));
  assert.equal(s.server.head().project.conflicts, undefined);
  assert.equal(s.sync.status.get(), "Saved");
});

test("a gateway error after the change was stored doesn't double it", async () => {
  const s = setup();
  let n = 0;
  s.server.fault = (_, method) =>
    method === "PUT" && n++ < 1
      ? { fail: refused(502), stored: true }
      : undefined;
  s.write(p("One.", "Two."));
  await s.clock.pass(5000);
  assert.equal(s.stored(), p("One.", "Two."));
  assert.equal(s.server.revisions.length, 2);
});

test("an answer that never comes doesn't block saving", async () => {
  const s = setup();
  s.server.fault = (_, method) => (method === "PUT" ? "hang" : undefined);
  s.write(p("One."));
  await s.clock.pass(2000);
  assert.equal(s.sync.status.get(), "Saving…");
  s.server.fault = () => undefined;
  await s.clock.pass(70_000);
  assert.equal(s.stored(), p("One."));
  assert.equal(s.sync.status.get(), "Saved");
});

test("typing during a slow save is saved next, one request at a time", async () => {
  const s = setup();
  s.server.fault = () => ({ slow: 4000 });
  s.write(p("One."));
  await s.clock.pass(1000);
  s.write(p("One. Two."));
  await s.clock.pass(1000);
  s.write(p("One. Two. Three."));
  assert.equal(s.puts(), 1);
  await s.clock.pass(3000);
  assert.equal(s.puts(), 2);
  await s.clock.pass(5000);
  assert.equal(s.stored(), p("One. Two. Three."));
  assert.equal(s.server.revisions.length, 3);
  assert.equal(s.sync.status.get(), "Saved");
});

test("a save that waited for a failed one has its own try", async () => {
  const s = setup();
  let n = 0;
  s.server.fault = (_, method) =>
    method === "PUT" && !n++ ? { fail: refused(403, "Not now") } : undefined;
  s.write(p("One."));
  const first = s.sync.save(),
    second = s.sync.save("Snapshot");
  await assert.rejects(first, /Not now/);
  assert.equal(await second, s.server.head().id);
  assert.equal(s.stored(), p("One."));
});

test("someone else's save merges, and a clash becomes a question", async () => {
  const s = setup();
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  s.write(p("Mine."));
  await s.clock.pass(1000);
  assert.equal(s.stored(), p("Mine."));
  assert.equal(s.stored(1), p("Theirs."));
  assert.equal(s.text(1), p("Theirs."));
  assert.equal(s.sync.status.get(), "Saved");

  s.server.edit((x) => (s.scene(x).body = p("Theirs now.")));
  s.write(p("Mine now."));
  await s.clock.pass(1000);
  // Saving goes on, and both versions are on the server.
  assert.equal(s.sync.status.get(), "Saved");
  assert.equal(s.sync.error.get(), "");
  const { project } = s.server.head();
  assert.equal(s.scene(project).body, p("Theirs now."));
  assert.equal(project.conflicts!.length, 1);
  assert.equal(project.conflicts![0].author, "me");
  const next = copy(s.sync.project.get());
  decide(next, project.conflicts![0].id, "mine");
  s.sync.change(next);
  await s.clock.pass(1000);
  assert.equal(s.stored(), p("Mine now."));
  assert.equal(s.server.head().project.conflicts, undefined);
});

test("a scene knows whether its text came from the server", async () => {
  const s = setup();
  const [mine, other] = [0, 1].map((n) => s.scene(s.base, n).id);
  s.write(p("Mine."));
  await s.clock.pass(1000);
  assert.equal(s.stored(), p("Mine."));
  assert.equal(s.sync.arrivals(mine), 0, "written here");

  // Theirs arrives with the next save. Only that scene counts.
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  s.write(p("Mine again."));
  await s.clock.pass(1000);
  assert.equal(s.text(1), p("Theirs."));
  assert.equal(s.sync.arrivals(mine), 0);
  assert.equal(s.sync.arrivals(other), 1);

  // Written in the same scene on both sides, and typed on before it is shown.
  s.write(p("One.", "Two."));
  await s.clock.pass(1000);
  s.server.edit((x) => (s.scene(x).body = p("One.", "Two.", "Three.")));
  s.write(p("Zero.", "One.", "Two."));
  await s.clock.pass(1000);
  s.write(p("Zero, too.", "One.", "Two.", "Three."));
  assert.equal(s.sync.arrivals(mine), 1);
  assert.equal(s.sync.arrivals("unknown"), 0);
});

test("the status never sticks when loading the other version fails", async () => {
  const s = setup();
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  s.server.fault = (_, method) => (method === "GET" ? "gone" : undefined);
  s.write(p("Mine."));
  await s.clock.pass(3000);
  assert.equal(s.sync.status.get(), "Unsaved");
  s.server.fault = () => undefined;
  await s.clock.pass(31_000);
  assert.equal(s.stored(), p("Mine."));
  assert.equal(s.stored(1), p("Theirs."));
});

test("news from the server arrives as changes, checked before use", async () => {
  const s = setup();
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  const same0 = s.sync.project.get().acts[1];
  await s.sync.hear(s.server.head().id);
  assert.equal(s.text(1), p("Theirs."));
  assert.deepEqual(s.server.log, ["GET project/changes"]);
  // Everything else is still the same object, so nothing else renders.
  assert.equal(s.sync.project.get().acts[1], same0);
  assert.equal(s.sync.status.get(), "Saved");

  // A patch that doesn't lead to the right text is not used.
  const answer = s.server.answer;
  s.server.answer = (path, method, data) => {
    const reply = answer(path, method, data) as any;
    if (reply.sum) reply.patch = [{ p: ["title"], v: "Wrong" }];
    return reply;
  };
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs again.")));
  await s.sync.hear(s.server.head().id);
  assert.equal(s.text(1), p("Theirs again."));
  assert.notEqual(s.sync.project.get().title, "Wrong");
  // An older server doesn't have the route.
  s.server.answer = (path, method, data) => {
    if (path.includes("changes")) throw refused(404);
    return answer(path, method, data);
  };
  for (const text of [p("Third."), p("Fourth.")]) {
    s.server.edit((x) => (s.scene(x, 1).body = text));
    await s.sync.hear(s.server.head().id);
    assert.equal(s.text(1), text);
  }
  assert.equal(
    s.server.log.filter((x) => x.includes("changes")).length,
    3,
    "asked only once more",
  );
});

test("news during a save or while typing never costs a word", async () => {
  const s = setup();
  s.server.fault = (path) =>
    path.includes("changes") ? { slow: 3000 } : { slow: 500 };
  s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
  const hearing = s.sync.hear(s.server.head().id);
  await s.clock.pass(100);
  s.write(p("Mine."));
  // Text that an editor hasn't handed over yet.
  s.sync.defer("scene", () => s.write(p("Mine, longer.")));
  await s.clock.pass(20_000);
  await hearing;
  assert.equal(s.stored(), p("Mine, longer."));
  assert.equal(s.stored(1), p("Theirs."));
  assert.equal(s.sync.project.get(), s.sync.saved);
});

test("a server that went back asks before anything is written", async () => {
  const s = setup();
  s.write(p("Second."));
  await s.clock.pass(1000);
  s.server.revisions.pop();
  s.write(p("Third."));
  await s.clock.pass(60_000);
  assert.equal(s.sync.restored, true);
  assert.equal(s.sync.status.get(), "Unsaved");
  assert.equal(s.server.revisions.length, 1);
  const puts = s.puts();
  s.sync.wake();
  s.sync.leave();
  await assert.rejects(s.sync.save(), /Compare/);
  assert.equal(s.puts(), puts);
  const choosing = s.sync.choose(true);
  await s.clock.pass(100);
  assert.equal(await choosing, undefined);
  assert.equal(s.stored(), p("Third."));
  assert.equal(s.sync.status.get(), "Saved");

  // An idle tab notices too, and can take the server's version.
  s.server.revisions.pop();
  await s.sync.hear(s.server.head().id);
  assert.equal(s.sync.restored, true);
  await s.sync.choose(false);
  assert.equal(s.text(), s.stored());
  assert.equal(s.sync.restored, false);
});

test("a revision number used again doesn't mix two texts", async () => {
  const s = setup();
  s.write(p("Second."));
  await s.clock.pass(1000);
  // While this tab slept, the database went back and someone else saved.
  const at = s.sync.rev;
  s.server.revisions.pop();
  s.server.edit((x) => {
    x.acts[0].chapters[0].scenes.unshift({ ...newScene(), title: "New" });
    x.title = "Theirs";
  });
  s.server.head().id = at;
  s.write(p("Third."), 1);
  await s.sync.verify();
  assert.equal(s.sync.restored, true);
  assert.equal(s.puts(), 1);
  await s.sync.choose(false);
  assert.equal(s.sync.project.get().title, "Theirs");
  assert.equal(s.scene(s.sync.project.get()).title, "New");

  // A save after an outage checks it first.
  s.server.fault = () => "gone";
  s.write(p("Fourth."), 1);
  await s.clock.pass(5000);
  const now = s.sync.rev;
  s.server.revisions.pop();
  s.server.edit((x) => (s.scene(x, 2).body = p("Someone else.")));
  s.server.head().id = now;
  s.server.fault = () => undefined;
  await s.clock.pass(31_000);
  assert.equal(s.sync.restored, true);
  assert.equal(s.stored(2), p("Someone else."));
});

test("with a copy on this device, an outage says so and loses nothing", async () => {
  let written: LocalCopy | undefined;
  const s = setup({
    online: () => false,
    copy: { on: () => true, write: async (c) => void (written = c) },
  });
  s.server.fault = () => "gone";
  s.write(p("One."));
  await s.clock.pass(1000);
  assert.equal(s.sync.status.get(), "Saved offline");
  assert.equal(s.sync.error.get(), "Waiting to sync");
  s.write(p("One. Two."));
  assert.equal(s.sync.status.get(), "Editing…");
  await s.clock.pass(1600);
  assert.equal(s.sync.status.get(), "Saved offline");
  assert.equal(s.scene(written!.project).body, p("One. Two."));
  assert.equal(written!.base, s.base);

  // The tab is closed. Later the copy opens in a new one.
  const t = setup({}, written);
  assert.equal(t.sync.status.get(), "Saved offline");
  t.server.edit((x) => (t.scene(x, 1).body = p("Theirs.")));
  t.sync.start();
  await t.clock.pass(100);
  assert.equal(t.stored(), p("One. Two."));
  assert.equal(t.stored(1), p("Theirs."));
  assert.equal(t.sync.status.get(), "Saved");
});

test("a hidden page saves at once and asks the browser to finish it", async () => {
  const kept: unknown[] = [];
  const s = setup();
  const env = { ...s };
  const sync = createSync(
    { rev: 10, project: s.base },
    {
      api: (path, method, data, options) => {
        if (method === "PUT") kept.push(options?.keepalive);
        return s.server.api(path, method, data, options);
      },
      clock: s.clock,
      user: { name: "me", role: "editor" },
      online: () => true,
      interval: () => 60_000,
      day: () => "2026-01-01",
      copy: { on: () => false, write: async () => {} },
    },
  );
  const next = copy(s.base);
  env.scene(next).body = p("Last words.");
  sync.defer("scene", () => sync.change(next));
  sync.leave();
  await s.clock.pass(0);
  assert.equal(s.stored(), p("Last words."));
  assert.deepEqual(kept, [true]);
});

test("two writers with bad connections end up with the same project", async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed),
      clock = fakeClock(),
      base = sampleBook(r);
    const server = fakeServer(clock, base);
    const faults: (() => Fault | undefined)[] = [
      () => undefined,
      () => undefined,
      () => "gone",
      () => "lost",
      () => ({ fail: refused(503) }),
      () => ({ fail: refused(502), stored: true }),
      () => ({ slow: r.below(3000) }),
    ];
    server.fault = () => r.pick(faults)();
    if (seed % 2) server.tidy = tidy;
    const tabs = ["one", "two"].map((name) =>
      createSync(
        { rev: 10, project: base },
        {
          api: server.api,
          clock,
          user: { name, role: "editor" },
          online: () => true,
          interval: () => 750,
          day: () => "2026-01-01",
          copy: { on: () => false, write: async () => {} },
        },
      ),
    );
    const typed = new Set<string>();
    for (let step = 0; step < 14; step++) {
      const tab = r.pick(tabs);
      const next = copy(tab.project.get());
      // Only additions, so every one of them has to turn up at the end.
      const word = marker();
      typed.add(word);
      const { scene, chapter } = r.pick(outline(next));
      r.pick([
        () => (scene.body += p(word)),
        () => (scene.body += odd + word + "</p>"),
        () => (scene.body = p(word) + scene.body),
        () => (scene.title = word),
        () => chapter.scenes.push({ ...newScene(), title: word }),
        () => {
          randomEdit(next, random(seed + step));
          scene.body += p(word);
        },
      ])();
      // What this writer removed or wrote over is gone on purpose.
      const [before, after] = [tab.project.get(), next].map((x) =>
        JSON.stringify(x),
      );
      for (const w of typed)
        if ((w === word || before.includes(w)) && !after.includes(w))
          typed.delete(w);
      tab.change(next);
      await clock.pass(r.below(2500));
      if (r.chance(0.4)) {
        const other = r.pick(tabs);
        void other.hear(server.head().id).catch(() => {});
      }
    }
    server.fault = () => undefined;
    for (let i = 0; i < 4; i++) {
      await clock.pass(40_000);
      for (const tab of tabs) await tab.hear(server.head().id);
    }
    const [a, b] = tabs.map((t) => t.project.get());
    assert.ok(same(a, b), "seed " + seed + ": both see the same");
    assert.ok(same(a, server.head().project), "seed " + seed + ": it is saved");
    assert.deepEqual(
      tabs.map((t) => t.status.get()),
      ["Saved", "Saved"],
    );
    const all = JSON.stringify(a);
    for (const word of typed)
      assert.ok(all.includes(word), "seed " + seed + ": lost " + word);
  }
});

test("typing on while requests hang doesn't pile up saves", async () => {
  const s = setup();
  s.server.fault = () => "hang";
  for (let i = 0; i < 60; i++) {
    s.write(p("Text " + i));
    await s.clock.pass(1000);
  }
  await s.clock.pass(60_000);
  assert.ok(s.server.log.length <= 6, s.server.log.length + " requests");
  s.server.fault = () => undefined;
  await s.clock.pass(100_000);
  assert.equal(s.stored(), p("Text 59"));
  assert.equal(s.sync.status.get(), "Saved");
});

test("a page that closes during a save still sends the last words", async () => {
  for (const first of ["hang", "lost", { slow: 2000 }] as Fault[]) {
    const s = setup();
    let n = 0;
    s.server.fault = (_, method) =>
      method === "PUT" && !n++ ? first : undefined;
    s.write(p("One."));
    await s.clock.pass(750);
    s.write(p("One. Two."));
    s.sync.leave();
    s.sync.leave();
    await s.clock.pass(0);
    // Whichever request won, going on afterwards ends with the same text.
    await s.clock.pass(100_000);
    assert.equal(s.stored(), p("One. Two."));
    assert.equal(s.sync.project.get().conflicts, undefined);
    assert.equal(s.sync.status.get(), "Saved");
  }
});

test("saving continues from what the server made of the text", async () => {
  const s = setup();
  s.server.tidy = tidy;
  s.write(odd + "One.</p>");
  await s.clock.pass(1000);
  assert.equal(s.stored(), p("One."));
  assert.equal(s.text(), p("One."));
  assert.equal(s.sync.status.get(), "Saved");
  await s.clock.pass(60_000);
  assert.equal(s.puts(), 1, "nothing is left to save");
});

test("text typed while the server tidies stays, without a question", async () => {
  const big = "<p>One <blink>big</blink> day";
  for (const [first, typed, result] of [
    // In the sentence that is tidied, after it and in another scene.
    [odd + "One.</p>", odd + "One and more.</p>", p("One and more.")],
    [big + ".</p>", big + " and more.</p>", p("One big day and more.")],
    [odd + "One.</p>", odd + "One.</p><p>Two.</p>", p("One.", "Two.")],
    [odd + "One.</p>", undefined, p("One.")],
  ]) {
    const s = setup();
    s.server.tidy = tidy;
    s.server.fault = (_, method) =>
      method === "PUT" ? { slow: 2000 } : undefined;
    s.write(first!);
    await s.clock.pass(1000);
    assert.equal(s.sync.status.get(), "Saving…");
    if (typed) s.write(typed);
    else s.write(p("Elsewhere."), 1);
    const shown = s.text();
    await s.clock.pass(1800);
    // What was typed is still there as soon as the answer comes.
    assert.ok(htmlText(s.text()).includes(htmlText(shown)));
    await s.clock.pass(20_000);
    assert.equal(s.stored(), result);
    assert.equal(s.text(), result);
    if (!typed) assert.equal(s.stored(1), p("Elsewhere."));
    assert.equal(s.sync.project.get().conflicts, undefined);
    assert.equal(s.sync.status.get(), "Saved");
  }
});

test("a scene deleted while the server tidies it stays deleted", async () => {
  const s = setup();
  s.server.tidy = tidy;
  s.server.fault = (_, method) =>
    method === "PUT" ? { slow: 2000 } : undefined;
  const { id } = s.scene(s.base);
  s.write(odd + "One.</p>");
  await s.clock.pass(1000);
  const next = copy(s.sync.project.get());
  discard(next, id);
  s.sync.change(next);
  await s.clock.pass(30_000);
  const { project } = s.server.head();
  assert.ok(!outline(project).some((r) => r.scene.id === id));
  assert.equal(project.trash!.filter((x) => x.item.id === id).length, 1);
  assert.equal(project.conflicts, undefined);
  assert.equal(s.sync.status.get(), "Saved");
});

test("a lost reply is recognised when the server tidied the text", async () => {
  for (const others of [false, true]) {
    const s = setup();
    s.server.tidy = tidy;
    let lose = true;
    s.server.fault = (_, method) =>
      method === "PUT" && lose ? "lost" : lose ? "gone" : undefined;
    s.write(odd + "One.</p>");
    await s.clock.pass(1000);
    s.write(odd + "One, two.</p>");
    if (others) s.server.edit((x) => (s.scene(x, 1).body = p("Theirs.")));
    lose = false;
    await s.clock.pass(60_000);
    assert.equal(s.stored(), p("One, two."));
    assert.equal(s.text(), p("One, two."));
    if (others) assert.equal(s.text(1), p("Theirs."));
    assert.equal(s.sync.project.get().conflicts, undefined);
    assert.equal(s.sync.status.get(), "Saved");
  }
});

test("a reader's copy never reaches a page that was opened for writing", async () => {
  for (const whole of [false, true]) {
    const s = setup();
    s.server.role = "editor";
    s.server.edit((x) => (s.scene(x).body = p("Theirs.")));
    await s.sync.hear(s.server.head().id);
    assert.equal(s.text(), p("Theirs."));

    s.server.role = "viewer";
    if (whole)
      s.server.fault = (path) =>
        path.startsWith("project/changes")
          ? { fail: refused(403, "Reload the whole project.") }
          : undefined;
    // Readers get no notes, chats or conflicts.
    s.server.edit((x) => (x.snippets = []));
    const before = s.sync.project.get();
    await assert.rejects(s.sync.hear(s.server.head().id), /access/);
    assert.equal(s.sync.project.get(), before);
    assert.match(s.sync.error.get(), /access to this project changed/);
    assert.equal(s.sync.sameAccess("viewer"), false);
    assert.equal(s.sync.sameAccess("editor"), true);
  }
});
