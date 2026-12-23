import { expect } from "@playwright/test";
import { button, change, outlineOf, password, test } from "./writer";

// WebKit doesn't show requests to page.route once a service worker answers.
test.use({ serviceWorkers: "block" });

test("restoring a backup that has unknown data asks first", async ({
  writer: page,
}) => {
  await button(page, "Settings").click();
  await button(page, "Workspace").click();
  await page.getByText("Server backups", { exact: true }).click();
  const owner = page.getByLabel("Owner password");
  await owner.fill(password);
  await button(page, "Create backup").click();
  await expect(button(page, "Restore project")).toBeVisible();

  await change(page, (p) => {
    p.acts.pop();
  });
  await page.reload();
  await page.getByText("Server backups", { exact: true }).click();
  // The backup of a newer release, which this one can't make.
  const accepted: unknown[] = [];
  await page.route("**/api/copies*", async (r) => {
    const sent = r.request().method() === "POST" && r.request().postDataJSON();
    if (!sent?.name) return r.continue();
    accepted.push(sent.accept);
    if (sent.accept) return r.continue();
    await r.fulfill({
      status: 409,
      json: {
        error: "This would be lost: weather in 2 scenes.",
        lost: ["weather in 2 scenes"],
      },
    });
  });
  const dialog = page.getByRole("dialog");
  const restore = async () => {
    await owner.fill(password);
    await button(page, "Restore project").click();
    await dialog.getByRole("button", { name: "Restore project" }).click();
    await expect(dialog).toContainText("weather in 2 scenes");
  };
  await restore();
  // Enter does no harm: the safe answer has the focus.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(accepted).toEqual([undefined]);
  expect(await outlineOf(page)).toBe("Dusk,Dawn / Noon");

  await restore();
  await dialog.getByRole("button", { name: "Restore anyway" }).click();
  await expect.poll(() => outlineOf(page)).toBe("Dusk,Dawn / Noon | Night");
  expect(accepted).toEqual([undefined, undefined, true]);
  // The state from before the restore is kept.
  await page.getByText("Server backups", { exact: true }).click();
  await expect(button(page, "Restore project")).toHaveCount(2);
});
