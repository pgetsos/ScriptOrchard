import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { button, capture, cut, hold, sceneText, stored, test } from "./ai-stub";

const composer = (page: Page) => page.locator("dialog.compose");
const inside = (page: Page, name: string) =>
  composer(page).getByRole("button", { name, exact: true });
const suggestion = (page: Page, n = 1) =>
  composer(page).getByLabel("Suggestion " + n, { exact: true });
const question = (page: Page) => page.locator("dialog.ask");
async function openComposer(page: Page, instruction: string) {
  await sceneText(page).fill("The tide came in.");
  await sceneText(page).press("Control+a");
  await button(page, "Writing assistant").click();
  await expect(composer(page).getByLabel("Generation model")).toHaveValue(
    "API · one",
  );
  await composer(page).getByLabel("Instruction").fill(instruction);
}

test("a stopped suggestion can be continued, retried and used", async ({
  studio: { page },
  stub,
}) => {
  await openComposer(page, "Rewrite it");
  stub.say("The sea", hold);
  await inside(page, "Generate").click();
  await expect(composer(page).locator("section .preserve").last()).toHaveText(
    "The sea",
  );
  await inside(page, "Stop").click();
  await expect(suggestion(page)).toHaveValue("The sea");
  await expect(composer(page).locator(".reply-ended")).toHaveText(
    "This text ended early.",
  );
  await expect.poll(() => stub.seen[0].closed).toBe(true);
  await capture(page, "composer-stopped");
  expect(
    (await new AxeBuilder({ page }).include("dialog.compose").analyze())
      .violations,
  ).toEqual([]);

  stub.say("came back", cut);
  await inside(page, "Continue").click();
  await expect(suggestion(page)).toHaveValue("The sea came back");
  await expect(composer(page).locator(".reply-ended")).toContainText(
    "interrupted",
  );
  expect(stub.seen[1].messages.at(-1)!.content).toContain(
    "which ended early:\nThe sea\n\nContinue your last reply",
  );
  stub.say("The water rose.");
  await inside(page, "Retry").click();
  await expect(suggestion(page)).toHaveValue("The water rose.");
  await expect(composer(page).locator(".reply-ended")).toHaveCount(0);

  // The earlier text is still there, with the writer's own changes.
  await inside(page, "Earlier answer").click();
  await expect(suggestion(page)).toHaveValue("The sea came back");
  await suggestion(page).fill("The sea came back at dusk.");
  stub.say(hold, "A third way.");
  await inside(page, "Regenerate").click();
  await expect(composer(page)).toContainText("The sea came back at dusk.");
  stub.release();
  await expect(suggestion(page)).toHaveValue("A third way.");
  const versions = composer(page).getByRole("group", { name: "Answers" });
  await expect(versions).toContainText("3 of 3");
  await inside(page, "Reject").click();
  await expect(versions).toContainText("2 of 2");
  await inside(page, "Earlier answer").click();
  await expect(suggestion(page)).toHaveValue("The sea came back at dusk.");
  await inside(page, "Accept").click();
  await expect(composer(page)).toHaveCount(0);
  await expect(sceneText(page)).toHaveText("The sea came back at dusk.");
});

test("each step is kept, and a failed one can be repeated", async ({
  studio: { page },
  stub,
}) => {
  await openComposer(page, "Plan it\n---\nWrite it from {{previous}}");
  stub.say("A storm.");
  stub.say(cut);
  await inside(page, "Generate").click();
  await expect(suggestion(page)).toHaveValue("A storm.");
  await expect(composer(page).locator(".reply-ended")).toContainText(
    "Step 1 of 2 is done.",
  );
  stub.say("Thunder broke.");
  await inside(page, "Continue").click();
  await expect(suggestion(page)).toHaveValue("Thunder broke.");
  expect(stub.seen).toHaveLength(3);
  expect(stub.seen[2].messages.at(-1)!.content).toContain(
    "Write it from A storm.",
  );
  // An error alone leaves what is there, and offers to try again.
  stub.say(cut);
  await inside(page, "Regenerate").click();
  await expect(composer(page).getByRole("alert")).toContainText(
    "Could not reach",
  );
  await expect(suggestion(page)).toHaveValue("Thunder broke.");
  stub.say("Rain.");
  stub.say("It rained.");
  await inside(page, "Retry").click();
  await expect(suggestion(page)).toHaveValue("It rained.");
  await expect(composer(page).getByRole("alert")).toHaveCount(0);
});

test("models compare side by side, and changing one keeps the other's text", async ({
  studio: { page },
  stub,
}) => {
  await openComposer(page, "Rewrite it");
  stub.say("From one.");
  await inside(page, "Generate").click();
  await expect(suggestion(page)).toHaveValue("From one.");
  await composer(page).getByLabel("Generation model").selectOption("API · two");
  stub.say("From two.");
  await inside(page, "Regenerate").click();
  await expect(suggestion(page, 1)).toHaveValue("From two.");
  await expect(suggestion(page, 2)).toHaveValue("From one.");
  await capture(page, "composer-two");
  await inside(page, "Reject").first().click();
  await expect(suggestion(page, 1)).toHaveValue("From one.");
  await inside(page, "Reject").click();
  await expect(composer(page)).toHaveCount(0);
});

test("closing during a reply asks first, and focus returns to the opener", async ({
  studio: { page, url },
  stub,
}) => {
  await openComposer(page, "Rewrite it");
  await page.keyboard.press("Escape");
  await expect(composer(page)).toHaveCount(0);
  await expect(button(page, "Writing assistant")).toBeFocused();

  await button(page, "Writing assistant").click();
  await composer(page).getByLabel("Instruction").fill("Rewrite it");
  stub.say("The sea", hold, " slept.");
  await inside(page, "Generate").click();
  await expect(composer(page)).toContainText("The sea");
  // Escape belongs to the input method while someone chooses a word.
  await composer(page)
    .getByLabel("Instruction")
    .dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await expect(question(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(question(page)).toContainText("Stop generating?");
  await question(page).getByRole("button", { name: "Keep open" }).click();
  stub.release();
  await expect(suggestion(page)).toHaveValue("The sea slept.");

  stub.say("Again", hold);
  await inside(page, "Regenerate").click();
  await expect(composer(page)).toContainText("Again");
  await composer(page).getByTitle("Close suggestions").click();
  await question(page).getByRole("button", { name: "Stop and close" }).click();
  await expect(composer(page)).toHaveCount(0);
  await expect.poll(() => stub.seen[1].closed).toBe(true);
  await expect(button(page, "Writing assistant")).toBeFocused();
  await expect(sceneText(page)).toHaveText("The tide came in.");
  expect((await stored(page, url)).snippets).toEqual([]);
});

test("on a phone, Back closes the assistant after asking", async ({
  studio: { page },
  stub,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openComposer(page, "Rewrite it");
  await page.goBack();
  await expect(composer(page)).toHaveCount(0);
  await expect(sceneText(page)).toBeVisible();
  await button(page, "Writing assistant").click();
  await composer(page).getByLabel("Instruction").fill("Rewrite it");
  stub.say("The sea came back, slowly at first", cut);
  await inside(page, "Generate").click();
  await expect(suggestion(page)).toHaveValue(/The sea/);
  await suggestion(page).scrollIntoViewIfNeeded();
  await capture(page, "composer-phone");
  expect(
    await composer(page).evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);
  await page.goBack();
  await expect(question(page)).toContainText("Discard these suggestions?");
  await question(page).getByRole("button", { name: "Keep open" }).click();
  await expect(suggestion(page)).toHaveValue(/The sea/);
});
