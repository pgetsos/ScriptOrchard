import { expect, type Page } from "@playwright/test";
import {
  button,
  capture,
  cut,
  hold,
  limit,
  sceneText,
  stored,
  test,
} from "./ai-stub";

const box = (page: Page) =>
  page.getByRole("textbox", { name: "Message", exact: true });
const replies = (page: Page) => page.locator(".reply-body");
const notice = (page: Page) => page.locator(".chat-notice");
async function ask(page: Page, question: string) {
  await box(page).fill(question);
  await box(page).press("Enter");
}
async function openAssistant(page: Page) {
  await button(page, "Assistant").click();
  await expect(page.getByLabel("Assistant model")).toHaveValue("API · one");
}
const last = <T>(list: T[]) => list[list.length - 1];

test("what is typed the moment the assistant opens stays", async ({
  studio: { page },
}) => {
  await page.evaluate(() => {
    const drawn = new MutationObserver(() => {
      const box = document.querySelector<HTMLTextAreaElement>(
        ".assistant textarea",
      );
      if (!box) return;
      drawn.disconnect();
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(box, "How does");
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    drawn.observe(document.body, { childList: true, subtree: true });
  });
  await openAssistant(page);
  await expect(box(page)).toHaveValue("How does");
});

test("a stopped reply is kept and can be continued", async ({
  studio: { page, url },
  stub,
}) => {
  await openAssistant(page);
  stub.say("The harbour slept", hold);
  await ask(page, "How does it begin?");
  await expect(replies(page)).toHaveText("The harbour slept");
  await button(page, "Stop").click();
  await expect(page.locator(".reply-ended")).toBeVisible();
  await expect(replies(page)).toHaveText("The harbour slept");
  await expect(page.locator(".thread-question")).toHaveText(
    /How does it begin\?/,
  );
  // The endpoint hears about it too.
  await expect.poll(() => stub.seen[0].closed).toBe(true);
  await expect(box(page)).toHaveValue("");
  await expect(box(page)).toBeFocused();
  await capture(page, "assistant-stopped");

  stub.say("under", hold, " the fog.");
  await button(page, "Continue").click();
  await expect(replies(page)).toHaveText("The harbour slept under");
  stub.release();
  await expect(replies(page)).toHaveText("The harbour slept under the fog.");
  await expect(page.locator(".reply-ended")).toHaveCount(0);
  await expect(button(page, "Continue")).toHaveCount(0);
  // The model saw its own beginning, and was asked for the rest only.
  const { messages } = last(stub.seen);
  expect(messages.slice(-3, -1)).toEqual([
    { role: "user", content: "How does it begin?" },
    { role: "assistant", content: "The harbour slept" },
  ]);
  expect(last(messages).content).toMatch(/^Continue your last reply/);
  await expect
    .poll(async () => (await stored(page, url)).chats[0].messages)
    .toEqual([
      { role: "user", content: "How does it begin?" },
      {
        role: "assistant",
        content: "The harbour slept under the fog.",
        model: "API · one",
      },
    ]);
});

test("a broken connection keeps the text, and Retry adds an answer", async ({
  studio: { page, url },
  stub,
}) => {
  await openAssistant(page);
  stub.say("Mira waits", cut);
  await ask(page, "What does Mira do?");
  await expect(page.locator(".reply-ended")).toBeVisible();
  await expect(replies(page)).toHaveText("Mira waits");
  await expect(notice(page)).toContainText("interrupted");
  stub.say("Mira leaves.");
  await button(page, "Retry").click();
  await expect(replies(page)).toHaveText("Mira leaves.");
  await expect(page.locator(".thread-question")).toHaveCount(1);
  // The question was asked again as if for the first time.
  expect(last(stub.seen).messages.slice(1)).toEqual([
    { role: "user", content: "What does Mira do?" },
  ]);
  await button(page, "Earlier answer").click();
  await expect(replies(page)).toHaveText("Mira waits");
  await expect(button(page, "Continue")).toBeVisible();
  await expect
    .poll(async () => (await stored(page, url)).chats[0].messages[1])
    .toEqual({
      role: "assistant",
      content: "Mira waits",
      model: "API · one",
      stopped: true,
      versions: [
        { content: "Mira waits", model: "API · one", stopped: true },
        { content: "Mira leaves.", model: "API · one" },
      ],
    });
  // Without any text there is nothing to keep, and the question stays.
  stub.say(cut);
  await ask(page, "And then?");
  await expect(notice(page)).toContainText("Could not reach");
  await expect(box(page)).toHaveValue("And then?");
  await expect(replies(page)).toHaveCount(1);
});

test("Regenerate keeps the earlier answers to go back to", async ({
  studio: { page, url },
  stub,
}) => {
  await openAssistant(page);
  stub.say("First.");
  await ask(page, "Name the ship.");
  await expect(replies(page)).toHaveText("First.");
  await expect(page.locator(".reply-versions")).toHaveCount(0);

  // The answer stays on screen until another one arrives.
  stub.say(hold, "Second", hold, " choice.");
  await button(page, "Regenerate").click();
  await expect(button(page, "Stop")).toBeVisible();
  await expect(replies(page)).toHaveText("First.");
  stub.release();
  await expect(replies(page)).toHaveText("Second");
  stub.release();
  await expect(replies(page)).toHaveText("Second choice.");
  const versions = page.getByRole("group", { name: "Answers" });
  await expect(versions).toContainText("2 of 2");
  await expect(button(page, "Later answer")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await capture(page, "assistant-versions");

  // A failed attempt changes nothing.
  stub.say(cut);
  await button(page, "Regenerate").click();
  await expect(notice(page)).toContainText("Could not reach");
  await expect(replies(page)).toHaveText("Second choice.");
  await expect(versions).toContainText("2 of 2");

  await button(page, "Earlier answer").press("Enter");
  await expect(replies(page)).toHaveText("First.");
  await expect(versions).toContainText("1 of 2");
  await expect(button(page, "Earlier answer")).toBeFocused();
  // The conversation goes on from the answer that is shown.
  stub.say("The Heron.", limit);
  await ask(page, "Shorter.");
  await expect(replies(page)).toHaveCount(2);
  await expect(notice(page)).toContainText("output limit");
  await expect(button(page, "Continue")).toHaveCount(1);
  expect(
    last(stub.seen)
      .messages.slice(1)
      .map((m) => m.content),
  ).toEqual(["Name the ship.", "First.", "Shorter."]);
  await expect(button(page, "Saved")).toBeVisible();
  await page.reload();
  await button(page, "Assistant").click();
  await page
    .getByLabel("Conversation", { exact: true })
    .selectOption({ index: 1 });
  await expect(replies(page).first()).toHaveText("First.");
  await expect(page.locator(".reply-versions")).toContainText("1 of 2");
  expect((await stored(page, url)).chats).toHaveLength(1);
});

test("a reply goes on while the panel is closed or in focus mode", async ({
  studio: { page },
  stub,
}) => {
  await openAssistant(page);
  stub.say("Under", hold, " the pier.");
  await ask(page, "Where is the key?");
  await expect(replies(page)).toHaveText("Under");
  await sceneText(page).click();
  await button(page, "Focus mode").click();
  await expect(page.locator(".assistant")).toHaveCount(0);
  stub.release();
  await page.keyboard.press("Escape");
  await expect(replies(page)).toHaveText("Under the pier.");
  await expect(page.locator(".reply-ended")).toHaveCount(0);
});

test("switching project keeps what arrived of a reply", async ({
  studio: { page, url },
  stub,
}) => {
  const created = await page.request.post(url + "api/projects", {
    headers: { "X-Writer": "1" },
    data: { title: "Second book" },
  });
  const { id } = await created.json();
  await openAssistant(page);
  stub.say("Half an answer", hold);
  await ask(page, "What now?");
  await expect(replies(page)).toHaveText("Half an answer");
  await button(page, "Projects").first().click();
  await page
    .getByRole("main")
    .getByRole("button", { name: /Second book/ })
    .first()
    .click();
  await page.waitForURL((to) => to.href.includes(id));
  await expect.poll(() => stub.seen[0].closed).toBe(true);
  const [chat] = (await stored(page, url)).chats;
  expect(chat.messages).toEqual([
    { role: "user", content: "What now?" },
    {
      role: "assistant",
      content: "Half an answer",
      model: "API · one",
      stopped: true,
    },
  ]);
  expect((await stored(page, url, id)).chats).toEqual([]);

  // Leaving by the address bar keeps it as well.
  await page.goto(url);
  await openAssistant(page);
  stub.say("Another half", hold);
  await ask(page, "And now?");
  await expect(replies(page)).toHaveText("Another half");
  await page.goto("about:blank");
  await expect
    .poll(async () => (await stored(page, url)).chats[0].messages[1].content)
    .toBe("Another half");
});

test("a reply never lands in a project imported meanwhile", async ({
  studio: { page, url },
  stub,
}) => {
  const other = await stored(page, url);
  other.title = "Imported book";
  await openAssistant(page);
  stub.say("About the old book", hold, ", and more.");
  await ask(page, "What is it about?");
  await expect(replies(page)).toHaveText("About the old book");
  await button(page, "Export").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "other.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(other)),
  });
  await page.getByRole("radio", { name: /^In place of/ }).check();
  await button(page, "Import project").click();
  await expect.poll(() => stub.seen[0].closed).toBe(true);
  await expect(button(page, "Saved")).toBeVisible();
  const now = await stored(page, url);
  expect(now.title).toBe("Imported book");
  expect(now.chats).toEqual([]);
  await openAssistant(page);
  await expect(replies(page)).toHaveCount(0);
});
