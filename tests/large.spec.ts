import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { button, change, stored, test, text } from "./writer";

// A long series: a thousand scenes and a thousand entries.
const many = 1000;
const fill = (page: Page) =>
  change(page, (p) => {
    const [chapter] = p.acts[0].chapters,
      [scene] = chapter.scenes,
      [entry] = p.entries;
    p.acts = [
      {
        ...p.acts[0],
        chapters: Array.from({ length: many / 10 }, (_, c) => ({
          ...chapter,
          id: "ch" + c,
          title: "Part " + (c + 1),
          scenes: Array.from({ length: 10 }, (_, k) => ({
            ...scene,
            id: "s" + (c * 10 + k),
            title: "Scene " + (c * 10 + k + 1),
            body: "Person 1 meets Person " + (c + 1) + " by the river.",
            summary: "Something happens.",
          })),
        })),
      },
    ];
    p.entries = Array.from({ length: many }, (_, i) => ({
      ...entry,
      id: "e" + i,
      title: (i % 2 ? "Place " : "Person ") + (i + 1),
      category: i % 2 ? "Locations" : "Characters",
      // Places 4 to 40 are inside place 2, and so on.
      parent: i % 2 && i > 1 ? "e" + (Math.floor(i / 40) * 2 + 1) : undefined,
    })).map((e) => (e.parent === e.id ? { ...e, parent: undefined } : e));
  });
/** Milliseconds until something matches, measured inside the page. */
const opens = (page: Page, address: string, selector: string) =>
  page.evaluate(
    async ([address, selector]) => {
      const start = performance.now();
      location.hash = address;
      do
        await new Promise((done) =>
          requestAnimationFrame(() => setTimeout(done)),
        );
      while (!document.querySelector(selector));
      return performance.now() - start;
    },
    [address, selector],
  );

test("a thousand scenes and entries open quickly and stay within reach", async ({
  writer: page,
}) => {
  test.setTimeout(120_000);
  await fill(page);
  await page.reload();
  await expect(text(page)).toBeVisible();

  // Every card is on the page, for screen readers and the browser's search.
  await button(page, "Board").click();
  await expect(page.locator(".column section")).toHaveCount(many);
  // Plain selectors here: looking for a role reads the style of each element,
  // which takes Playwright half a minute with this many.
  const nav = page.locator("nav button");
  await nav.filter({ hasText: "Manuscript" }).click();
  await expect(text(page)).toBeVisible();
  expect(await opens(page, "#/main/board", ".column section")).toBeLessThan(
    4000,
  );
  const last = page.locator(".column section").last();
  await last.locator("select").selectOption("Draft");
  await expect
    .poll(
      async () =>
        (await stored(page)).project.acts[0].chapters.at(-1)!.scenes.at(-1)!
          .status,
    )
    .toBe("Draft");

  await nav.filter({ hasText: "Codex" }).click();
  const entries = page.getByRole("list", { name: "Entries" });
  const cards = entries.locator(".entry-card");
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeLessThan(120);
  await page.getByLabel("Search codex").fill("person 999");
  await expect(cards).toHaveCount(1);
  await page.getByLabel("Search codex").fill("");
  // The last one by name is always drawn, so Shift+Tab reaches it.
  await cards.last().focus();
  await expect(cards.last()).toContainText("Place 998");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".entry-card:focus")).toContainText("Place 996");

  await button(page, "World").click();
  await button(page, "Relationships").click();
  await button(page, "Hierarchy").click();
  const rows = page.locator(".hier-row");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThan(150);
  await page.getByLabel("Search places and factions").fill("place 100");
  await expect(rows).toHaveCount(2);
  // The menu is filled once somebody goes to it, with the keyboard as well.
  const menu = page.getByLabel("Place Place 1000 inside");
  await expect(menu.locator("option")).toHaveCount(2);
  await menu.focus();
  expect(await menu.locator("option").count()).toBeGreaterThan(400);
  await menu.selectOption({ label: "Inside Place 2" });
  await expect(menu).toHaveValue("e1");
  await expect(page.locator(".toast")).toContainText("Moved “Place 1000”");
  expect(
    (await new AxeBuilder({ page }).include(".hierarchy").analyze()).violations,
  ).toEqual([]);

  await button(page, "Review").click();
  await page.getByText("Pacing, repeated phrases").click();
  const heat = page.getByRole("list", { name: "Characters" });
  // Rows are drawn once they come near.
  await heat.getByText("Person 1", { exact: true }).scrollIntoViewIfNeeded();
  // One button for each scene somebody appears in, none for the others.
  const third = heat.getByRole("listitem").filter({ hasText: "Person 3" });
  await expect(third.first().getByRole("button")).toHaveCount(10);
  await third.first().getByRole("button").first().click();
  await expect(text(page)).toContainText("Person 1 meets Person 3");
});
