import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { button, capture, cut, hold, sceneText, stored, test } from "./ai-stub";

test("a plot check goes on while someone writes, and continues later", async ({
  studio: { page, url },
  stub,
}) => {
  await sceneText(page).fill("The lamp was red.");
  await expect
    .poll(async () => JSON.stringify(await stored(page, url)))
    .toContain("The lamp was red.");
  const other = await page.context().newPage();
  await other.goto(url);
  await expect(sceneText(other)).toHaveText("The lamp was red.");

  await button(page, "Review").click();
  const findings = page.getByRole("region", { name: "Plot check findings" });
  stub.say("The lamp", hold, " is red.");
  await button(page, "Check chapters now").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send for review" })
    .click();
  await expect(page.getByText(/^Checking passage 1 of 1/)).toBeVisible();
  await expect(
    page.locator(".preserve", { hasText: "The lamp" }),
  ).toBeVisible();
  await sceneText(other).fill("The lamp was green.");
  await expect
    .poll(async () => JSON.stringify(await stored(page, url)))
    .toContain("The lamp was green.");
  await expect(button(page, "Stop")).toBeVisible();
  stub.release();
  await expect(findings).toContainText("The lamp is red.");
  expect(stub.seen).toHaveLength(1);
  expect(stub.seen[0].closed).toBe(false);
  await expect(findings).toContainText("changed since it was checked");

  // Only the changed passage is open. A broken answer stays, and so does it
  // when the writer looks at another page.
  stub.say("Now it", cut);
  await button(page, "Continue checking (1 left)").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send for review" })
    .click();
  await expect(findings).toContainText("Now it");
  await expect(findings).toContainText("This answer ended early.");
  await expect(page.getByRole("alert")).toContainText("interrupted");
  await capture(page, "insights");
  await button(page, "Board").click();
  await button(page, "Review").click();
  await expect(findings).toContainText("Now it");
  expect(
    (await new AxeBuilder({ page }).include(".audit").analyze()).violations,
  ).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await findings.scrollIntoViewIfNeeded();
  await capture(page, "insights-phone");
  await page.setViewportSize({ width: 1536, height: 1024 });
  stub.say("The lamp is green.");
  await button(page, "Continue checking (1 left)").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send for review" })
    .click();
  await expect(findings).toContainText("The lamp is green.");
  await expect(page.getByText("Every passage is checked.")).toBeVisible();
  expect(stub.seen.at(-1)!.messages.at(-1)!.content).toContain(
    "The lamp was green.",
  );
  await button(page, "Clear").click();
  await expect(findings).toHaveCount(0);
});

test("story memory is a labelled search that answers to Enter", async ({
  studio: { page },
}) => {
  await sceneText(page).fill("The keeper lit the lantern.");
  await button(page, "Review").click();
  await page.getByLabel("Search by meaning").fill("lantern");
  await page.getByLabel("Search by meaning").press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: /Keyword fallback|Nothing/ }),
  ).toBeVisible({ timeout: 30_000 });
});
