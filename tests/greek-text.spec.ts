import { readFileSync } from "node:fs";
import { merge3 } from "../shared/merge.ts";
import { newScene, type Project } from "../shared/model.ts";
import { expect, test, type Desk } from "./desk";
import { png } from "./figures-and-notes";

// Writing, correcting and revising in Greek: the text, its formats, drafts,
// decisions and history are saved as they are in English.

const greek: Record<string, string> = JSON.parse(
  readFileSync(new URL("../src/locales/el.json", import.meta.url), "utf8"),
);
const headers = { "X-Writer": "1" };
type Values = Record<string, string | number>;
const pattern = (key: string, values: Values) => {
  const fill = (x: string) =>
    x
      .replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]))
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const [english] = key.split(/##|\|/);
  return `(${fill(english)}|${fill(greek[key] ?? english)})`;
};
/** Finds a name in both languages, so the same steps work in each. */
const either = (key: string, values: Values = {}) =>
  new RegExp(`^\\s*${pattern(key, values)}$`);
/** The same, when keys to press or a number follow the name. */
const begins = (key: string) => new RegExp(`^${pattern(key, {})}`);

const go = ({ page, url }: Desk, route: string) =>
  page.goto(`${url}#/main/${route}`);
const speak = async (desk: Desk, language: string) => {
  const { page, url } = desk;
  const answer = await page.request.put(url + "api/language", {
    headers,
    data: { language },
  });
  expect(answer.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  // The workspace follows its address once it has loaded.
  await expect(async () => {
    const name = () => page.locator("main").getAttribute("aria-label");
    await go(desk, "board");
    const board = await name();
    await go(desk, "projects");
    await expect.poll(name, { timeout: 1000 }).not.toBe(board);
  }).toPass({ timeout: 30_000 });
};

/** Two scenes, an entry they mention, and three open decisions. */
function start(p: Project) {
  p.acts[0].chapters[0].scenes = [
    {
      ...newScene(),
      id: "lamp-scene",
      title: "The lamp",
      html: true,
      body: "<p>Anna lit teh lantern.</p><p>The Kvaleholm ferry was late.</p>",
    },
    {
      ...newScene(),
      id: "pier-scene",
      title: "The pier",
      summary: "Old.",
      status: "Draft",
      html: true,
    },
  ];
  p.entries = [
    {
      id: "anna",
      title: "Anna",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "Anna keeps it.",
      always: false,
      manual: false,
    },
  ];
  const version = (title: string, summary: string, status: string) => {
    const copy = structuredClone(p);
    Object.assign(copy.acts[0].chapters[0].scenes[1], {
      title,
      summary,
      status,
    });
    return copy;
  };
  const { project } = merge3(
    p,
    version("My pier", "Mine.", "Outline"),
    version("Their pier", "Theirs.", "Edited"),
    { author: "editor", date: "2026-05-04T10:00:00.000Z" },
  );
  expect(project.conflicts).toHaveLength(3);
  Object.assign(p, project);
}

async function work(desk: Desk) {
  const { page } = desk;
  await page.setViewportSize({ width: 1536, height: 1600 });
  const button = (name: string, values?: Values) =>
    page.getByRole("button", { name: either(name, values) });
  const box = (name: string, values?: Values) =>
    page.getByRole("textbox", { name: either(name, values) });
  const dialog = (name: string, values?: Values) =>
    page.getByRole("dialog", { name: either(name, values) });
  const tool = async (name: string) => {
    await button("More writing tools").click();
    await page.getByRole("menuitem", { name: begins(name) }).click();
  };
  const saved = () => expect(button("Saved")).toBeVisible();
  const text = box("Scene text");
  const paragraph = (n: number) => text.locator("> p").nth(n);
  const end = async (n: number) => {
    await paragraph(n).click({ position: { x: 3, y: 8 } });
    await page.keyboard.press("End");
  };

  // What was changed twice.
  await go(desk, "manuscript/lamp-scene");
  await button("Compare versions").click();
  const choose = dialog("Choose a version");
  const questions = choose.getByRole("heading", { level: 3 });
  for (const [left, answer] of [
    [3, "Keep this"],
    [2, "Use this instead"],
    [1, "Use this instead"],
  ] as const) {
    await expect(questions).toHaveCount(left);
    await choose
      .getByRole("button", { name: either(answer) })
      .first()
      .click();
  }
  await expect(
    choose.getByText(either("Everything is decided.")),
  ).toBeVisible();
  await choose.locator("button.primary").click();

  // Formats, a footnote and a picture.
  await end(1);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Fog. ");
  await button("Bold").click();
  await page.keyboard.type("Then a horn.");
  await tool("Center");
  await end(0);
  await tool("Footnote");
  await page.keyboard.type("A brass one.");
  await button("Done").click();
  await end(1);
  const chooser = page.waitForEvent("filechooser");
  await tool("Insert picture…");
  await (
    await chooser
  ).setFiles({
    name: "ferry.png",
    mimeType: "image/png",
    buffer: png(60, 30),
  });
  const picture = dialog("Picture");
  await picture
    .getByRole("textbox", { name: either("Description") })
    .fill("The ferry");
  await picture.getByRole("radio", { name: either("Right") }).check();
  await picture.getByRole("button", { name: either("Save") }).click();
  await page.keyboard.type("Late again");
  await saved();

  // Spelling: a correction, and a word for the dictionary of the project.
  await page.keyboard.press("F7");
  const card = page.getByRole("region", { name: either("Proofreading") });
  await expect(card).toContainText("teh");
  // Notices may lie over the card, so its buttons are pressed.
  await card.getByRole("button", { name: "the", exact: true }).press("Enter");
  await expect(card).toContainText("Kvaleholm");
  await card
    .getByRole("button", { name: either("Add to project dictionary") })
    .press("Enter");
  await expect(card).not.toContainText("Kvaleholm");
  await button("Close proofreading").press("Enter");

  // Find and replace in this scene.
  await end(0);
  await page.keyboard.press("ControlOrMeta+h");
  const bar = page.getByRole("search", { name: either("Find in scene") });
  await bar.getByRole("searchbox").fill("ferry");
  await bar
    .getByRole("textbox", { name: either("Replace in scene") })
    .fill("boat");
  await bar.getByRole("button", { name: either("Replace all") }).click();
  await button("Close find").click();
  await expect(text).toContainText("Kvaleholm boat");
  await saved();

  // Drafts, and changes that somebody reviews.
  await button("Drafts").click();
  const drafts = dialog("Drafts");
  const draft = (name: string, values?: Values) =>
    drafts.getByRole("button", { name: either(name, values) });
  await drafts
    .getByRole("textbox", { name: either("Draft name") })
    .fill("Quiet");
  await draft("Save alternative draft").click();
  await drafts.getByText("Quiet", { exact: true }).click();
  await draft("Use draft").click();
  await draft("Track changes").click();
  await expect(drafts).toBeHidden();
  await end(0);
  await page.keyboard.type(" Slowly.");
  await saved();
  await button("Review edits").click();
  await draft("Accept edit").first().click();
  await drafts
    .getByRole("button", { name: either("Close") })
    .first()
    .click();
  await saved();

  // Everywhere: words, and the name of an entry.
  await go(desk, "review");
  await page
    .getByRole("searchbox", { name: either("Find text") })
    .fill("lantern");
  await box("Replace with").fill("lamp");
  const all = page.getByRole("button", { name: begins("Replace all") });
  await expect(all).toBeEnabled();
  await all.click();
  const body = async () =>
    (await desk.project()).acts[0].chapters[0].scenes[0].body;
  await expect.poll(body).toContain("lit the lamp.");
  await go(desk, "codex/anna");
  await button("More entry actions").click();
  await page
    .getByRole("menuitem", { name: either("Rename everywhere…") })
    .click();
  const rename = dialog("Rename {name} everywhere", { name: "Anna" });
  await rename.getByRole("textbox", { name: either("New name") }).fill("Signe");
  await rename.locator("button.primary").click();
  await expect(rename).toBeHidden();
  await expect.poll(body).toContain("Signe lit");

  // A scene becomes a conversation, with directions of the desk.
  await go(desk, "game/cutscenes");
  await page
    .getByRole("main")
    .getByRole("button", { name: either("Manuscript") })
    .click();
  await page
    .getByRole("combobox", { name: either("Manuscript scene") })
    .selectOption({ index: 0 });
  await button("Draft screenplay").click();
  const script = box("Screenplay draft");
  await script.fill("");
  await page
    .getByRole("combobox", { name: either("Cue type") })
    .selectOption("CAMERA");
  await box("Cue value").fill("Wide");
  await button("Insert cue").click();
  await page.getByLabel(either("Screenplay speaker")).fill("Signe");
  await page.getByLabel(either("Screenplay emotion")).fill("calm");
  await button("Insert speaker").click();
  await script.press("ControlOrMeta+End");
  await page.keyboard.type("Hold the light.");
  await button("Create conversation").click();
  await saved();

  await go(desk, "manuscript/lamp-scene");
  await button("Revision history").click();
  await button("Keep a snapshot").click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(RegExp("· " + pattern("Snapshot", {})))
      .first(),
  ).toBeVisible();
}
/** A project without what differs each time: ids and moments. */
function plain(project: Project) {
  const ids = new Map<string, number>();
  return JSON.parse(
    JSON.stringify(project)
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
        if (!ids.has(id)) ids.set(id, ids.size);
        return "id " + ids.get(id);
      })
      .replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, '"then"'),
  );
}

test("a text written and revised in Greek is saved as in English", async ({
  desk,
}) => {
  test.slow();
  const before = await desk.project();
  const results: Project[] = [];
  for (const language of ["en", "el"]) {
    await speak(desk, "en");
    await go(desk, "manuscript");
    await desk.edit((p) => {
      for (const key of Object.keys(p)) delete (p as any)[key];
      Object.assign(p, structuredClone(before));
      start(p);
    });
    await speak(desk, language);
    await work(desk);
    results.push(plain(await desk.project()));
  }
  const [english, other] = results;
  const [scene, pier] = english.acts[0].chapters[0].scenes;
  expect(scene.body).toMatch(/^<p>Signe lit the lamp\.<span data-footnote/);
  expect(scene.body).toContain(" Slowly.</p>");
  expect(scene.body).toContain('data-align="right"');
  expect(scene.body).toContain('alt="The boat"');
  expect(scene.body).toContain("text-align: center");
  expect(scene.drafts!.map((d) => d.title)).toEqual([
    "Quiet",
    "Before switching drafts",
  ]);
  expect(pier).toMatchObject({ summary: "Mine." });
  expect(english.conflicts ?? []).toEqual([]);
  expect(english.game!.lines).toHaveLength(1);
  expect(other).toEqual(english);
  expect(JSON.stringify(other)).not.toMatch(/\p{Script=Greek}/u);
  const history = await desk.page.request.get(desk.url + "api/history");
  expect(await history.text()).not.toMatch(/\p{Script=Greek}/u);
});
