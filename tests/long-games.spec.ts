import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());
const count = 5000;
const silence =
  "data:audio/wav;base64," +
  Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.from([36, 0, 0, 0]),
    Buffer.from("WAVEfmt "),
    Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 128, 62, 0, 0]),
    Buffer.from([2, 0, 16, 0]),
    Buffer.from("data"),
    Buffer.from([0, 0, 0, 0]),
  ]).toString("base64");

/** One conversation of 5,000 lines, each leading to the next. */
function long(g: Game, scene: string) {
  g.lines = Array.from({ length: count }, (_, i) => ({
    ...line(scene),
    id: "line-" + (i + 1),
    speaker: i % 2 ? "Rin" : "Ada",
    text: "Wording number " + (i + 1) + ".",
    translations: { fr: "Texte " + (i + 1) },
    audio: silence,
    choices:
      i < count - 1
        ? [
            {
              ...choice(),
              id: "to-" + (i + 2),
              auto: true,
              target: "line-" + (i + 2),
            },
          ]
        : [],
  }));
}
test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await app.open(page, long);
});

/** Far fewer elements than the 40 or so that each line needs. */
const small = (page: Page) =>
  // What left the view goes a moment later.
  expect.poll(() => page.locator("*").count()).toBeLessThan(6000);
const place = (l: Locator) =>
  l.evaluate((el) => {
    const row = el.closest("[aria-posinset]")!;
    return [
      row.getAttribute("aria-posinset"),
      row.getAttribute("aria-setsize"),
    ];
  });
/** The place in the list of the row that has the focus. */
const focused = (page: Page) =>
  page.evaluate(() =>
    Number(
      document.activeElement
        ?.closest("[aria-posinset]")
        ?.getAttribute("aria-posinset"),
    ),
  );
/** Presses Tab until the focus reaches another row, and returns its place. */
async function nextRow(page: Page, key = "Tab") {
  const from = await focused(page);
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press(key);
    const now = await focused(page);
    if (now !== from) return now;
  }
  throw Error("Tab stayed in the same row.");
}
async function shot(page: Page, name: string) {
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/long-${name}.png` });
}

test("A conversation of 5,000 turns opens, jumps to a line and takes new turns", async ({
  page,
}) => {
  const turn = (n: number) =>
    page.getByRole("textbox", { name: "Turn " + n, exact: true });
  await expect(turn(1)).toBeVisible();
  await expect(page.getByText("5,000 turns")).toBeVisible();
  await small(page);
  expect(await place(turn(1))).toEqual(["1", "5000"]);

  // The search of the page finds a line that is not drawn.
  const search = page.getByRole("searchbox", { name: "Find speaker or line" });
  await search.fill("number 4321.");
  await page.getByRole("button", { name: /Wording number 4321\./ }).click();
  await expect(turn(4321)).toBeInViewport();
  expect(await place(turn(4321))).toEqual(["4321", "5000"]);
  await shot(page, "dialogue");

  // Tab goes on in order from there, also backwards.
  await turn(4321).focus();
  expect(await nextRow(page)).toBe(4322);
  expect(await nextRow(page)).toBe(4323);
  await turn(4323).focus();
  expect(await nextRow(page, "Shift+Tab")).toBe(4322);

  // Typing keeps the field, its cursor and its text.
  await turn(4321).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" And more.");
  await expect(turn(4321)).toHaveValue("Wording number 4321. And more.");
  await expect(turn(4321)).toBeFocused();

  // A jump to a turn far away draws it and puts the cursor there.
  await search.fill("");
  await turn(4321)
    .locator("xpath=ancestor::article")
    .getByRole("button", { name: "Turn 4322" })
    .click();
  await expect(turn(4322)).toBeFocused();
  // A field that was made taller is still taller after a visit elsewhere.
  await turn(4325).evaluate((el) => (el.style.height = "213px"));
  await search.fill("number 9.");
  await page.getByRole("button", { name: /Wording number 9\./ }).click();
  await expect(turn(9)).toBeInViewport();
  await expect(turn(4325)).toHaveCount(0);
  await search.fill("number 4325.");
  await page.getByRole("button", { name: /Wording number 4325\./ }).click();
  await expect(turn(4325)).toHaveCSS("height", "213px");
  expect(await turn(4326).evaluate((el) => el.style.height)).toBe("");
  await search.fill("number 5000.");
  await page.getByRole("button", { name: /Wording number 5000\./ }).click();
  await turn(5000).click();
  await page.keyboard.press("Control+Enter");
  await expect(turn(5001)).toBeInViewport();
  await expect(turn(5001)).toBeFocused();
  await page.keyboard.type("The end.");
  await expect(turn(5001)).toHaveValue("The end.");
  await expect(button(page, "Saved")).toBeVisible({ timeout: 30_000 });
  const { project } = await app.project(page);
  expect(project.game!.lines).toHaveLength(count + 1);
  expect(project.game!.lines[4320].text).toBe("Wording number 4321. And more.");
});

test("5,000 translations and recordings open and stay in order", async ({
  page,
}) => {
  await tab(page, "Deliver", "Localization");
  const translation = (n: number) =>
    page.getByRole("textbox", { name: "Translation line-" + n, exact: true });
  await expect(translation(1)).toHaveValue("Texte 1");
  await expect(page.getByText("5,000 / 5,000 translated")).toBeVisible();
  await small(page);
  expect(await place(translation(1))).toEqual(["1", "5000"]);
  await translation(1).focus();
  for (const n of [2, 3, 4, 5, 6, 7, 8]) expect(await nextRow(page)).toBe(n);
  // The last row is there for someone coming from below.
  expect(await place(translation(5000))).toEqual(["5000", "5000"]);

  await page.getByLabel("Find source").fill("number 4321.");
  await expect(translation(4321)).toBeInViewport();
  await expect(page.getByRole("list", { name: "Translations" })).toHaveCount(1);
  await translation(4321).fill("Nouveau texte");
  await page.getByLabel("Find source").fill("");
  await expect(translation(1)).toBeVisible();
  // Scrolling shows what lies there, without empty parts.
  await page
    .locator(".game.scroll")
    .evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
  const middle = () =>
    page.evaluate(() =>
      Number(
        document
          .elementFromPoint(innerWidth / 2, innerHeight / 2)
          ?.closest("[aria-posinset]")
          ?.getAttribute("aria-posinset"),
      ),
    );
  await expect.poll(middle).toBeGreaterThan(1000);
  await shot(page, "localization");

  await tab(page, "Deliver", "Production");
  await expect(page.locator(".production section").first()).toBeVisible();
  await small(page);
  // Only the recordings on screen have a player.
  expect(await page.locator("audio").count()).toBeLessThan(40);
  await shot(page, "production");
  await page.getByLabel("Find recordings").fill("number 4321.");
  await expect(page.locator(".production section")).toHaveCount(1);
  await expect(page.locator("audio")).toHaveCount(1);
  await expect(button(page, "Saved")).toBeVisible({ timeout: 30_000 });
  const { project } = await app.project(page);
  expect(project.game!.lines[4320].translations.fr).toBe("Nouveau texte");
});

test("A flowchart of 5,000 cards draws what is visible and finds the rest", async ({
  page,
}) => {
  await tab(page, "Design", "Flowchart");
  const card = (n: number) => page.locator(`[data-card-id="line-${n}"]`);
  const title = (n: number) => card(n).locator(".chart-title");
  await expect(card(1)).toBeInViewport();
  await small(page);
  await expect(card(1)).toHaveAttribute("aria-setsize", "5000");
  await title(1).focus();
  for (const n of [2, 3, 4, 5, 6]) expect(await nextRow(page)).toBe(n);
  await expect(card(6)).toBeInViewport();

  // A long menu is a field to search in.
  const find = page.getByRole("combobox", { name: "Find a card" });
  await find.click();
  await expect(page.locator(".picker-list").getByRole("option")).toHaveCount(
    50,
  );
  await find.fill("number 4321.");
  await expect(page.locator(".picker-list").getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(title(4321)).toBeFocused();
  await expect(card(4321)).toBeInViewport();
  await expect(card(4321)).toHaveAttribute("aria-posinset", "4321");
  await expect(card(4322)).toBeInViewport();
  // The arrow between the two is drawn.
  await expect(
    page.locator('.flow-stage path[stroke="var(--accent)"]').first(),
  ).toBeAttached();
  expect(await nextRow(page)).toBe(4322);
  await shot(page, "flowchart");

  // Drag a card and link it to one that is not drawn.
  const grip = card(4322).locator(".chart-grip");
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 120, { steps: 5 });
  await page.mouse.up();
  await card(4322).locator(".chart-edge").click();
  await page.getByRole("combobox", { name: "Connect to" }).fill("number 77.");
  await page.keyboard.press("Enter");
  await expect(card(77)).toBeAttached();

  await button(page, "Fit").click();
  await expect(page.getByLabel("Zoom level")).toHaveText("5%");
  await small(page);
  await expect(button(page, "Saved")).toBeVisible({ timeout: 30_000 });
  const { project } = await app.project(page);
  const moved = project.game!.lines[4321];
  expect(moved.position).toBeDefined();
  expect(moved.choices[0].target).toBe("line-77");
});

test("Outlines stand in for cards that are too small to read", async ({
  page,
}) => {
  // 100 conversations of 20 lines, one below the other.
  await app.open(page, (g, scene) => {
    long(g, scene);
    g.lines.length = 2000;
    g.lines.forEach((l, i) => {
      if (i % 20 === 19) l.choices = [];
    });
  });
  await tab(page, "Design", "Flowchart");
  const card = (n: number) => page.locator(`[data-card-id="line-${n}"]`);
  await expect(card(1)).toBeInViewport();
  await button(page, "Fit").click();
  await expect(page.getByLabel("Zoom level")).toHaveText("5%");
  // Only the first, the last and the selected card with its neighbour.
  await expect(page.locator("[data-card-id]")).toHaveCount(3);
  await small(page);
  await shot(page, "flowchart-far");
  // Select the 45th card, which is only an outline.
  const [x, y] = await page
    .locator(".flow-stage svg > path")
    .first()
    .evaluate((path) =>
      path
        .getAttribute("d")!
        .split("M")[45]
        .split("h")[0]
        .split(" ")
        .map(Number),
    );
  const first = (await card(1).boundingBox())!;
  await page.mouse.click(
    first.x + (x - 40 + 135) * 0.05,
    first.y + (y - 40 + 90) * 0.05,
  );
  await expect(card(45)).toHaveAttribute("data-trace", "active");
  await expect(card(44)).toBeAttached();
  await expect(card(46)).toBeAttached();
  // Coming closer brings the cards back.
  for (let i = 0; i < 9; i++) await button(page, "Zoom in").click();
  await page.getByRole("combobox", { name: "Find a card" }).fill("number 45.");
  await page.keyboard.press("Enter");
  await expect(card(45).locator(".chart-title")).toBeInViewport();
  await small(page);
});

test("A menu of 5,000 lines is searched with the keyboard", async ({
  page,
}) => {
  await tab(page, "Design", "Flowchart");
  const start = page.getByRole("combobox", { name: "Start at", exact: true });
  const options = page.locator(".picker-list").getByRole("option");
  await expect(start).toHaveValue(/^Conversation start · Ada/);
  await start.focus();
  await expect(start).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowDown");
  await expect(start).toHaveAttribute("aria-expanded", "true");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("rin number 432");
  await expect(options.first()).toHaveText(/Rin · Wording number 432\./);
  await shot(page, "picker");
  const found = await new AxeBuilder({ page })
    .include(".game-start")
    .include(".picker-list")
    .analyze();
  expect(found.violations).toEqual([]);
  await page.keyboard.press("ArrowDown");
  const active = await start.getAttribute("aria-activedescendant");
  await expect(page.locator(`[id="${active}"]`)).toHaveText(
    /Rin · Wording number 1432\./,
  );
  // Escape and leaving the field keep the old choice.
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(start).toHaveValue(/^Conversation start · Ada/);
  await start.fill("nothing like this");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(start).toHaveValue(/^Conversation start · Ada/);
  // The list closes after a choice, although a label surrounds the field.
  await start.fill("number 4321.");
  await options.click();
  await expect(options).toHaveCount(0);
  await expect(start).toHaveValue("Ada · Wording number 4321.");
  await expect(page.locator('[data-card-id="line-4321"]')).toHaveAttribute(
    "data-start",
    "true",
  );
});
