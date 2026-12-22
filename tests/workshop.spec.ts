import { expect, type Page } from "@playwright/test";
import { button, capture, cut, sceneText, stored, test } from "./ai-stub";

// WebKit can bypass page.route once a service worker takes control of the page.
test.use({ serviceWorkers: "block" });

const jobs = (page: Page) =>
  page.evaluate(async () => (await (await fetch("/api/jobs")).json()).jobs);

test("the automatic team keeps scenes until they arrive", async ({
  studio: { page },
  stub,
}) => {
  await page.clock.install();
  await page.reload();
  await sceneText(page).fill("The tide came in.");
  await button(page, "Workshop").click();
  const automatic = page.getByLabel(/^Auto-extract facts/);
  await expect(automatic).toBeEnabled();
  await automatic.click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Turn on" })
    .click();
  await expect(automatic).toBeChecked();

  // The queue refuses the work while the writer is on another page.
  let refused = 0;
  await page.route("**/api/jobs*", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    refused++;
    return route.fulfill({ status: 503, json: { error: "Not now." } });
  });
  await button(page, "Manuscript").click();
  await sceneText(page).fill("Nell found the brass key.");
  await page.clock.runFor(13_000);
  await expect.poll(() => refused).toBe(1);
  await button(page, "Workshop").click();
  const late = page.getByText(/^Changed scenes are waiting\. Not now\./);
  await expect(late).toBeVisible();
  await capture(page, "workshop-waiting");
  // The next attempt waits longer.
  await page.clock.runFor(13_000);
  expect(refused).toBe(1);
  await page.unroute("**/api/jobs*");
  await page.clock.runFor(13_000);
  await expect(late).toHaveCount(0);
  await expect.poll(() => stub.seen.length).toBe(1);
  expect(stub.seen[0].messages.at(-1)!.content).toContain(
    "Extract characters, places",
  );
  expect(JSON.stringify(stub.seen[0].messages)).toContain("brass key");
  // It arrived, so nothing is sent again.
  await page.clock.runFor(60_000);
  expect(await jobs(page)).toHaveLength(1);
});

test("Workshop keeps choices and edited results on other pages", async ({
  studio: { page, url },
  stub,
}) => {
  await sceneText(page).fill("The tide came in.");
  await button(page, "Workshop").click();
  const work = page.locator("main");
  await work.getByLabel("Specialist").selectOption("Comedy specialist");
  await work.getByLabel("Scene task").fill("Find the jokes.");
  stub.say(cut);
  await button(page, "Run for current scene").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send" })
    .click();
  await expect(work).toContainText("1 request submitted");
  stub.say("No jokes yet.");
  await button(page, "Retry job").click();
  const draft = work.getByLabel("Generated draft");
  await expect(draft).toHaveValue("No jokes yet.");
  await draft.fill("One joke.");
  await button(page, "Manuscript").click();
  await expect(sceneText(page)).toBeVisible();
  await button(page, "Workshop").click();
  await expect(work.getByLabel("Specialist")).toHaveValue("Comedy specialist");
  await expect(work.getByLabel("Scene task")).toHaveValue("Find the jokes.");
  await expect(draft).toHaveValue("One joke.");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "workshop-phone");
  await button(page, "Save to snippets").click();
  await expect(draft).toHaveCount(0);
  expect((await stored(page, url)).snippets[0].body).toBe("One joke.");
});
