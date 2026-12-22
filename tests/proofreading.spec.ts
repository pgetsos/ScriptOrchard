import { expect } from "@playwright/test";
import { capture, sceneText, test } from "./ai-stub";

// WebKit can bypass page.route once a service worker takes control of the page.
test.use({ serviceWorkers: "block" });

test("proofreading says when it can't check a scene, and why", async ({
  studio: { page },
}) => {
  const card = page.getByRole("region", { name: "Proofreading" });
  await sceneText(page).fill("今天天气很好。我们去海边散步吧。");
  await page.keyboard.press("F7");
  await expect(card).toContainText(
    "This scene is in a language that can’t be checked.",
  );
  await expect(card).not.toContainText("No spelling or grammar findings");
  await capture(page, "proof-foreign");

  await sceneText(page).fill("The tide came in.");
  await sceneText(page).press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("今天天气很好。");
  await expect(card).toContainText("Checked in English.");
  await expect(card).toContainText("Some text is in a language that can’t");

  await page.route("**/api/proof*", (route) =>
    route.fulfill({ status: 503, json: { error: "Proofreading is busy." } }),
  );
  await sceneText(page).fill("The tide went out.");
  await expect(card).toContainText("Proofreading is busy.");
  await page.unroute("**/api/proof*");
  await card.getByRole("button", { name: "Try again" }).click();
  await expect(card).toContainText("No spelling or grammar findings");
});
