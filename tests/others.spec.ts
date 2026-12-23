import type { Page } from "@playwright/test";
import { htmlNotes, htmlText } from "../shared/text";
import { expect, test, type Desk } from "./desk";

// Two people write in the same place, and one of them presses Undo.

const id = "note-0001";
const body = async (desk: Desk) =>
  (await desk.project()).acts[0].chapters[0].scenes[0].body;
const words = async (desk: Desk) => htmlText(await body(desk)).trim();
const noted = async (desk: Desk) => htmlNotes(await body(desk))[0]?.text;
const card = (page: Page) =>
  page.getByRole("dialog", { name: "Footnote 1", exact: true });
const refused = (page: Page) =>
  page
    .locator(".toast")
    .getByText("This would also remove what someone else wrote here.");
async function atEnd(page: Page, paragraph: number) {
  await page
    .locator(".tiptap > p")
    .nth(paragraph)
    .click({ position: { x: 2, y: 8 } });
  await page.waitForTimeout(150);
  await page.keyboard.press("End");
}

test("Undo leaves a paragraph that somebody else put between", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>First.</p><p>End.</p>" });
  const ann = await desk.join("ann", "editor");
  await atEnd(page, 0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Mine.");
  await expect(ann.locator(".tiptap")).toContainText("Mine.");
  await atEnd(ann, 0);
  await ann.keyboard.press("Enter");
  await ann.keyboard.type("Hers.");
  await expect(page.locator(".tiptap")).toContainText("Hers.");
  const both = "First.\n\nHers.\n\nMine.\n\nEnd.";
  await expect.poll(() => words(desk)).toBe(both);
  await page.locator(".tiptap").press("ControlOrMeta+z");
  await expect(refused(page)).toBeVisible();
  expect(await words(desk)).toBe(both);
  // What was written since goes as usual, and comes back.
  await atEnd(page, 3);
  await page.keyboard.type(" Later.");
  await expect.poll(() => words(desk)).toContain("End. Later.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => words(desk)).toBe(both);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => words(desk)).toContain("End. Later.");
  // Her words can still be taken out by hand, and that can be undone.
  await page.getByText("Hers.").click({ clickCount: 3 });
  await page.keyboard.press("Delete");
  await expect.poll(() => words(desk)).not.toContain("Hers.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => words(desk)).toContain("Hers.");
  // Back in the text, they are safe from the next Undo as before.
  await expect(refused(page)).toBeHidden({ timeout: 12_000 });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => words(desk)).toBe(both);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(refused(page)).toBeVisible();
  expect(await words(desk)).toBe(both);
  // Redo takes out what was deleted on purpose.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => words(desk)).toContain("End. Later.");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => words(desk)).not.toContain("Hers.");
});

test("Undo leaves what somebody else wrote in the same footnote", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({
    body: `<p>The lantern<span data-footnote="${id}">First.</span> went out.</p><p>End.</p>`,
  });
  const ann = await desk.join("ann", "editor");
  const number = (x: Page) => x.locator(".tiptap .footnote-number");
  // A double click opens a note like a click.
  await number(page).dblclick();
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(600);
  await expect(card(page)).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type(" Mine.");
  await expect.poll(() => noted(desk)).toBe("First. Mine.");
  await expect(ann.locator(".tiptap")).toBeVisible();
  await ann.waitForTimeout(1500);
  await number(ann).click();
  await expect(card(ann)).toContainText("First. Mine.");
  await ann.keyboard.press("End");
  await ann.keyboard.type(" Hers.");
  await expect(card(page)).toContainText("First. Mine. Hers.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(refused(page)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await noted(desk)).toBe("First. Mine. Hers.");
});

test("two people write in one footnote of a shared draft at once", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({
    body: `<p>The lantern<span data-footnote="${id}">Start.</span> went out.</p><p>End.</p>`,
  });
  const ann = await desk.join("ann", "editor");
  for (const each of [page, ann]) {
    await each.getByRole("button", { name: "Co-write", exact: true }).click();
    const dialog = each.getByRole("dialog", { name: /Co-write/ });
    await expect(dialog.getByText("In sync")).toBeVisible();
    await dialog.locator(".footnote-number").click();
    await expect(card(each)).toContainText("Start.");
    await each.keyboard.press("End");
  }
  await Promise.all([
    page.keyboard.type(" Mine is a whole sentence.", { delay: 40 }),
    ann.keyboard.type(" Hers is another one here.", { delay: 40 }),
  ]);
  const note = (x: Page) => card(x).getByRole("textbox").innerText();
  for (const each of [page, ann])
    for (const said of [
      " Mine is a whole sentence.",
      " Hers is another one here.",
    ])
      await expect.poll(() => note(each)).toContain(said);
  expect(await note(page)).toBe(await note(ann));
  // Undo takes back one's own words and nothing else.
  for (let i = 0; i < 8 && (await note(page)).includes("Mine"); i++) {
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(150);
  }
  await expect.poll(() => note(page)).toBe("Start. Hers is another one here.");
  await expect.poll(() => note(ann)).toBe("Start. Hers is another one here.");
  for (let i = 0; i < 8 && !(await note(page)).includes("sentence."); i++) {
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.waitForTimeout(150);
  }
  await expect.poll(() => note(ann)).toContain(" Mine is a whole sentence.");
  await page.keyboard.press("Escape");
  const dialog = page.getByRole("dialog", { name: /Co-write/ });
  await expect(dialog.getByText("In sync")).toBeVisible();
  await dialog.getByRole("button", { name: "Publish draft" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => noted(desk)).toContain(" Hers is another one here.");
  expect(await noted(desk)).toContain(" Mine is a whole sentence.");
});
