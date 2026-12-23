import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { freshGame } from "../shared/game.ts";
import { test as shared } from "./desk";
import { button, change, password, stored, test, text, url } from "./writer";

// What people need who read with a screen reader, touch the screen, or ask
// their device for other colours.

const project = (page: Page) =>
  page.evaluate(() => location.hash.split("/")[1]!);
const pages = [
  "manuscript",
  "codex",
  "codex/mara",
  "codex/new",
  "codex/categories",
  "snippets",
  "chats",
  "board",
  "board/outline",
  "board/corkboard",
  "board/pacing",
  "board/threads",
  "world/timeline",
  "world/relationships",
  "world/maps",
  "game/quests",
  "game/export",
  "workshop",
  "review",
];

test("every page has one title and headings in order", async ({
  writer: page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "The rules are the same everywhere");
  test.slow();
  const id = await project(page);
  await change(page, (p) => {
    (p.game ??= freshGame()).quests = ["Find the key", "Open the door"].map(
      (title, i) => ({
        id: "quest-" + i,
        title,
        objectives: "",
        requirements: "",
        rewards: "",
        dependencies: [],
        conditions: [],
        effects: [],
      }),
    );
  });
  const settings = ["account", "appearance", "project", "ai", "workspace"];
  for (const place of [
    "#/projects",
    ...pages.map((p) => `#/${id}/${p}`),
    ...settings.map((p) => "#/settings/" + p),
  ]) {
    await page.evaluate((hash) => {
      location.hash = hash;
    }, place);
    await expect(page.locator(".loading-view")).toHaveCount(0);
    const title = place.replace(id + "/", "").split("/")[1]!;
    if (title === "manuscript") await expect(text(page)).toBeVisible();
    else
      await expect(page.locator("h1"), place).toHaveText(
        new RegExp("^" + title + "$", "i"),
      );
    const report = await new AxeBuilder({ page })
      .withRules([
        "heading-order",
        "empty-heading",
        "page-has-heading-one",
        "label-content-name-mismatch",
      ])
      .analyze();
    expect(
      report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      place,
    ).toEqual([]);
  }
});

test("fingers get 44 pixels, and a mouse keeps the dense layout", async ({
  writer: page,
  browser,
  browserName,
}) => {
  test.skip(browserName === "firefox", "Firefox has no phone emulation");
  await change(page, (p) => {
    p.snippets = [
      {
        id: "gulls",
        title: "Gulls",
        date: "2026-11-02",
        body: "Gone by noon.",
        pinned: false,
      },
    ];
  });
  const id = await project(page);
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: await page.context().storageState(),
  });
  const touch = await phone.newPage();
  const small = () =>
    [
      ...document.querySelectorAll(
        "#work-area :is(button, select, input, .file-picker > span)",
      ),
    ]
      .filter(
        (e) =>
          e.checkVisibility() &&
          !e.matches(
            ".link-entry, [type=checkbox], [type=radio], [type=file], .sr-only",
          ),
      )
      .filter((e) => e.getBoundingClientRect().height < 43.5)
      .map((e) => e.getAttribute("aria-label") || e.textContent);
  for (const place of ["snippets", "codex", "codex/mara", "board", "review"]) {
    await touch.goto(`${url}#/${id}/${place}`);
    await expect(touch.locator("h1")).toHaveText(
      new RegExp("^" + place.split("/")[0] + "$", "i"),
    );
    await expect(touch.locator(".loading-view")).toHaveCount(0);
    expect(await touch.evaluate(small), place).toEqual([]);
    expect(
      await touch.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
      place + " fits",
    ).toBeLessThanOrEqual(0);
  }
  await phone.close();
  await page.goto(`${url}#/${id}/snippets`);
  await expect(page.getByText("2026-11-02")).toHaveCount(0);
  const copy = page.getByTitle("Compare snippet");
  expect((await copy.boundingBox())!.height).toBeLessThan(40);
});

test("what is chosen shows in a contrast theme, and movement stops", async ({
  writer: page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit has no contrast themes");
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await button(page, "Board").click();
  const tabs = page.getByRole("group", { name: "Board view" });
  const look = (name: string) =>
    tabs
      .getByRole("button", { name })
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await look("Chapters")).not.toBe(await look("Pacing"));
  expect(
    await tabs
      .getByRole("button", { name: "Pacing" })
      .evaluate((e) => getComputedStyle(e).transitionProperty),
  ).toBe("none");
});

test("a session that ends can be renewed over an open dialog", async ({
  writer: page,
  context,
}) => {
  await context.clearCookies();
  await text(page).fill("Typed after the session ended.");
  await page.keyboard.press("F8");
  const messages = page.getByRole("dialog", { name: "Recent messages" });
  await expect(messages).toBeVisible();
  const again = page.getByRole("dialog", { name: "Sign in again" });
  await expect(again.getByLabel("Workspace password")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(again).toBeVisible();
  await again.getByLabel("Workspace password").fill(password);
  await page.keyboard.press("Enter");
  await expect(again).toBeHidden();
  await expect(messages).toBeVisible();
  await expect
    .poll(async () => JSON.stringify((await stored(page)).project.acts))
    .toContain("Typed after the session ended.");
});

shared("who else is online is said as it is shown", async ({ desk }) => {
  const others = desk.page.getByRole("button", { name: /online/ });
  await expect(others).toHaveCount(0);
  await desk.join("mara", "editor");
  await expect(others).toHaveText("+1 online", { timeout: 15_000 });
  await expect(others).toHaveAccessibleName("+1 online: mara");
});
