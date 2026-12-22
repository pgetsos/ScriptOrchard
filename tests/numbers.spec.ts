import { test, expect, type Locator, type Page } from "@playwright/test";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());
/** Types like a person: empties the field, then one key at a time. */
async function type(field: Locator, text: string) {
  await field.focus();
  await field.press("ControlOrMeta+a");
  await field.press("Backspace");
  await field.pressSequentially(text);
  await expect(field).toHaveValue(text);
}
async function saved(page: Page): Promise<Game> {
  await expect(button(page, "Saved")).toBeVisible();
  return (await app.project(page)).project.game!;
}
test.beforeEach(async ({ page }) => {
  await app.open(page, (g, scene) => {
    g.variables = [
      { id: "x", title: "Trust", kind: "Number", character: "", initial: 0 },
    ];
    g.schedule = [
      { id: "s", npc: "Ada", place: "Mill", from: 8, until: 17, line: "a" },
    ];
    const a = { ...line(scene), id: "a", speaker: "Ada", text: "Hello" };
    a.requirements = [{ variable: "x", op: ">", value: -9 }];
    a.sequence = [{ id: "c", at: 0, kind: "Pause", value: "1" }];
    a.choices = [
      {
        ...choice(),
        id: "c1",
        text: "Hi",
        conditions: [{ variable: "x", op: ">", value: -9 }],
        effects: [{ variable: "x", op: "add", value: 1 }],
      },
      { ...choice(), id: "c2", text: "Bye" },
    ];
    g.lines = [a];
  });
});

test("Negative numbers and decimals can be typed in every rule", async ({
  page,
}) => {
  await button(page, "Line details").click();
  const details = page.locator("aside");
  await details
    .locator("details")
    .evaluateAll((all) =>
      all.forEach((e) => ((e as HTMLDetailsElement).open = true)),
    );
  const field = (name: string, nth = 0) =>
    details.getByRole("spinbutton", { name, exact: true }).nth(nth);
  await type(field("Value"), "-5");
  await type(field("Value", 1), "-0.25");
  await type(field("Threshold"), "-12");
  await type(field("Seconds"), "1.5");
  const [l] = (await saved(page)).lines;
  expect(l.requirements).toEqual([{ variable: "x", op: ">", value: -12 }]);
  expect(l.choices[0].conditions).toEqual([
    { variable: "x", op: ">", value: -5 },
  ]);
  expect(l.choices[0].effects).toEqual([
    { variable: "x", op: "add", value: -0.25 },
  ]);
  expect(l.sequence![0].at).toBe(1.5);
});
test("An unfinished number changes nothing and leaves with the field", async ({
  page,
}) => {
  await tab(page, "Design", "State");
  const field = page.getByLabel("Initial value");
  await type(field, "-5");
  await field.press("ControlOrMeta+a");
  await field.press("Backspace");
  await expect(field).toHaveValue("");
  await field.pressSequentially("-");
  // The stored value stays until there is a number again.
  expect((await saved(page)).variables[0].initial).toBe(-5);
  await field.blur();
  await expect(field).toHaveValue("-5");
  // The browser must not keep the minus sign that it does not report.
  await field.focus();
  await field.press("End");
  await field.pressSequentially("1");
  await expect(field).toHaveValue("-51");
  expect((await saved(page)).variables[0].initial).toBe(-51);
});
test("Limits apply when the field is left, and seconds can be cleared", async ({
  page,
}) => {
  await tab(page, "Design", "Schedules");
  const until = page.getByLabel("until");
  await type(until, "99");
  await until.blur();
  await expect(until).toHaveValue("23");
  expect((await saved(page)).schedule![0].until).toBe(23);
  await tab(page, "Deliver", "Production");
  const seconds = page.getByLabel("Seconds");
  await type(seconds, "2.75");
  expect((await saved(page)).lines[0].takes?.[""].seconds).toBe(2.75);
  await seconds.fill("");
  await seconds.blur();
  await expect(seconds).toHaveValue("");
  expect((await saved(page)).lines[0].takes?.[""].seconds).toBeUndefined();
  await tab(page, "Playtest", "Play");
  const trust = page.getByLabel(/^Trust/);
  await type(trust, "-3");
  await expect(page.getByText("Trust → -3", { exact: true })).toBeAttached();
});
