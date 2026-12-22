import { test, expect, type Page } from "@playwright/test";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());
// A second of silence.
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
const rule = { variable: "x", op: ">" as const, value: 3 };
test.beforeEach(async ({ page }) => {
  await app.open(page, (g, scene) => {
    g.variables = [
      { id: "x", title: "Trust", kind: "Number", character: "", initial: 0 },
    ];
    const quest = (id: string, title: string) => ({
      id,
      title,
      objectives: "",
      requirements: "",
      rewards: "",
      dependencies: [] as string[],
      conditions: [],
      effects: [],
    });
    g.quests = [
      {
        ...quest("q", "Arrival"),
        steps: [{ id: "s", title: "Walk", optional: false, conditions: [] }],
      },
      { ...quest("r", "Departure"), dependencies: ["q"] },
    ];
    g.schedule = [
      { id: "t", npc: "Ada", place: "Mill", from: 8, until: 17, line: "a" },
    ];
    const a = { ...line(scene), id: "a", speaker: "Ada", text: "Hello" };
    a.position = { x: 40, y: 60 };
    a.audio = silence;
    a.recording = "Recorded";
    a.sequence = [{ id: "c", at: 2, kind: "Camera", value: "wide" }];
    a.requirements = [rule];
    a.choices = [
      {
        ...choice(),
        id: "c1",
        text: "Hi",
        target: "b",
        conditions: [rule, { any: [rule, { ...rule, value: 5 }] }],
        effects: [{ variable: "x", op: "add", value: 1 }],
      },
    ];
    const b = { ...line(scene), id: "b", speaker: "Rin", text: "Well met" };
    b.position = { x: 500, y: 90 };
    g.lines = [a, b];
  });
});
async function saved(page: Page): Promise<Game> {
  await expect(button(page, "Saved")).toBeVisible();
  return (await app.project(page)).project.game!;
}
/** The action changes the game, and Undo in its notice brings it all back. */
async function undoes(page: Page, message: string, act: () => Promise<void>) {
  const before = await saved(page);
  await act();
  const notice = page.locator(".toast").filter({ hasText: message });
  await expect(notice).toBeVisible();
  await expect
    .poll(async () => JSON.stringify(await saved(page)))
    .not.toBe(JSON.stringify(before));
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => saved(page)).toEqual(before);
}
const openAll = (page: Page) =>
  page
    .locator(".game-workspace details")
    .evaluateAll((all) =>
      all.forEach((e) => ((e as HTMLDetailsElement).open = true)),
    );

test("Everything removed from a line can come back", async ({ page }) => {
  await button(page, "Line details").click();
  await openAll(page);
  const press = (name: string, nth = 0) =>
    page
      .locator("aside")
      .getByRole("button", { name, exact: true })
      .nth(nth)
      .click();
  await undoes(page, "Rule removed", () => press("Remove rule"));
  await undoes(page, "Rule removed", () => press("Remove rule", 1));
  await undoes(page, "OR group removed", () => press("Remove OR group"));
  await undoes(page, "Effect removed", () => press("Remove effect"));
  await undoes(page, "Cue removed", () => press("Remove cue"));
  await undoes(page, "Take removed", () => press("Remove take"));
});
test("Layout, quests, shifts and takes can come back", async ({ page }) => {
  await tab(page, "Design", "Flowchart");
  await undoes(page, "Layout reset", () =>
    button(page, "Reset layout").click(),
  );
  await undoes(page, "Position unpinned", () => button(page, "Unpin").click());
  await tab(page, "Design", "Quests");
  await openAll(page);
  await undoes(page, "Objective removed", () =>
    button(page, "Remove objective").click(),
  );
  await undoes(page, "Quest dependency removed", () =>
    page
      .locator("[data-card-id=r]")
      .getByRole("button", { name: /Arrival/ })
      .click(),
  );
  await tab(page, "Design", "Schedules");
  await undoes(page, "Shift deleted", () =>
    button(page, "Delete shift").click(),
  );
  await tab(page, "Deliver", "Production");
  await undoes(page, "Take removed", async () => {
    await button(page, "Remove take").click();
    await page.getByRole("dialog").getByText("Remove take").click();
  });
});
