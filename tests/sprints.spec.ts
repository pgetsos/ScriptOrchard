import { readFile } from "node:fs/promises";
import AxeBuilder from "./axe";
import type { Page } from "@playwright/test";
import {
  addDays,
  addMonths,
  dayHere,
  monthOf,
  type Writing,
} from "../shared/writingDays";
import { expect, test } from "./desk";

const statistics = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Writing statistics");
  // The search can take a moment to arrive.
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveValue(
    "Writing statistics",
  );
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Writing statistics" });
  await expect(dialog.getByText("Current streak")).toBeVisible();
  return dialog;
};
/** Types and lets the pauses of the editor pass on the page's own clock. */
async function write(page: Page, words: string) {
  await page.keyboard.type(words);
  await page.clock.runFor(3000);
}

test("a sprint counts what this person writes, and ends quietly", async ({
  desk,
}) => {
  const { page, text, url } = desk;
  await desk.scenes({ body: "<p>One two.</p>" });
  const mine = async (): Promise<Writing> =>
    (await page.request.get(url + "api/writing")).json();
  const other = await desk.join("anna", "editor");
  await page.clock.install();
  await page.reload();
  await text.click();
  await page.keyboard.press("ControlOrMeta+End");
  await write(page, " Before");
  const goals = page.getByRole("button", { name: /writing goals/ });
  await goals.click();
  const minutes = page.getByRole("spinbutton", { name: "Minutes" });
  await expect(minutes).toHaveValue("25");
  // Shorter ones than ten minutes don't start.
  await minutes.fill("5");
  await page.keyboard.press("Enter");
  await expect(minutes).toBeVisible();
  await minutes.fill("10");
  await page.keyboard.press("Enter");
  const clock = page.getByRole("group", { name: "Sprint" });
  await expect(clock).toContainText("10 min left · 0 words");
  // The caret is back in the text.
  await expect(text).toBeFocused();
  await write(page, " and four more words");
  await expect(clock).toContainText("4 words");

  // Words of others arrive, and don't count.
  const theirs = other.getByRole("textbox", {
    name: "Scene text",
    exact: true,
  });
  await theirs.click();
  // The browser reports the caret of a click a moment later.
  await other.waitForTimeout(200);
  await other.keyboard.press("ControlOrMeta+Home");
  await other.waitForTimeout(200);
  await other.keyboard.type("Anna wrote this. ");
  await expect(async () => {
    await page.clock.runFor(2000);
    await expect(text).toContainText("Anna wrote this.", { timeout: 500 });
  }).toPass();
  await expect(clock).toContainText("4 words");

  // A reload and another page don't end it.
  await page.clock.runFor(120_000);
  await page.reload();
  await expect(clock).toContainText("4 words");
  await expect(clock).toContainText(/[78] min left/);
  await page
    .getByRole("complementary", { name: "Workspace navigation" })
    .getByRole("button", { name: "Codex", exact: true })
    .click();
  await expect(clock).toHaveCount(0);
  // Small steps: how much time is left depends on the computer, and the
  // message goes away by itself.
  await expect(async () => {
    await page.clock.runFor(5000);
    await expect(
      page.getByText("Sprint finished: 4 words in 10 minutes.").last(),
    ).toBeVisible({ timeout: 100 });
  }).toPass({ intervals: [0] });
  await expect.poll(async () => (await mine()).sprints.length).toBe(1);
  expect((await mine()).sprints[0]).toMatchObject({ minutes: 10, words: 4 });
  const theirList = async (): Promise<Writing> =>
    (await other.request.get(url + "api/writing")).json();
  await expect
    .poll(async () => (await theirList()).days.map((x) => x.words))
    .toEqual([3]);
  expect((await theirList()).sprints).toEqual([]);
});

test("a sprint that ends without a connection is kept", async ({
  desk,
  context,
}) => {
  const { page, text, url } = desk;
  await page.clock.install();
  await page.reload();
  await text.click();
  await page.getByRole("button", { name: /writing goals/ }).click();
  await page.getByRole("button", { name: "Start sprint" }).click();
  await write(page, "Three words here");
  await context.setOffline(true);
  await page.clock.runFor(120_000);
  await page.getByRole("button", { name: "End sprint" }).click();
  await expect(
    page.getByText("Sprint finished: 3 words in 2 minutes.").last(),
  ).toBeVisible();
  await context.setOffline(false);
  await expect
    .poll(async () => {
      const { sprints }: Writing = await (
        await page.request.get(url + "api/writing")
      ).json();
      return sprints.map((x) => [x.minutes, x.words]);
    })
    .toEqual([[2, 3]]);
});

test("statistics are read, changed and exported from the keyboard", async ({
  desk,
}) => {
  const { page, url } = desk;
  const today = dayHere(),
    yesterday = addDays(today, -1);
  const put = async (words: string, day: string) => {
    const read = await page.request.get(url + "api/project");
    const { rev, project } = await read.json();
    project.title = "=Tide";
    project.acts[0].chapters[0].scenes[0].body += `<p>${words}</p>`;
    project.acts[0].chapters[0].scenes[0].html = true;
    const saved = await page.request.put(url + "api/project", {
      headers: { "X-Writer": "1" },
      data: { rev, project, label: "Autosave", day },
    });
    expect(saved.ok()).toBe(true);
  };
  await put("one two three", yesterday);
  await put("four five", today);
  await desk.reload();
  const dialog = await statistics(page);
  const figure = (name: string) =>
    dialog.locator("dl > div", { hasText: name }).locator("dd");
  await expect(figure("Current streak")).toHaveText("2 days");
  const cell = (day: string) =>
    dialog.locator(".calendar").getByRole("button", {
      name: new RegExp(
        new Date(day + "T00:00:00Z").toLocaleDateString("en-US", {
          timeZone: "UTC",
          month: "long",
          day: "numeric",
          year: "numeric",
        }),
      ),
    });
  await expect(cell(today)).toHaveAccessibleName(/: 2 words$/);
  // One stop for the tab key, and arrows for the days, also into last month.
  await expect(dialog.locator(".calendar [tabindex='0']")).toHaveCount(1);
  await cell(today).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(yesterday)).toBeFocused();
  await expect(dialog.locator(".calendar-day")).toContainText("3 words");
  await page.keyboard.press("PageUp");
  const month = addMonths(monthOf(yesterday), -1);
  await expect(
    dialog.getByRole("heading", {
      name: new Date(month + "T00:00:00Z").toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "long",
        year: "numeric",
      }),
    }),
  ).toBeVisible();
  // A single day of rest.
  await dialog.getByRole("button", { name: "Make it a day of rest" }).click();
  await expect(dialog.locator(".calendar-day")).toContainText("day of rest");
  await dialog.getByRole("checkbox", { name: "Sunday" }).check();
  const stored = async (): Promise<Writing> =>
    (await page.request.get(url + "api/writing")).json();
  await expect.poll(async () => (await stored()).rest.weekdays).toEqual([0]);
  const { rest } = await stored();
  expect(rest.days).toHaveLength(1);
  expect(monthOf(rest.days[0])).toBe(month);

  const weeks = dialog.getByRole("region", { name: "Words per week" });
  await expect(weeks.getByRole("row").nth(1)).toContainText(/\d/);
  await dialog.getByLabel("Period").selectOption("Months");
  await expect(
    dialog.getByRole("region", { name: "Words per month" }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ["", "Paper", "Forest"]) {
    await page.evaluate((name) => {
      document.documentElement.dataset.theme = name;
    }, theme);
    const { violations } = await new AxeBuilder({ page })
      .include("dialog[open]")
      .analyze();
    expect(violations).toEqual([]);
  }
  expect(
    await dialog.evaluate((x) => x.scrollWidth - x.clientWidth),
  ).toBeLessThanOrEqual(0);

  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export days as CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  // A title is never a formula for a spreadsheet.
  expect(csv).toBe(
    "\uFEFF" +
      [
        '"date","project","words"',
        `"${yesterday}","'=Tide","3"`,
        `"${today}","'=Tide","2"`,
      ].join("\r\n"),
  );
  await expect(
    dialog.getByRole("button", { name: "Export sprints as CSV" }),
  ).toBeDisabled();

  await dialog.getByRole("button", { name: "Delete my statistics" }).click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Delete statistics" })
    .click();
  await expect(figure("Current streak")).toHaveText("0 days");
  const { days } = await stored();
  expect(days).toEqual([]);
});
