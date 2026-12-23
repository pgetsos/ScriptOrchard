import type { Page } from "@playwright/test";
import { expect, test } from "./desk.ts";

// WebKit lets a service worker answer before a test can.
test.use({ serviceWorkers: "block" });

const named = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const panel = (page: Page) =>
  page.getByRole("complementary", { name: "Scene comments" });
const thread = (page: Page, author: string) =>
  page.getByRole("article", { name: new RegExp("Comment by " + author) });
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Scene text", exact: true });

test("a commenter, an editor and the owner talk about a passage", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes(
    { id: "one", title: "One", body: "<p>The lantern went out.</p>" },
    { id: "two", title: "Two", body: "<p>Nobody lit it again.</p>" },
  );
  const cleo = await desk.join("cleo", "commenter"),
    ann = await desk.join("ann", "editor");

  // The commenter can't write in the text, and comments on a word of it.
  await expect(field(cleo)).toHaveAttribute("contenteditable", "false");
  await expect(named(cleo, "Edit selection")).toHaveCount(0);
  await field(cleo)
    .getByText("The lantern")
    .dblclick({ position: { x: 60, y: 14 } });
  await named(cleo, "Comment").click();
  await cleo.getByPlaceholder("Add a comment").fill("Which one?");
  await cleo.keyboard.press("Control+Enter");
  await expect(thread(cleo, "cleo")).toContainText("Which one?");
  await expect(cleo.getByPlaceholder("Add a comment")).toHaveValue("");
  await expect(field(cleo).locator(".annotation")).toHaveText("lantern");
  await expect(panel(cleo)).toContainText("About the whole scene");

  // The editor is typing meanwhile and hears about it at once.
  await field(ann).click();
  await ann.keyboard.press("Control+End");
  await ann.keyboard.type(" Then it was dark.");
  await named(ann, "Scene comments, 1 open, 1 new").click();
  await expect(thread(ann, "cleo")).toContainText("New");
  await expect(named(ann, "Scene comments, 1 open")).toBeVisible();
  await thread(ann, "cleo").getByRole("button", { name: "Reply" }).click();
  await ann.keyboard.type("The old one.");
  await thread(ann, "cleo").getByRole("button", { name: "Reply" }).click();
  await expect(thread(cleo, "cleo")).toContainText("The old one.");
  await expect(field(cleo)).toContainText("Then it was dark.");

  // The owner finds it in the list of the project and goes to the passage.
  await named(page, /Two/).first().click();
  await expect(desk.text).toContainText("Nobody");
  await named(page, "Scene comments").click();
  await named(page, "All scenes").click();
  const list = page.getByRole("dialog", { name: "Comments" });
  await expect(list.getByRole("region", { name: /One/ })).toContainText("ann");
  await list.getByTitle("Show in the text").click();
  await expect(list).toBeHidden();
  await expect(desk.text).toContainText("The lantern");
  await expect(desk.text.locator(".annotation[data-current]")).toHaveCount(1);
  await expect(thread(page, "cleo")).toHaveAttribute("data-current", "true");
  await thread(page, "cleo").getByRole("button", { name: "Resolve" }).click();
  await expect(thread(cleo, "cleo")).toHaveCount(0);
  await named(page, /^Resolved/).click();
  await named(page, "Reopen").click();
  await expect(thread(cleo, "cleo")).toContainText("Which one?");

  const [scene] = (await desk.project()).acts[0].chapters[0].scenes;
  expect(scene.body).toContain("Then it was dark.");
  expect(scene.comments).toMatchObject([
    {
      author: "cleo",
      body: "Which one?",
      resolved: false,
      replies: [{ author: "ann", body: "The old one." }],
    },
  ]);
});

test("a comment that could not be sent stays, and is sent once", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ id: "one", body: "<p>The tide turned.</p>" });
  await named(page, "Scene comments").click();
  const box = page.getByPlaceholder("Add a comment");
  await box.fill("Say why.");
  // The server gets it, and the answer is lost.
  let sent = 0;
  await page.route("**/api/comments", async (route) => {
    if (route.request().method() !== "POST" || sent++) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await named(page, "Post").click();
  await expect(panel(page).getByRole("alert")).toContainText("still here");
  await expect(box).toHaveValue("Say why.");
  // It is also there after the panel was closed.
  await named(page, "Close comments").click();
  await named(page, /^Scene comments/).click();
  await expect(box).toHaveValue("Say why.");
  await named(page, "Post").click();
  await expect(box).toHaveValue("");
  await expect(panel(page).getByRole("article")).toHaveCount(1);
  const [scene] = (await desk.project()).acts[0].chapters[0].scenes;
  expect(scene.comments).toHaveLength(1);
});

test("people edit and delete their own comments with the keyboard", async ({
  desk,
}) => {
  await desk.scenes({ id: "one", body: "<p>The tide turned.</p>" });
  const cleo = await desk.join("cleo", "commenter");
  await named(cleo, "Scene comments").focus();
  await cleo.keyboard.press("Enter");
  await cleo.getByPlaceholder("Add a comment").focus();
  await cleo.keyboard.type("Frist");
  await cleo.keyboard.press("Tab");
  await expect(named(cleo, "Post")).toBeFocused();
  await cleo.keyboard.press("Enter");
  const mine = thread(cleo, "cleo");
  await mine.getByRole("button", { name: "Edit your comment" }).focus();
  await cleo.keyboard.press("Enter");
  const edit = cleo.getByRole("textbox", { name: "Edit comment" });
  await expect(edit).toBeFocused();
  await edit.fill("First");
  await cleo.keyboard.press("Control+Enter");
  await expect(mine).toContainText("First");
  await mine
    .getByRole("button", { name: "Delete the comment by cleo" })
    .press("Enter");
  await named(cleo, "Delete").press("Enter");
  await expect(mine).toHaveCount(0);
});

test("a tab hears that its reader may comment from now on", async ({
  desk,
}) => {
  const vera = await desk.join("vera", "viewer");
  const role = await desk.page.request.post(desk.url + "api/accounts", {
    headers: { "X-Writer": "1" },
    data: { name: "vera", permission: "commenter", project: "main" },
  });
  expect(role.ok()).toBe(true);
  await expect(
    vera.getByText("Your access to this project changed"),
  ).toBeVisible({ timeout: 30_000 });
  await vera.reload();
  await expect(named(vera, "Scene comments")).toBeVisible();
});

test("a person's own comment is never new to them", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>The lantern went out.</p>" });
  const ann = await desk.join("ann", "editor");
  const write = async (who: Page, words: string) => {
    await who.getByPlaceholder("Add a comment").fill(words);
    await who.keyboard.press("Control+Enter");
  };
  await named(page, "Scene comments").click();
  await write(page, "Whose lantern?");
  await named(ann, "Scene comments, 1 open, 1 new").click();
  await expect(panel(ann).getByRole("article")).toHaveCount(1);
  // The text with the comment arrives before the answer to sending it.
  await ann.route("**/api/comments*", async (route) => {
    const answer = await route.fetch();
    await ann.waitForTimeout(route.request().method() === "POST" ? 2500 : 500);
    await route.fulfill({ response: answer });
  });
  await write(ann, "Which one?");
  await expect(thread(ann, "ann")).toContainText("Which one?", {
    timeout: 2000,
  });
  const news = thread(ann, "ann").getByText("New", { exact: true });
  await expect(news).toHaveCount(0);
  await expect(ann.getByPlaceholder("Add a comment")).toHaveValue("");
  await expect(news).toHaveCount(0);
  // Others see it as new.
  await expect(thread(page, "ann")).toContainText("New");
  await ann.unrouteAll({ behavior: "wait" });
});
