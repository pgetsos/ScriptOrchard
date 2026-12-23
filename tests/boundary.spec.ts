import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { button, change, stored, test, text, url } from "./writer";

/** Makes one browser function fail while `broken` is set to its name. */
const sabotage = (page: Page) =>
  page.addInitScript(() => {
    const state = window as unknown as { broken?: string };
    const parse = Date.parse;
    Date.parse = (value) => {
      if (state.broken === "timeline") throw Error("Dates are out");
      return parse(value);
    };
    const contains = DocumentFragment.prototype.querySelectorAll;
    DocumentFragment.prototype.querySelectorAll = function (
      this: DocumentFragment,
      selector: string,
    ) {
      if (state.broken === "assistant") throw Error("Replies are out");
      return contains.call(this, selector);
    } as typeof contains;
  });
const broken = (page: Page, name: string) =>
  page.evaluate((x) => {
    (window as unknown as { broken: string }).broken = x;
  }, name);

test("a page that fails leaves the others alone and can be tried again", async ({
  writer: page,
  context,
  browserName,
}) => {
  // Only Chromium lets a test read what was copied.
  const reads = browserName === "chromium";
  if (reads)
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await sabotage(page);
  await change(page, (p) => {
    p.events = ["Storm", "Calm"].map((title, i) => ({
      id: title,
      title,
      when: "Day " + i,
      scene: "",
      body: "",
    }));
  });
  await page.reload();
  await text(page).fill("Typed just before.");
  await broken(page, "timeline");
  await button(page, "World").click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Timeline stopped working");
  await expect(alert).toContainText("Your writing is safe.");
  expect(
    (await new AxeBuilder({ page }).include(".apology").analyze()).violations,
  ).toEqual([]);
  await alert.getByRole("button", { name: "Copy details" }).click();
  await expect(alert.getByText("Copied")).toBeVisible();
  if (reads) {
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Dates are out");
    expect(copied).toContain("Script Orchard ");
    expect(copied).not.toContain("Typed just before");
  }

  // The neighbours still work, and so does the page once the cause is gone.
  await button(page, "Maps").click();
  await expect(alert).toHaveCount(0);
  await button(page, "Timeline").click();
  await expect(alert).toHaveCount(1);
  await broken(page, "");
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.locator(".lane-event")).toHaveCount(2);
  await expect
    .poll(
      async () =>
        (await stored(page)).project.acts[0].chapters[0].scenes[0].body,
    )
    .toContain("Typed just before.");
});

test("the assistant can fail without taking the manuscript with it", async ({
  writer: page,
}) => {
  await sabotage(page);
  await change(page, (p) => {
    p.chats = [
      {
        id: "chat",
        title: "The bell",
        date: "2026-01-02",
        pinned: false,
        messages: [
          { role: "user", content: "Who rang it?" },
          { role: "assistant", content: "**The keeper** did." },
        ],
      },
    ];
  });
  await page.reload();
  await button(page, "Chats").click();
  await broken(page, "assistant");
  await page.getByRole("button", { name: /^The bell/ }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await expect(panel.getByRole("alert")).toContainText(
    "Assistant stopped working",
  );
  await button(page, "Manuscript").click();
  await text(page).fill("Still writing.");
  await expect(button(page, "Saved")).toBeVisible();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
  await broken(page, "");
  await button(page, "Assistant").click();
  await expect(panel.getByText("The keeper")).toBeVisible();
});

test.describe("without the stored copy of the pages", () => {
  test.use({ serviceWorkers: "block" });
  test("a page that didn't arrive comes back after a reload", async ({
    writer: page,
  }) => {
    const requests = "**/assets/World-*.js";
    await page.route(requests, (r) => r.abort());
    await page.reload();
    await expect(text(page)).toBeVisible();
    await button(page, "World").click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("didn’t arrive from the server");
    await text(page).waitFor({ state: "detached" });
    const reload = alert.getByRole("button", { name: "Reload the page" });
    await page.route(url, (r) => r.abort());
    await reload.click();
    await expect(alert).toContainText("The server doesn’t answer yet.");
    await page.unroute(url);
    await page.unroute(requests);
    await reload.click();
    await expect(
      page.getByRole("heading", { name: "Story timeline" }),
    ).toBeVisible();
  });
});
