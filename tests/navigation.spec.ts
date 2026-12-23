import { expect } from "@playwright/test";
import { button, test, text } from "./writer";

test("the text gets the room at middle widths, unless the writer says otherwise", async ({
  writer: page,
}) => {
  const narrow = button(page, "Expand sidebar"),
    wide = button(page, "Collapse sidebar");
  await expect(wide).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(narrow).toBeVisible();
  await expect(page.locator("#outline-pane")).toBeVisible();
  const share = async () =>
    (await page.locator("#navigation").boundingBox())!.width / 1024;
  expect(await share()).toBeLessThan(0.36);
  // Every page can still be reached by name.
  await button(page, "Board").click();
  await expect(page.locator("h1")).toHaveText("Board");
  await button(page, "Manuscript").click();

  // The choice made here is kept here, and the wide layout keeps its own.
  await narrow.click();
  await expect(wide).toBeVisible();
  await page.reload();
  await expect(text(page)).toBeVisible();
  await expect(wide).toBeVisible();
  await page.setViewportSize({ width: 1536, height: 1024 });
  await wide.click();
  await expect(narrow).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(wide).toBeVisible();

  // Opening the assistant leaves room for the text as well.
  await page.setViewportSize({ width: 1180, height: 800 });
  await button(page, "Assistant").click();
  await expect(page.locator("aside.assistant")).toBeVisible();
  await expect(page.locator("#navigation")).toBeHidden();
});
