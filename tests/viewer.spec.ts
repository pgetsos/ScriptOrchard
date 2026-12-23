import { test, expect, type Page } from "@playwright/test";
import { freePort } from "./ports";
import { gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());
function fill(g: Game, scene: string) {
  g.variables = [
    {
      id: "x",
      key: "trust",
      title: "Trust",
      kind: "Number",
      character: "",
      initial: 0,
    },
  ];
  const quest = {
    id: "q",
    title: "Arrival",
    objectives: "",
    requirements: "",
    rewards: "",
    dependencies: [],
    conditions: [{ variable: "x", op: ">" as const, value: 0 }],
    effects: [{ variable: "x", op: "add" as const, value: 1 }],
    steps: [{ id: "s", title: "Walk", optional: false, conditions: [] }],
  };
  g.quests = [quest, { ...quest, id: "q2", title: "Leave", steps: [] }];
  g.quests[1].dependencies = ["q"];
  g.schedule = [
    { id: "s", npc: "Ada", place: "Mill", from: 0, until: 0, line: "a" },
  ];
  const a = { ...line(scene), id: "a", speaker: "Ada", text: "Hello" };
  a.sequence = [{ id: "c", at: 0, kind: "Pause", value: "1" }];
  a.translations = { fr: "Bonjour" };
  a.choices = [
    { ...choice(), id: "c1", text: "Hi", target: "b" },
    { ...choice(), id: "c2", text: "Bye" },
  ];
  const b = { ...line(scene), id: "b", speaker: "Rin", text: "Well met" };
  g.lines = [a, b];
}
// Readiness and Production are not offered to readers. See reading.spec.ts.
const pages = [
  ["Write", "Dialogue"],
  ["Write", "Cutscenes"],
  ["Design", "State"],
  ["Design", "Quests"],
  ["Design", "Schedules"],
  ["Design", "Story map"],
  ["Playtest", "Routes"],
  ["Playtest", "Play"],
  ["Deliver", "Localization"],
  ["Deliver", "Export"],
];
/** Uses every control that looks usable, except those that leave the page. */
async function tryAll(page: Page) {
  const main = page.locator("main .game-workspace");
  const refused: string[] = [];
  const alert = page.getByText("Your account is read-only.");
  await main
    .locator("details")
    .evaluateAll((all) =>
      all.forEach((e) => ((e as HTMLDetailsElement).open = true)),
    );
  // Buttons that would change the story are missing or disabled.
  const buttons = await main
    .locator("button:enabled")
    .evaluateAll((all) =>
      all
        .filter((e) => (e as HTMLElement).offsetParent)
        .map((e) =>
          (e.getAttribute("aria-label") || e.textContent || "").trim(),
        ),
    );
  refused.push(
    ...buttons.filter((x) =>
      /^(\+|Add|New|Remove|Delete|Create|Link|Connect|Import|Apply|Approve|Attach|Record|Unpin|Duplicate|Edit|Suggest|Localize|Use|Replace|Draft|Split|Merge|Move)\b/i.test(
        x,
      ),
    ),
  );
  const fields = main.locator(
    "input:enabled:not([type=file]), textarea:enabled, select:enabled",
  );
  for (let i = 0; i < (await fields.count()); i++) {
    const field = fields.nth(i);
    if (!(await field.isVisible())) continue;
    const { name, kind, editable } = await field.evaluate((e) => {
      const input = e as HTMLInputElement;
      return {
        name:
          e.getAttribute("aria-label") ||
          e.closest("label")?.textContent ||
          e.id,
        kind: e.tagName === "SELECT" ? "select" : input.type,
        editable: !input.readOnly,
      };
    });
    if (!editable) continue;
    if (kind === "select") {
      const options = await field
        .locator("option")
        .evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
      if (options.length > 1) await field.selectOption(options.at(-1)!);
    } else if (kind === "checkbox") await field.click();
    else if (kind === "range") await field.press("ArrowRight");
    else await field.fill(kind === "number" ? "7" : "zz");
    if (await alert.count()) refused.push(name);
  }
  return refused;
}
test("A viewer finds no control that refuses", async ({ page, browser }) => {
  await app.open(page, fill);
  const viewer = await app.asViewer(page, browser);
  await viewer.getByRole("button", { name: "Game", exact: true }).click();
  for (const [group, name] of pages) {
    await tab(viewer, group, name);
    expect.soft(await tryAll(viewer), group + " · " + name).toEqual([]);
    if (process.env.SHOTS)
      await viewer.screenshot({
        path: `${process.env.SHOTS}/viewer-${name}.png`,
      });
  }
  expect((await app.project(page)).project.game!.lines).toHaveLength(2);
  await viewer.context().close();
});
