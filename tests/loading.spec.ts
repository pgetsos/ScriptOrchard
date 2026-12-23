import { expect, type Page } from "@playwright/test";
import * as ai from "./ai-stub";
import { button, test, text } from "./writer";

/** Keeps the files of one part back until it is let go. */
async function holdBack(page: Page, part: string) {
  let release = () => {};
  const free = new Promise<void>((done) => (release = done));
  await page.route(`**/assets/${part}-*.js`, async (route) => {
    await free;
    await route.continue();
  });
  return release;
}
const arrived = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((x) => /assets\/([A-Za-z]+)-[^/]*\.js$/.exec(x.name)?.[1])
      .filter((x) => x !== undefined),
  );

test("an address that changes while the workspace opens is followed", async ({
  writer: page,
}) => {
  await page.addInitScript(() => {
    const drawn = new MutationObserver(() => {
      if (!document.querySelector("#work-area")) return;
      drawn.disconnect();
      location.hash = "#/settings/appearance";
    });
    drawn.observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByLabel("Interface language")).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/appearance$/);
});

test.describe("without the stored copy of the pages", () => {
  test.use({ serviceWorkers: "block" });

  test("a page or panel that is still on its way says so", async ({
    writer: page,
  }) => {
    const release = [
      await holdBack(page, "Settings"),
      await holdBack(page, "Assistant"),
      await holdBack(page, "Palette"),
    ];
    await page.reload();
    await expect(text(page)).toBeVisible();
    const waiting = page.getByRole("status").getByText("Loading…");

    await button(page, "Settings").click();
    await expect(
      page.locator("#work-area").getByText("Loading…"),
    ).toBeVisible();
    await expect(page.locator("h1")).toHaveText("Settings");
    await button(page, "Assistant").click();
    const panel = page.getByRole("complementary", { name: "Assistant" });
    await expect(panel.getByText("Loading…")).toBeVisible();
    // The rest can be used meanwhile.
    await button(page, "Manuscript").click();
    await text(page).fill("Typed while the panel loads.");
    await page.keyboard.press("Control+k");
    await expect(page.locator(".loading-view.over")).toBeVisible();

    for (const go of release) go();
    const search = page.getByRole("dialog").getByRole("combobox");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      panel.getByRole("textbox", { name: "Message", exact: true }),
    ).toBeVisible();
    await button(page, "Settings").click();
    await expect(page.locator(".settings-panel").first()).toBeVisible();
    await expect(waiting).toHaveCount(0);
  });

  test("a phone gets back from a panel that takes long", async ({
    writer: page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const release = await holdBack(page, "Assistant");
    await page.reload();
    await expect(text(page)).toBeVisible();
    await button(page, "Assistant").click();
    const panel = page.getByRole("complementary", { name: "Assistant" });
    await panel.getByRole("button", { name: "Close assistant" }).click();
    await expect(panel).toHaveCount(0);
    await text(page).fill("Written meanwhile.");
    release();
    await button(page, "Assistant").click();
    await expect(
      panel.getByRole("textbox", { name: "Message", exact: true }),
    ).toBeVisible();
  });

  test("the other pages arrive ahead and open without a connection", async ({
    writer: page,
    context,
  }) => {
    const all = ["Assistant", "Codex", "Game", "Settings", "Workshop", "World"];
    // One after another, each when the browser has nothing else to do.
    await expect
      .poll(async () => (await arrived(page)).filter((x) => all.includes(x)), {
        timeout: 90_000,
      })
      .toHaveLength(all.length);
    await context.setOffline(true);
    await button(page, "Game").click();
    await expect(page.getByRole("button", { name: "Design" })).toBeVisible();
    await button(page, "World").click();
    await expect(
      page.getByRole("heading", { name: "Story timeline" }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("a browser that saves data gets a page when it is opened", async ({
    writer: page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "connection", {
        value: { saveData: true },
      }),
    );
    await page.reload();
    await expect(text(page)).toBeVisible();
    await button(page, "World").click();
    await expect(
      page.getByRole("heading", { name: "Story timeline" }),
    ).toBeVisible();
    const parts = await arrived(page);
    expect(parts).toContain("World");
    expect(parts).not.toContain("Game");
    expect(parts).not.toContain("Workshop");
  });
});

ai.test(
  "a reply goes on arriving after the panel is closed and the page changes",
  async ({ studio: { page }, stub }) => {
    await button(page, "Assistant").click();
    await expect(page.getByLabel("Assistant model")).toHaveValue("API · one");
    stub.say("The harbour", ai.hold, " slept.");
    const message = page.getByRole("textbox", { name: "Message", exact: true });
    await message.fill("How does it begin?");
    await message.press("Enter");
    const reply = page.locator(".reply-body");
    await expect(reply).toHaveText("The harbour");
    await page
      .getByRole("complementary", { name: "Assistant" })
      .getByRole("button", { name: /close/i })
      .click();
    await button(page, "Board").click();
    await button(page, "Settings").click();
    await expect(reply).toHaveCount(0);
    stub.release();
    await button(page, "Assistant").click();
    await expect(reply).toHaveText("The harbour slept.");
  },
);
