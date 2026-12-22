import { test, expect } from "@playwright/test";
import { freePort } from "./ports";
import { button, gameApp, tab, view } from "./gameApp";
import { choice, line } from "../shared/game.ts";

const app = gameApp(await freePort());

test("Routes follows conversations that depend on earlier ones", async ({
  page,
}) => {
  await app.open(page, (g, scene) => {
    const make = (id: string, text: string, entry?: string) => {
      const l = { ...line(scene), id, text, entry };
      g.lines.push(l);
      return l;
    };
    g.variables = ["Coins", "Key", "Weather"].map((title) => ({
      id: title,
      title,
      kind: "Number",
      character: "",
      initial: 0,
    }));
    const work = make("work", "The mill needs hands.", "mill");
    make("paid", "Come back tomorrow.");
    work.choices = [
      {
        ...choice(),
        text: "Work a day",
        target: "work",
        effects: [{ variable: "Coins", op: "add", value: 1 }],
      },
      { ...choice(), text: "Leave", target: "paid" },
    ];
    const shop = make("shop", "Five coins for the key.", "shop");
    shop.requirements = [{ variable: "Coins", op: ">=", value: 5 }];
    const storm = make("storm", "The storm has come.", "storm");
    storm.requirements = [{ variable: "Weather", op: ">", value: 0 }];
  });
  await view(page, "Playtest", "Routes", "Simulate routes");
  await expect(page.getByText(/0 trapped states/)).toBeVisible();
  await expect(page.getByText(/too many combinations/)).toHaveCount(0);
  // Only what truly cannot happen, with the reason next to it.
  const closed = page.getByRole("list", { name: "Unreachable" });
  await expect(closed.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByText(/No choice changes Weather/)).toBeVisible();
  await expect(
    page.getByText("Work a day → Work a day", { exact: false }).last(),
  ).toBeVisible();
  await button(page, "Run checks").click();
  await expect(button(page, "Blocked start · storm")).toBeVisible();
  await expect(button(page, "Blocked start · shop")).toHaveCount(0);
  if (process.env.SHOTS)
    await page
      .locator("main")
      .screenshot({ path: process.env.SHOTS + "/routes.png" });
  await closed.getByRole("button").click();
  await expect(page.locator("textarea").first()).toHaveValue(
    "The storm has come.",
  );
  await tab(page, "Deliver", "Export");
  await expect(page.getByText(/dialogue lines/)).toBeVisible();
  await expect(page.getByText(/Unreachable from start/)).toHaveCount(0);
});

test("Routes says when only a second visit gets stuck", async ({ page }) => {
  await app.open(page, (g, scene) => {
    g.variables = [
      { id: "x", title: "Met", kind: "Flag", character: "", initial: 0 },
    ];
    const hello = { ...line(scene), id: "a", text: "Welcome!", entry: "hello" };
    hello.choices = [
      {
        ...choice(),
        text: "Thanks",
        conditions: [{ variable: "x", op: "=", value: 0 }],
        effects: [{ variable: "x", op: "set", value: 1 }],
      },
    ];
    g.lines = [hello];
  });
  await view(page, "Playtest", "Routes", "Simulate routes", "Run checks");
  await expect(page.getByText(/0 trapped states$/)).toBeVisible();
  await expect(page.getByText(/1 more trapped state when/)).toBeVisible();
  await expect(page.getByText("Thanks · then Welcome!")).toBeVisible();
  await expect(
    page.getByText(/^Checks passed · .* played again$/),
  ).toBeVisible();
  if (process.env.SHOTS)
    await page
      .locator("main")
      .screenshot({ path: process.env.SHOTS + "/routes-again.png" });
});
