import { test, expect } from "@playwright/test";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { line } from "../shared/game.ts";

const app = gameApp(await freePort());

test("A language keeps one spelling however it is typed", async ({ page }) => {
  await app.open(page, (g, scene) => {
    g.lines = [
      {
        ...line(scene),
        id: "a",
        text: "Hello",
        translations: { pt_BR: "Olá" },
      },
      { ...line(scene), id: "b", text: "Goodbye" },
    ];
  });
  await tab(page, "Deliver", "Localization");
  const code = page.getByLabel("Language code");
  await code.fill("pt-br");
  await expect(page.getByText("1 / 2 translated")).toBeVisible();
  await page.getByLabel("Translation b").fill("Adeus");
  await expect(button(page, "Saved")).toBeVisible();
  const saved = (await app.project(page)).project.game!.lines;
  expect(saved.map((l) => l.translations)).toEqual([
    { pt_BR: "Olá" },
    { pt_BR: "Adeus" },
  ]);
  // The exported file comes back without a change.
  await tab(page, "Deliver", "Export");
  const download = page.waitForEvent("download");
  await button(page, "Dialogue CSV").click();
  const file = await (await download).path();
  await tab(page, "Deliver", "Localization");
  await page.getByLabel("Translated Dialogue CSV").setInputFiles({
    name: "dialogue.csv",
    mimeType: "text/csv",
    buffer: (await import("node:fs")).readFileSync(file),
  });
  await expect(page.getByText(/0 new · 0 changed · 2 unchanged/)).toBeVisible();
  await expect(page.getByText(/Ignored columns/)).toHaveCount(0);
  await code.fill("p");
  await expect(page.getByText(/Use a language code/)).toBeVisible();
});
