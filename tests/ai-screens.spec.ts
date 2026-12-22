import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { button, capture, cut, sceneText, test } from "./ai-stub";
import { chooseWritingAndGames } from "./onboarding";

/** Checks the part of the page that is on screen in every theme. */
async function look(page: Page, name: string, part: string) {
  for (const theme of ["Midnight", "Paper", "Forest"]) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const [size, width, height] of [
      ["wide", 1536, 1024],
      ["phone", 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      const area = page.locator(part).first();
      await expect(area).toBeVisible();
      expect(
        await area.evaluate((el) => el.scrollWidth - el.clientWidth),
        name + " fits at " + width,
      ).toBeLessThanOrEqual(1);
      await capture(page, [name, theme, size].join("-").toLowerCase());
      const { violations } = await new AxeBuilder({ page })
        .include(part)
        .analyze();
      expect(
        violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]),
        [name, theme, size].join(" "),
      ).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1536, height: 1024 });
}

test("the assistant is readable on every screen", async ({
  studio: { page },
  stub,
}) => {
  test.slow();
  await button(page, "Assistant").click();
  // Without a model, Enter would open the prompt to copy instead.
  await expect(page.getByLabel("Assistant model")).toHaveValue("API · one");
  const box = page.getByPlaceholder("Ask about your writing…");
  stub.say("First.");
  await box.fill("Name the ship.");
  await box.press("Enter");
  await expect(button(page, "Regenerate")).toBeVisible();
  stub.say("The Heron waits by the", cut);
  await button(page, "Regenerate").click();
  await expect(page.locator(".reply-ended")).toBeVisible();
  await look(page, "assistant", ".assistant");
  // Closing gives focus back to where it came from.
  await box.press("Escape");
  await expect(page.locator(".assistant")).toHaveCount(0);
  await expect(button(page, "Assistant")).toBeFocused();
});

test("the writing assistant is readable on every screen", async ({
  studio: { page },
  stub,
}) => {
  test.slow();
  await sceneText(page).fill("The tide came in.");
  await sceneText(page).press("Control+a");
  await button(page, "Writing assistant").click();
  const composer = page.locator("dialog.compose");
  await composer.getByLabel("Instruction").fill("Rewrite it");
  await expect(composer.getByLabel("Generation model")).toHaveValue(
    "API · one",
  );
  const generate = composer.getByRole("button", { name: /generate/i });
  stub.say("The sea came back.");
  await generate.click();
  await expect(composer.getByLabel("Suggestion 1")).toBeVisible();
  stub.say("The water rose and", cut);
  await generate.click();
  await expect(composer.locator(".reply-ended")).toBeVisible();
  await composer.locator(".reply-ended").scrollIntoViewIfNeeded();
  await look(page, "composer", "dialog.compose");
});

test("Workshop and Review are readable on every screen", async ({
  studio: { page },
  stub,
}) => {
  test.slow();
  await sceneText(page).fill("The tide came in.");
  await button(page, "Workshop").click();
  stub.say(cut);
  await button(page, "Run for current scene").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send" })
    .click();
  await expect(button(page, "Retry job")).toBeVisible();
  await look(page, "workshop", "main");
  await button(page, "Review").click();
  stub.say("The tide has no moon", cut);
  await button(page, "Check chapters now").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send for review" })
    .click();
  await expect(
    page.getByRole("region", { name: "Plot check findings" }),
  ).toContainText("no moon");
  await look(page, "review", "main");
});

test("focus returns to the button that opened a prompt", async ({
  studio: { page },
}) => {
  await button(page, "Settings").click();
  await button(page, "AI").click();
  await button(page, "New prompt").first().click();
  await expect(page.getByLabel("Prompt name")).toBeFocused();
  await button(page, "Cancel").click();
  await expect(button(page, "New prompt").first()).toBeFocused();
});

test("keys of an input method belong to it", async ({
  studio: { page },
  stub,
}) => {
  await button(page, "Assistant").click();
  // Without a model, Enter would open the prompt to copy instead.
  await expect(page.getByLabel("Assistant model")).toHaveValue("API · one");
  const box = page.getByPlaceholder("Ask about your writing…");
  await box.fill("にほん");
  // Safari marks the last key of a composition with code 229 only.
  for (const during of [{ isComposing: true }, { keyCode: 229 }])
    for (const key of ["Enter", "Escape"])
      await box.dispatchEvent("keydown", { key, bubbles: true, ...during });
  await expect(box).toHaveValue("にほん");
  expect(stub.seen).toHaveLength(0);
  await box.press("Enter");
  await expect.poll(() => stub.seen.length).toBe(1);
  await button(page, "Close assistant").click();

  await button(page, "Writing assistant").click();
  const composer = page.locator("dialog.compose");
  await expect(composer).toBeVisible();
  for (const during of [{ isComposing: true }, { keyCode: 229 }])
    await composer
      .getByLabel("Instruction")
      .dispatchEvent("keydown", { key: "Escape", bubbles: true, ...during });
  await expect(composer).toBeVisible();
});

test("people who only read see no controls that refuse", async ({
  studio: { page, url },
  stub,
  browser,
}) => {
  await button(page, "Assistant").click();
  // Without a model, Enter would open the prompt to copy instead.
  await expect(page.getByLabel("Assistant model")).toHaveValue("API · one");
  const box = page.getByPlaceholder("Ask about your writing…");
  stub.say("The Heron.");
  await box.fill("Name the ship.");
  await box.press("Enter");
  await expect(button(page, "Regenerate")).toBeVisible();
  const headers = { "X-Writer": "1" },
    user = { name: "reader", role: "viewer", password: crypto.randomUUID() };
  expect(
    (
      await page.request.post(url + "api/accounts", { headers, data: user })
    ).ok(),
  ).toBe(true);
  const context = await browser.newContext();
  try {
    expect(
      (
        await context.request.post(url + "api/login", { headers, data: user })
      ).ok(),
    ).toBe(true);
    const other = await context.newPage();
    await other.goto(url);
    await chooseWritingAndGames(other);
    await button(other, "Assistant").click();
    const panel = other.locator(".assistant");
    await expect(panel).toContainText("Choose a conversation above");
    await expect(panel.getByRole("button", { name: "New chat" })).toHaveCount(
      0,
    );
    await other
      .getByLabel("Conversation", { exact: true })
      .selectOption({ index: 1 });
    await expect(panel.locator(".thread-answer")).toContainText("The Heron.");
    await expect(button(other, "Regenerate")).toHaveCount(0);
    await capture(other, "assistant-reader");
    await button(other, "Close assistant").click();
    await button(other, "Review").click();
    await expect(other.locator("main")).toContainText("can’t check the plot");
    await expect(button(other, "Search story memory")).toHaveCount(0);
    await expect(button(other, "Check chapters now")).toHaveCount(0);
    await capture(other, "review-reader");
  } finally {
    await context.close();
  }
});
