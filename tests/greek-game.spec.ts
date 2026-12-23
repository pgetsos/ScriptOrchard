import { readFileSync } from "node:fs";
import type { Download, Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import type { Project } from "../shared/model.ts";
import { expect, test, type Desk } from "./desk";

// The pages of a game in Greek: the project and every file for an engine, a
// translator or a storyboard are the same as in English.

const greek: Record<string, string> = JSON.parse(
  readFileSync(new URL("../src/locales/el.json", import.meta.url), "utf8"),
);
type Values = Record<string, string | number>;
/** Finds a name in both languages, so the same steps work in each. */
function either(key: string, values: Values = {}) {
  const fill = (x: string) =>
    x
      .replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]))
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const texts = [key.replace(/##.*$/, ""), greek[key]];
  return new RegExp(`^\\s*(${texts.map(fill).join("|")})$`);
}
const go = async ({ page, url }: Desk, route: string) => {
  await page.goto(`${url}#/main/game/${route}`);
};
const speak = async (desk: Desk, language: string) => {
  const { page, url } = desk;
  const answer = await page.request.put(url + "api/language", {
    headers: { "X-Writer": "1" },
    data: { language },
  });
  expect(answer.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  // After loading: waits until the workspace follows its address.
  await expect(async () => {
    const name = () => page.locator("main").getAttribute("aria-label");
    await page.goto(`${url}#/main/board`);
    const board = await name();
    await page.goto(`${url}#/main/projects`);
    await expect.poll(name, { timeout: 1000 }).not.toBe(board);
  }).toPass({ timeout: 30_000 });
};

/** Some of everything that a game keeps and the interface translates. */
async function work(desk: Desk) {
  const { page } = desk;
  await page.setViewportSize({ width: 1536, height: 1600 });
  const button = (name: string, values?: Values) =>
    page.getByRole("button", { name: either(name, values) });
  const field = (name: string, values?: Values) =>
    page.getByRole("textbox", { name: either(name, values) });

  await go(desk, "state");
  await button("New variable").click();
  await field("Variable name").fill("Trust");
  await page.getByLabel(either("Type")).selectOption("Friendship");

  await go(desk, "quests");
  await button("New quest").click();
  await field("Quest title").fill("Find the key");
  await field("Objectives").first().fill("Ask Mira");

  await go(desk, "dialogue");
  await button("New dialogue").first().click();
  const turn = (n: number) => field("Turn {n}", { n });
  await turn(1).fill("Who is there?");
  // People can type a command in either language. Its kind is saved in English.
  for (const [command, value] of [
    ["camera", "Close"],
    ["wait", "2"],
    ["emotion", "calm"],
  ]) {
    await button("Commands for turn {n}", { n: 1 }).click();
    const menu = page.getByRole("group", { name: either("Turn commands") });
    await menu.getByRole("textbox").fill(command);
    await menu.getByRole("textbox").press("Enter");
    await menu.getByRole("textbox").fill(value);
    await menu.getByRole("textbox").press("Enter");
    await expect(menu).toBeHidden();
  }
  await button("Next turn").click();
  await turn(2).fill("Only the wind.");
  await button("Add answer to turn {n}", { n: 2 }).click();
  const answer = (n: number) =>
    field("Turn {n} answer {answer}", { n: 2, answer: n });
  await answer(1).fill("Go in");
  await button("Add answer to turn {n}", { n: 2 }).click();
  await answer(2).fill("Leave");
  await expect(answer(2)).toHaveValue("Leave");

  await go(desk, "play");
  await button("Developer").click();
  const next = page.locator(".play-replies button");
  await next.first().click();
  await expect(next).toHaveCount(2);
  await next.first().click();
  await page.getByText(either("Save path as test")).click();
  await field("Test name").fill("Goes in");
  await button("Save test").click();

  await go(desk, "localization");
  await page.getByLabel(either("Language code")).fill("fr");
  await page.locator(".translations section textarea").first().fill("Qui ?");
  await button("Approve translation").first().click();

  await go(desk, "production");
  await page
    .getByRole("combobox", { name: either("Take status") })
    .first()
    .selectOption("Retake");
}
const timeless = (text: string) =>
  text
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "then")
    .replace(/\d{4}-\d\d-\d\d \d\d:\d\d\+0000/g, "then");
/** A project without what differs each time: ids and moments. */
function plain(project: Project): Project {
  const ids = new Map<string, number>();
  return JSON.parse(
    timeless(JSON.stringify(project)).replace(
      /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
      (id) => {
        if (!ids.has(id)) ids.set(id, ids.size);
        return "id " + ids.get(id);
      },
    ),
  );
}
/** The words in a file, also in a ZIP archive or a spreadsheet. */
async function contents(download: Download) {
  const bytes = new Uint8Array(readFileSync(await download.path()));
  if (strFromU8(bytes.subarray(0, 2)) !== "PK")
    return { [download.suggestedFilename()]: timeless(strFromU8(bytes)) };
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, part]) => [
      download.suggestedFilename() + "/" + name,
      timeless(strFromU8(part)),
    ]),
  );
}
/** Every file that the export page and the storyboard page can write. */
async function files(desk: Desk) {
  const { page } = desk;
  const found: Record<string, string> = {};
  const button = (name: string, values?: Values) =>
    page.getByRole("button", { name: either(name, values) });
  const get = async (press: () => Promise<void>, which = "") => {
    const file = page.waitForEvent("download");
    await press();
    // What a file can't hold is said first.
    const anyway = button("Download anyway");
    await Promise.race([file, anyway.waitFor().catch(() => {})]);
    if (await anyway.isVisible()) await anyway.click();
    for (const [name, text] of Object.entries(await contents(await file)))
      found[which + name] = text;
  };
  await go(desk, "export");
  await get(() => button("Game JSON").click());
  await get(() => button("Dialogue CSV").click());
  for (const [name, press] of [
    ["Story file", "Download story file"],
    ["File for translators", "Download for translators"],
    ["Game engine", ""],
  ]) {
    // Chromium holds a page back that has written many files in a row.
    await page.reload();
    const list = page.getByRole("combobox", { name: either(name) });
    await expect(list).toBeEnabled();
    const formats = await list
      .locator("option")
      .evaluateAll((all) => all.map((x) => (x as HTMLOptionElement).value));
    expect(formats.length).toBeGreaterThan(1);
    for (const format of formats) {
      await list.selectOption(format);
      await get(
        () =>
          press
            ? button(press).click()
            : button("Download {name} files", {
                name: format === "unity" ? "Unity" : "Unreal",
              }).click(),
        format + " ",
      );
    }
  }
  await go(desk, "cutscenes");
  await page.reload();
  await get(() => button("Download storyboard").click());
  return found;
}

test("a game made in Greek and its files are the same as in English", async ({
  desk,
}) => {
  test.slow();
  const before = await desk.project();
  const projects: Project[] = [];
  for (const language of ["en", "el"]) {
    await desk.page.goto(desk.url + "#/main/manuscript");
    await desk.edit((p) => {
      for (const key of Object.keys(p)) delete (p as any)[key];
      Object.assign(p, structuredClone(before));
    });
    // A scene without a title, which the interface gives a name.
    await desk.scenes({ title: "", body: "<p>Rain.</p>" });
    await speak(desk, language);
    await work(desk);
    await expect(
      desk.page.getByRole("button", { name: either("Saved") }),
    ).toBeVisible();
    projects.push(plain(await desk.project()));
  }
  const game = projects[0].game!;
  expect(game.variables[0].kind).toBe("Friendship");
  expect(game.lines[0].sequence!.map((x) => x.kind)).toEqual([
    "Camera",
    "Pause",
  ]);
  expect(game.scenarios).toHaveLength(1);
  expect(projects[1]).toEqual(projects[0]);
  const inGreek = await files(desk);
  expect(JSON.stringify([projects[1], inGreek])).not.toMatch(
    /\p{Script=Greek}/u,
  );
  await speak(desk, "en");
  const inEnglish = await files(desk);
  expect(Object.keys(inEnglish).length).toBeGreaterThan(12);
  expect(inGreek).toEqual(inEnglish);
});

/** What doesn't fit where it stands. */
const cut = (page: Page, where: string) =>
  page
    .locator(where)
    .evaluateAll((all) =>
      all
        .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1)
        .map((x) => x.textContent),
    );
test("Greek words of the game pages fit on every screen", async ({ desk }) => {
  const { page } = desk;
  test.slow();
  await desk.edit((p) => {
    const scene = p.acts[0].chapters[0].scenes[0].id;
    const line = (id: string, target: string) => ({
      id,
      speaker: "Mira",
      scene,
      kind: "Dialogue",
      text: "Who is there?",
      translations: {},
      choices: [
        {
          id: id + "-c",
          text: "Me",
          target,
          conditions: [{ variable: "v", op: ">=" as const, value: 1 }],
          effects: [],
          quest: "",
          consequence: "",
          translations: {},
        },
      ],
    });
    p.game = {
      variables: [
        { id: "v", title: "Trust", kind: "Number", initial: 0, character: "" },
      ],
      quests: [],
      lines: [line("a", "b"), line("b", "gone")],
    };
  });
  await speak(desk, "el");
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of [
      "dialogue",
      "cutscenes",
      "flowchart",
      "state",
      "quests",
      "routes",
      "play",
      "readiness",
      "localization",
      "production",
      "export",
    ]) {
      await go(desk, route);
      await page.locator("main button").first().waitFor();
      const where = `${route} at ${width}`;
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      expect(wide, where).toBeLessThanOrEqual(0);
      expect(await cut(page, "main button"), where).toEqual([]);
    }
  }
});
