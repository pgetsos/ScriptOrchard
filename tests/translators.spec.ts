import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());
const fill = (g: Game, scene: string) => {
  g.lines = [
    {
      ...line(scene),
      id: "ask",
      speaker: "Mira",
      text: "Hello {name}",
      choices: [{ ...choice(), id: "yes", text: "Yes", target: "end" }],
    },
    {
      ...line(scene),
      id: "end",
      speaker: "Ivo",
      text: "The tide turns",
      translations: { el: "Γυρίζει" },
      translatedFrom: { el: "The tide turns" },
    },
    { ...line(scene), id: "bell", entry: "bell" },
  ];
};

test("Files for translators name what they leave out", async ({ page }) => {
  await app.open(page, fill);
  await tab(page, "Deliver", "Export");
  const save = button(page, "Download for translators");
  const part = page.getByRole("region", { name: "Translators" });
  await expect(part.getByText("Before you download · 1")).toBeVisible();
  await expect(part.getByText("Narration · bell")).toBeVisible();
  const get = async () => {
    const download = page.waitForEvent("download");
    await save.click();
    const file = await download;
    return {
      name: file.suggestedFilename(),
      bytes: new Uint8Array(readFileSync(await file.path())),
    };
  };
  const one = await get();
  expect(one.name).toBe("dialogue-el.xlf");
  expect(strFromU8(one.bytes)).toContain('trgLang="el"');
  // One file for each language, because the format holds only one.
  const into = page.getByLabel("Translate into");
  await into.fill("el, fr");
  await page.getByLabel("File for translators").selectOption("po");
  const two = await get();
  expect(Object.keys(unzipSync(two.bytes)).sort()).toEqual([
    "dialogue-el.po",
    "dialogue-fr.po",
  ]);
  await page.getByLabel("File for translators").selectOption("xlsx");
  expect((await get()).name).toBe("dialogue.xlsx");
  await into.fill("not a language");
  await expect(save).toBeDisabled();
  await expect(page.getByText(/Use language codes such as/)).toBeVisible();
});

test("An import shows what changes, and one Undo takes it back", async ({
  page,
}) => {
  await app.open(page, fill);
  await tab(page, "Deliver", "Localization");
  await page.getByLabel("Language code").fill("el");
  await page.getByLabel("Translated file").setInputFiles({
    name: "back.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "id;source;el\n" +
        "ask;Hello {name};Γεια\n" +
        "yes;Yes;Ναι\n" +
        "end;The tide turned;Γύρισε\n" +
        "speaker:Mira;Mira;Μίρα\n" +
        "gone;x;y\n",
    ),
  });
  const review = page.getByRole("region", { name: "Translation import" });
  await expect(review).toContainText("2 new · 0 changed");
  await expect(review).toContainText("“{name}” is missing");
  await expect(review).toContainText("In your project: Γυρίζει");
  await expect(review).toContainText("In the file: Γύρισε");
  await expect(button(page, "Apply 2 translations")).toBeEnabled();
  await review.getByLabel("Import these too").check();
  await button(page, "Apply 3 translations").click();
  await expect(page.getByLabel("Translation ask")).toHaveValue("Γεια");
  await expect(page.getByLabel("Translation end")).toHaveValue("Γυρίζει");
  await page.getByText(/^Speaker names/).click();
  await expect(page.getByLabel("Mira in el")).toHaveValue("Μίρα");
  await button(page, "Undo").click();
  await expect(page.getByLabel("Translation ask")).toHaveValue("");
  await expect(page.getByLabel("Mira in el")).toHaveValue("");
  // A name typed here is saved, and can be approved.
  await page.getByLabel("Ivo in el").fill("Ίβο");
  await page
    .getByRole("button", { name: "Approve name", disabled: false })
    .click();
  await expect(button(page, "Saved")).toBeVisible();
  const { project } = await app.project(page);
  expect(project.game!.speakers).toEqual([
    {
      id: "speaker:Ivo",
      text: "Ivo",
      translations: { el: "Ίβο" },
      translatedFrom: { el: "Ivo" },
      approvals: { el: { text: "Ίβο", source: "Ivo" } },
    },
  ]);
});

test("A damaged file changes nothing and says why", async ({ page }) => {
  await app.open(page, fill);
  await tab(page, "Deliver", "Localization");
  await page.getByLabel("Translated file").setInputFiles({
    name: "bad.xlf",
    mimeType: "application/xml",
    buffer: Buffer.from('<!DOCTYPE x [<!ENTITY a "b">]><xliff/>'),
  });
  await expect(page.getByRole("alert").first()).toContainText(/rules/);
});
