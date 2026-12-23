import { expect, type Page } from "@playwright/test";
import { button, change, signIn, test, text, url } from "./writer";
import { chooseWritingAndGames } from "./onboarding";

// Someone who may read the project, and nothing else.
const reader = async (owner: Page) => {
  await change(owner, (p) => {
    p.snippets = [
      { id: "s", title: "Private idea", body: "", date: "", pinned: false },
    ];
  });
  const secret = crypto.randomUUID();
  const made = await owner.request.post(url + "api/accounts", {
    headers: { "X-Writer": "1" },
    data: { name: "ada", password: secret, role: "viewer" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const context = await owner.context().browser()!.newContext();
  const page = await context.newPage();
  await signIn(page, "ada", secret);
  await chooseWritingAndGames(page);
  await expect(text(page)).toBeVisible();
  return page;
};
const open = (page: Page, address: string) =>
  page.evaluate((hash) => {
    location.hash = hash;
  }, address);

test("readers are offered the pages that have something for them", async ({
  writer,
}) => {
  const page = await reader(writer);
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByRole("button")).toHaveText([
    "Manuscript",
    "Codex",
    "Board",
    "World",
    "Game",
    "Review",
    "Projects",
    "Outline panel",
  ]);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog"),
    search = palette.getByRole("combobox"),
    results = palette.getByRole("option");
  for (const word of ["chats", "snippet", "workshop", "threads", "history"]) {
    await search.fill(word);
    await expect(results).toHaveCount(0);
  }
  await search.fill("corkboard");
  await expect(results).toHaveCount(1);
  await page.keyboard.press("Escape");

  // Addresses from a writer lead to a page that works, and Back leaves it.
  await button(page, "World").click();
  await expect(page.locator("h1")).toHaveText("World");
  for (const [address, title, shown] of [
    ["#/main/board/threads", "Board", /#\/main\/board$/],
    ["#/main/game/production", "Game", /#\/main\/game\/dialogue$/],
    ["#/main/codex/templates", "Codex", /#\/main\/codex$/],
  ] as const) {
    await open(page, address);
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page).toHaveURL(shown);
  }
  await open(page, "#/main/chats");
  await expect(text(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/main\/manuscript\/dusk$/);
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("Codex");
  await page.goto(url + "#/main/snippets");
  await page.reload();
  await expect(text(page)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "More").click();
  const menu = page.getByRole("dialog", { name: "Workspace menu" });
  await expect(menu.getByRole("button", { name: "World" })).toBeVisible();
  for (const name of ["Snippets", "Chats", "Workshop"])
    await expect(menu.getByRole("button", { name })).toHaveCount(0);
  await page.context().close();
});

test("readers see no controls that the server refuses", async ({ writer }) => {
  const page = await reader(writer);
  const refused: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 403) refused.push(r.request().method() + " " + r.url());
  });
  const work = page.locator("#work-area"),
    none = async (names: RegExp) =>
      expect(work.getByRole("button", { name: names })).toHaveCount(0);
  // The name is the only button of its row, and it has to be readable.
  await expect(page.locator("#outline-pane").getByTitle("Dusk")).toHaveCSS(
    "opacity",
    "1",
  );
  await expect(page.getByTitle("Add to outline")).toHaveCount(0);
  await expect(page.getByTitle("Edit Dusk")).toHaveCount(0);
  await none(/^Drafts$/);
  await button(page, "Board").click();
  await expect(work.getByText("The Ferry")).toBeVisible();
  await none(/New scene/);
  await expect(
    work.getByLabel("Status", { exact: true }).first(),
  ).toBeDisabled();
  await expect(work.getByText("Scene details")).toHaveCount(0);
  await button(page, "Codex").click();
  await expect(work.getByText("Mara Vale")).toBeVisible();
  await none(/New entry|Templates/);
  await button(page, "World").click();
  await expect(page.locator("h1")).toHaveText("World");
  await none(/Add event/);
  await button(page, "Relationships").click();
  await expect(work.getByText("Relationship history")).toBeVisible();
  await expect(work.getByText("Add a relationship")).toHaveCount(0);
  await button(page, "Maps").click();
  await expect(work.getByText("World maps")).toBeVisible();
  await none(/Blank map|Import map/);
  await button(page, "Review").click();
  await expect(work.getByText("Writing statistics")).toBeVisible();
  await none(/Check script against lore/);
  await button(page, "Settings").click();
  await expect(button(page, "AI")).toHaveCount(0);
  await button(page, "Project").click();
  await expect(button(page, "Import or export")).toBeVisible();
  await none(/Edit project|Revision history/);
  expect(refused).toEqual([]);
  await page.context().close();
});
