import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";

const app = gameApp(await freePort());

test("Story files name what they leave out, and Twine stories come in", async ({
  page,
}) => {
  await app.open(page, (g, scene) => {
    g.variables = [
      { id: "v", title: "Trust", kind: "Number", initial: 1, character: "" },
    ];
    g.lines = [
      {
        ...line(scene),
        id: "a",
        entry: "Harbour",
        speaker: "Mira",
        text: "Hello",
        emotion: "Calm",
        choices: [
          {
            ...choice(),
            id: "c",
            text: "Hi",
            target: "b",
            conditions: [{ variable: "v", op: ">", value: 0 }],
            effects: [{ variable: "v", op: "add", value: 1 }],
          },
          { ...choice(), id: "d", text: "Lost", target: "gone" },
        ],
      },
      { ...line(scene), id: "b", speaker: "Ivo", text: "Bye" },
    ];
  });
  await tab(page, "Deliver", "Export");
  const format = page.getByLabel("Story file");
  const get = async () => {
    const download = page.waitForEvent("download");
    await button(page, "Download story file").click();
    const file = await download;
    return {
      name: file.suggestedFilename(),
      text: readFileSync(await file.path(), "utf8"),
    };
  };
  await expect(page.getByText("Mira · Hello › Lost")).toBeVisible();
  const ink = await get();
  expect(ink.name).toBe("dialogue.ink");
  expect(ink.text).toContain("+ { trust > 0 } [Hi # id:c]");
  await format.selectOption("yarn");
  await expect(page.getByText(/^Kept as comments/)).toBeVisible();
  const yarn = await get();
  expect(yarn.name).toBe("dialogue.yarn");
  expect(yarn.text).toContain("-> Hi <<if $trust > 0>> #line:c");
  await format.selectOption("twine");
  expect((await get()).text).toContain("<tw-storydata");
  await format.selectOption("twee");
  const twee = await get();
  expect(twee.name).toBe("dialogue.twee");

  const twine = page.getByRole("region", { name: "Import from Twine" });
  const pick = page.getByLabel("Choose Twine story");
  await pick.setInputFiles({
    name: "bad.html",
    mimeType: "text/html",
    buffer: Buffer.from("<html></html>"),
  });
  await expect(twine.getByRole("alert")).toContainText("not a Twine story");
  await pick.focus();
  // The list scrolls to the picker, and the window stays where it is.
  await expect(twine.getByText("Choose Twine story")).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await pick.setInputFiles({
    ...twee,
    mimeType: "text/plain",
    buffer: Buffer.from(twee.text),
  });
  await expect(twine).toContainText("2 lines · 1 choice");
  // The picker is gone, so the section has the focus for the keyboard.
  await expect(twine).toBeFocused();
  await expect(twine).toContainText("harbour: /* emotion: Calm */");
  await twine.getByLabel(/Words before a colon are the speaker/).check();
  await button(page, "Add 2 lines").click();
  await expect(page.getByText("4 dialogue lines")).toBeVisible();
  await expect(button(page, "Saved")).toBeVisible();
  const { project } = await app.project(page);
  const added = project.game!.lines.slice(2);
  expect(added.map((l) => [l.entry, l.speaker, l.text])).toEqual([
    ["harbour", "Mira", "Hello"],
    [undefined, "Ivo", "Bye"],
  ]);
  expect(added[0].choices[0].target).toBe(added[1].id);
  await button(page, "Undo").first().click();
  await expect(page.getByText("2 dialogue lines")).toBeVisible();
});
