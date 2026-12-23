import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, type Desk } from "./desk";

const body = async (desk: Desk) =>
  (await desk.project()).acts[0].chapters[0].scenes[0].body;
const card = (page: Page) => page.getByRole("dialog", { name: /^Synonyms/ });
/** Puts the caret into a word. */
async function into(page: Page, word: string) {
  await page.evaluate((word) => {
    const walker = document.createTreeWalker(
      document.querySelector(".tiptap")!,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(word);
      if (at < 0) continue;
      document.querySelector<HTMLElement>(".tiptap")!.focus();
      getSelection()!.collapse(node, at + 1);
      return;
    }
    throw Error("No " + word);
  }, word);
  await page.waitForTimeout(200);
}

test("a word is replaced by a synonym with the keyboard alone", async ({
  desk,
}) => {
  const { page, text } = desk;
  const start =
    '<p><em>Lanterns</em><span data-footnote="note-0001">Old ones.</span> burned. She walked home.</p>';
  await desk.scenes({ body: start });
  await into(page, "Lanterns");
  await page.keyboard.press("ControlOrMeta+Alt+y");
  await expect(card(page)).toHaveAccessibleName("Synonyms for “Lanterns”");
  await expect(card(page).getByRole("button", { name: "lamps" })).toBeFocused();
  await expect(page.locator(".tiptap .looked-up")).toHaveText("Lanterns");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveCount(0);
  // Capitals, italics and the footnote stay, and the caret is behind the word.
  await expect(text).toBeFocused();
  const changed = start.replace("Lanterns", "Lamps");
  await expect.poll(() => body(desk)).toBe(changed);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => body(desk)).toBe(start);

  // Arrows go through the words, and Escape leaves all as it was.
  await into(page, "walked");
  await page.keyboard.press("ControlOrMeta+Alt+y");
  const buttons = card(page).locator(".thesaurus-list button");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(buttons.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(buttons.nth(1)).not.toBeFocused();
  await page.keyboard.press("Home");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  // Another word can be looked up from here.
  await page.getByLabel("Look up an English word").fill("ran");
  await page.keyboard.press("Enter");
  await expect(card(page).locator("h3").first()).toContainText("run");
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(page.locator(".tiptap .looked-up")).toHaveCount(0);
  expect(await body(desk)).toBe(start);
});

test("a right click offers synonyms for that word", async ({ desk }) => {
  const { page, text } = desk;
  await desk.scenes({ body: "<p>The happy end. A long night.</p>" });
  const at = await text.evaluate((el) => {
    const range = document.createRange(),
      node = el.querySelector("p")!.firstChild!;
    range.setStart(node, 5);
    range.setEnd(node, 6);
    const box = range.getBoundingClientRect();
    return { x: box.left, y: box.top + box.height / 2 };
  });
  await page.mouse.click(at.x, at.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "“happy”" });
  await menu.getByRole("menuitem", { name: "Synonyms" }).click();
  await expect(card(page)).toHaveAccessibleName("Synonyms for “happy”");
  const opposite = card(page).getByRole("group", { name: "Opposite" }).first();
  await opposite.getByRole("button", { name: "unhappy" }).click();
  await expect(text).toHaveText("The unhappy end. A long night.");
  // Shift keeps the browser's own menu.
  await page.keyboard.down("Shift");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("the thesaurus says what it can't do", async ({ desk, context }) => {
  const { page, text } = desk;
  await desk.scenes({ body: "<p>Ο λύχνος έσβησε.</p>" });
  await desk.edit((p) => (p.language = "el"));
  await into(page, "λύχνος");
  await page.keyboard.press("ControlOrMeta+Alt+y");
  await expect(card(page)).toContainText("The thesaurus is English only");
  await expect(card(page)).toContainText("No English synonyms for “λύχνος”.");
  await context.setOffline(true);
  await page.getByLabel("Look up an English word").fill("lamp");
  await page.keyboard.press("Enter");
  await expect(card(page)).toContainText(
    "The thesaurus is on the server, which can’t be reached now.",
  );
  await context.setOffline(false);
  await page.keyboard.press("Escape");
  await expect(text).toHaveText("Ο λύχνος έσβησε.");
});

test("the thesaurus fits a phone and every theme", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>She walked home.</p>" });
  await page.setViewportSize({ width: 390, height: 700 });
  await into(page, "walked");
  await page.keyboard.press("ControlOrMeta+Alt+y");
  await expect(card(page).locator("h3").first()).toBeVisible();
  for (const theme of ["", "Paper", "Forest"]) {
    await page.evaluate((name) => {
      document.documentElement.dataset.theme = name;
    }, theme);
    const { violations } = await new AxeBuilder({ page })
      .include(".thesaurus")
      .analyze();
    expect(violations).toEqual([]);
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: `${process.env.QA_SHOTS}/th-${theme || "Midnight"}.png`,
      });
  }
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(700);
});

test("the card leaves its word in view on a phone", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({
    body:
      "<p>It was late.</p>".repeat(8) +
      "<p>She walked home.</p>" +
      "<p>It was late.</p>".repeat(20),
  });
  await page.setViewportSize({ width: 390, height: 700 });
  await into(page, "walked");
  await page.evaluate(() =>
    getSelection()!.focusNode!.parentElement!.scrollIntoView({
      block: "center",
    }),
  );
  await page.keyboard.press("ControlOrMeta+Alt+y");
  await expect(card(page).locator("h3").first()).toBeVisible();
  const word = page.locator(".tiptap .looked-up");
  await expect(word).toBeInViewport();
  await expect
    .poll(async () => {
      const a = (await word.boundingBox())!,
        b = (await card(page).boundingBox())!;
      return a.y + a.height <= b.y || b.y + b.height <= a.y;
    })
    .toBe(true);
  // What has no room can be scrolled to.
  await page.keyboard.press("End");
  await expect(
    card(page).locator(".thesaurus-list button").last(),
  ).toBeInViewport();
});

test("the menu of a finding offers synonyms too", async ({ desk }) => {
  const { page, text } = desk;
  await desk.scenes({ body: "<p>It was an good end. She recieved it.</p>" });
  const at = (word: string) =>
    text.evaluate((el, word) => {
      const range = document.createRange(),
        walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let x = walker.nextNode(); x; x = walker.nextNode()) {
        const i = x.textContent!.indexOf(word);
        if (i < 0) continue;
        range.setStart(x, i + 1);
        range.setEnd(x, i + 2);
        const box = range.getBoundingClientRect();
        return { x: box.left, y: box.top + box.height / 2 };
      }
      throw Error("No " + word);
    }, word);
  const menu = page.getByRole("menu", { name: /^Corrections for/ });
  // A misspelled word has corrections, and no synonyms.
  await expect(page.locator(".tiptap .proof-mark")).toHaveText([
    "an good",
    "recieved",
  ]);
  const wrong = await at("recieved");
  await page.mouse.click(wrong.x, wrong.y, { button: "right" });
  await expect(menu.getByRole("menuitem", { name: "received" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Synonyms" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const good = await at("good");
  await page.mouse.click(good.x, good.y, { button: "right" });
  await expect(menu).toHaveAccessibleName("Corrections for “an good”");
  await menu.getByRole("menuitem", { name: "Synonyms" }).click();
  await expect(card(page)).toHaveAccessibleName("Synonyms for “good”");
  await page.keyboard.press("Escape");
  await expect(text).toBeFocused();
});

test.describe("while the words are on their way", () => {
  test.use({ serviceWorkers: "block" });
  test("Escape closes the card, and letters don't land in the text", async ({
    desk,
  }) => {
    const { page, text } = desk;
    await desk.scenes({ body: "<p>The lantern went out.</p>" });
    let answer = () => {};
    const asked = new Promise<void>((done) => (answer = done));
    await page.route("**/api/thesaurus", async (route) => {
      await asked;
      await route.continue().catch(() => {});
    });
    await into(page, "lantern");
    await page.keyboard.press("ControlOrMeta+Alt+y");
    await expect(card(page)).toContainText("Looking up…");
    await page.keyboard.type("xy");
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    await expect(text).toBeFocused();
    await expect(text).toHaveText("The lantern went out.");
    answer();
  });
});
