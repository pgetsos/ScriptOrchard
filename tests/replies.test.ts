import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addVersion,
  continueWith,
  joinReply,
  placeAnswer,
  showVersion,
  versionLimit,
  versionsOf,
} from "../src/replies.ts";
import { context } from "../server/ai.ts";
import { blank, type Message, type Project } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";

const reply = (content: string, more: Partial<Message> = {}): Message => ({
  role: "assistant",
  content,
  model: "one",
  ...more,
});
const thread = (...messages: Message[]) => ({
  id: "chat",
  title: "Harbour",
  date: "2026-01-01",
  pinned: false,
  messages,
});
const project = (...messages: Message[]): Project => ({
  ...blank(),
  chats: messages.length ? [thread(...messages)] : [],
});
const question: Message = { role: "user", content: "Who?" };

test("the rest of a reply joins its beginning", () => {
  for (const [before, after, whole] of [
    ["The harbour", "slept.", "The harbour slept."],
    ["The harbour ", "slept.", "The harbour slept."],
    ["The harbour", " slept.", "The harbour slept."],
    ["The end.", "\n\nNext", "The end.\n\nNext"],
    ["She said", ", quietly", "She said, quietly"],
    ["你好", "世界", "你好世界"],
    ["", "Start", "Start"],
  ])
    assert.equal(joinReply(before, after), whole);
});

test("another answer never replaces the one before", () => {
  const m = reply("First", { stopped: true });
  assert.deepEqual(versionsOf(m), {
    list: [{ content: "First", model: "one", stopped: true }],
    at: 0,
  });
  addVersion(m, { content: "Second", model: "two" });
  assert.equal(m.content, "Second");
  assert.equal(m.model, "two");
  assert.equal(m.stopped, undefined);
  assert.equal(versionsOf(m).at, 1);
  showVersion(m, 0);
  assert.equal(m.content, "First");
  assert.equal(m.stopped, true);
  // Continuing the first one changes that version only.
  continueWith(m, { content: "part", model: "one" });
  assert.equal(m.content, "First part");
  assert.equal(m.stopped, undefined);
  assert.deepEqual(
    m.versions!.map((x) => x.content),
    ["First part", "Second"],
  );
  // The same words from the same model are not another answer.
  addVersion(m, { content: "Second", model: "two" });
  assert.equal(m.versions!.length, 2);
  assert.equal(versionsOf(m).at, 1);
  for (let i = 0; i < 9; i++) addVersion(m, { content: "Try " + i });
  assert.equal(m.versions!.length, versionLimit);
  assert.equal(m.content, "Try 8");
  showVersion(m, 99);
  assert.equal(m.content, "Try 8");
  // Saved projects keep all of it.
  const saved = schema.parse(JSON.parse(JSON.stringify(project(question, m))));
  assert.deepEqual(saved.chats[0].messages[1], m);
});

test("an answer finds its place, whatever happened to the conversation", () => {
  const answer = { content: "Mira", model: "one" };
  const fresh = project();
  const asked = { chat: "chat", question: "Who?", kind: "new" as const };
  placeAnswer(fresh, asked, answer, "2026-01-01");
  assert.deepEqual(fresh.chats, [
    { ...thread(question, reply("Mira")), title: "Who?" },
  ]);
  placeAnswer(fresh, { ...asked, question: "Why?" }, answer, "2026-01-01");
  assert.equal(fresh.chats[0].messages.length, 4);

  const again = { ...asked, kind: "again" as const, before: "Mira" };
  const p = project(question, reply("Mira"));
  placeAnswer(p, again, { content: "Leo", model: "one" }, "");
  assert.equal(p.chats[0].messages.length, 2);
  assert.equal(p.chats[0].messages[1].versions!.length, 2);

  // Someone else asked something, or removed the conversation, meanwhile.
  const moved = project(question, reply("Mira"), question, reply("Other"));
  placeAnswer(moved, again, { content: "Leo", model: "one" }, "");
  assert.deepEqual(
    moved.chats[0].messages.map((m) => m.content),
    ["Who?", "Mira", "Who?", "Other", "Who?", "Leo"],
  );
  const gone = project();
  placeAnswer(
    gone,
    { ...again, kind: "continue", before: "Mira" },
    { content: "waits.", model: "one" },
    "",
  );
  assert.equal(gone.chats[0].messages[1].content, "Mira waits.");
});

test("asking again leaves the last answer out of the conversation", () => {
  const p = project(
    question,
    reply("Mira", { versions: [{ content: "Mira" }, { content: "Leo" }] }),
    { role: "user", content: "Why?" },
    reply("Because", { stopped: true }),
  );
  const ask = {
    rev: 1,
    scene: p.acts[0].chapters[0].scenes[0].id,
    chat: "chat",
    model: "one",
    prompt: "Why?",
    scope: "None" as const,
    extra: [],
    auto: false,
  };
  const said = (again?: boolean) =>
    context(p, { ...ask, again }).messages.slice(1);
  assert.deepEqual(said(true), [
    question,
    { role: "assistant", content: "Mira" },
    { role: "user", content: "Why?" },
  ]);
  // Providers get the text only, not how it came about.
  assert.deepEqual(said()[3], { role: "assistant", content: "Because" });
});
