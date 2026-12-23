import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { freePort } from "./ports";
import { button, gameApp, tab } from "./gameApp";
import { choice, line } from "../shared/game.ts";
import type { Game } from "../shared/model.ts";

const app = gameApp(await freePort());

/** Quests, a schedule, events, cutscenes, translations and approvals. */
function everything(g: Game, scene: string) {
  g.variables = [
    {
      id: "coins",
      key: "coins",
      title: "Coins",
      kind: "Item",
      initial: 0.1,
      character: "",
    },
  ];
  g.quests = [
    {
      id: "lamp",
      key: "find_lamp",
      title: "Find the lamp",
      objectives: "Ask",
      requirements: "",
      rewards: "Coins",
      dependencies: [],
      steps: [{ id: "step", title: "Ask", optional: true, conditions: [] }],
      conditions: [
        { any: [{ variable: "coins", op: ">=", value: 1 }] },
        { variable: "coins", op: "<", value: 9 },
      ],
      failure: [{ variable: "coins", op: "<", value: 0 }],
      effects: [{ variable: "coins", op: "add", value: 10 }],
    },
  ];
  g.schedule = [
    {
      id: "shift",
      npc: "Mira",
      place: "Harbour",
      from: 8,
      until: 18,
      line: "a",
    },
  ];
  g.scenarios = [
    { id: "t", title: "Test", start: "a", path: ["yes"], expected: "Coins" },
  ];
  g.speakers = [
    { id: "speaker:Mira", text: "Mira", translations: { el: "Μίρα" } },
  ];
  g.lines = [
    {
      ...line(scene),
      id: "a",
      speaker: "Mira",
      entry: "harbour",
      trigger: "enter_harbour",
      text: "Hello\n“you” 🎉",
      sequence: [{ id: "cut", at: 0.5, kind: "Camera", value: "close_up" }],
      translations: { fr: "Salut", el: "Γεια" },
      translatedFrom: { fr: "Hello", el: "Hi" },
      approvals: { fr: { text: "Salut", source: "Hello" } },
      choices: [
        { ...choice(), id: "yes", text: "Yes", target: "b", quest: "lamp" },
      ],
    },
    { ...line(scene), id: "b", speaker: "Ivo", text: "Goodbye" },
  ];
}
function sound(value: number) {
  const bytes = Buffer.alloc(144);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(136, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(100, 40);
  bytes.fill(value, 44);
  return bytes;
}
async function openWithRecordings(page: Page) {
  const store = async (value: number) => {
    const made = await page.request.post(app.url + "api/media?title=x", {
      headers: { "X-Writer": "1", "Content-Type": "application/octet-stream" },
      data: sound(value),
    });
    return "media:" + (await made.json()).id;
  };
  const [first, second] = [await store(1), await store(2)];
  await app.open(page, (g, scene) => {
    everything(g, scene);
    g.lines[0].audio = first;
    g.lines[0].takes = {
      fr: { audio: second, script: "Salut", speaker: "Mira", seconds: 0.5 },
      "": { audio: first, script: "Hello", speaker: "Mira" },
    };
  });
}
async function saveGame(page: Page) {
  await tab(page, "Deliver", "Export");
  const download = page.waitForEvent("download");
  await button(page, "Game JSON").click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    mimeType: "application/octet-stream",
    buffer: readFileSync(await file.path()),
  };
}

test("A game comes back whole, here after a snapshot or as a new project", async ({
  page,
}) => {
  await openWithRecordings(page);
  const file = await saveGame(page);
  expect(file.name).toBe("game-export.zip");
  const files = unzipSync(new Uint8Array(file.buffer));
  expect(Object.keys(files).sort()).toEqual([
    "game.json",
    "vo/a.default.wav",
    "vo/a.fr.wav",
  ]);
  const { project } = await app.project(page);
  const restore = page.getByRole("region", { name: "Restore a game" });
  const pick = page.getByLabel("Choose game file");

  // Something else is in the project now.
  await app.open(page, (g, scene) => {
    g.lines = [
      { ...line(scene), id: "a", speaker: "Mira", text: "Go away" },
      { ...line(scene), id: "z", speaker: "Zoe", text: "Hm" },
    ];
  });
  await tab(page, "Deliver", "Export");
  await pick.setInputFiles(file);
  await expect(restore).toContainText(
    "Lines · 1 added · 1 changed · 1 removed",
  );
  await expect(restore).toContainText(
    "Recordings: 0 here now, 2 from the file",
  );
  await restore.getByText(/^Lines · /).click();
  await expect(restore).toContainText("Zoe · Hm");
  await button(page, "Replace the game in this project").click();
  await expect(page.getByText("2 dialogue lines · 1 variable")).toBeVisible();
  await expect(button(page, "Saved")).toBeVisible();
  const again = await saveGame(page);
  expect(again.buffer.equals(file.buffer)).toBe(true);
  // The game before it is one Undo and one kept version away.
  const kept = await page.request.get(app.url + "api/history");
  expect(JSON.stringify(await kept.json())).toContain("Snapshot");
  await button(page, "Undo").first().click();
  await expect(page.getByText("2 dialogue lines · 0 variables")).toBeVisible();

  await pick.setInputFiles(file);
  await button(page, "Open as a new project").click();
  await expect(page).toHaveURL(/book=(?!main)/);
  await expect(button(page, "Saved")).toBeVisible();
  const other = await saveGame(page);
  expect(other.buffer.equals(file.buffer)).toBe(true);
  const text = JSON.parse(strFromU8(files["game.json"]));
  expect(text.project).toBe(project.title);
});

test("A file from a newer version says what it would lose, a damaged one why", async ({
  page,
}) => {
  await app.open(page, everything);
  const file = await saveGame(page);
  expect(file.name).toBe("game.json");
  const restore = page.getByRole("region", { name: "Restore a game" });
  const pick = page.getByLabel("Choose game file");
  await pick.setInputFiles(file);
  await expect(restore).toContainText("This project already has the same game");
  await expect(button(page, "Replace the game in this project")).toBeDisabled();
  await restore.getByRole("button", { name: "Cancel" }).click();

  const raw = JSON.parse(file.buffer.toString());
  raw.version = 2;
  raw.weather = "rain";
  raw.lines[0].scene = "gone";
  await pick.setInputFiles({
    ...file,
    buffer: Buffer.from(JSON.stringify(raw)),
  });
  await expect(restore).toContainText("This would be lost: weather");
  await expect(restore).toContainText(
    "Lines from scenes that this project doesn’t have (1)",
  );
  await restore.getByRole("button", { name: "Cancel" }).click();
  await pick.setInputFiles({ ...file, buffer: Buffer.from("PK\x03\x04") });
  await expect(restore.getByRole("alert")).toContainText("damaged");
});
