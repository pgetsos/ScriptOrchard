import { expect, test } from "./desk";

// A service worker would answer from its own copy of the build.
test.use({ serviceWorkers: "block" });

test("a tab from before an upgrade reloads once for a missing screen", async ({
  desk,
}) => {
  const { page } = desk;
  // The server has another build now, without the screens of this one.
  const missing = /\/assets\/Settings-[^/]*\.js$/;
  let asked = 0,
    loads = 0;
  await page.route(missing, (route) => {
    asked++;
    return route.fulfill({ status: 404, body: "Not found" });
  });
  // Opens the page again, before Settings can arrive ahead.
  await desk.scenes({ title: "One", body: "<p>The tide turned.</p>" });
  page.on("load", () => loads++);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.first().click();
  await expect.poll(() => loads).toBe(1);

  // A screen that stays away must not reload the page over and over.
  await expect.poll(() => asked).toBeGreaterThan(1);
  await page.waitForTimeout(1000);
  expect(loads).toBe(1);
});
