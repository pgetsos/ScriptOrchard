import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { newAct, newChapter, newScene, type Project } from "../shared/model.ts";
import { stored, test, type Stub } from "./ai-stub";

// The assistant, Workshop, export and import in Greek: what they save, send to
// a model and write to a file is the same as in English.

const greek: Record<string, string> = JSON.parse(
  readFileSync(new URL("../src/locales/el.json", import.meta.url), "utf8"),
);
const headers = { "X-Writer": "1" };
/** Finds a name in both languages, so the same steps work in each. */
function either(text: string, values: Record<string, string | number> = {}) {
  const fill = (x: string) =>
    x
      .replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]))
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(${fill(text)}|${fill(greek[text] ?? text)})$`);
}
type Studio = { page: Page; url: string };
const button = (page: Page, name: string, values?: Record<string, string>) =>
  page.getByRole("button", { name: either(name, values) });
const text = (page: Page, name: string, values?: Record<string, string>) =>
  page.getByText(either(name, values));

/** The same project each time, with the interface in this language. */
async function start({ page, url }: Studio, project: Project, lang: string) {
  const { rev } = await (await page.request.get(url + "api/project")).json();
  const saved = await page.request.put(url + "api/project", {
    headers,
    data: { rev, project },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const chosen = await page.request.put(url + "api/language", {
    headers,
    data: { language: lang },
  });
  expect(chosen.ok()).toBe(true);
  // Nothing that this browser remembers of the first time may help the second.
  await page.goto("about:blank");
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto("about:blank");
  await page.goto(url + "#/main/manuscript");
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  await expect(page.locator(".ProseMirror").first()).toContainText("The tide");
}
const saved = (page: Page) => expect(button(page, "Saved")).toBeVisible();
async function download(page: Page, name: string, format: string) {
  const file = page.waitForEvent("download");
  await button(page, name, { name: format }).click();
  const got = await file;
  return [
    got.suggestedFilename(),
    readFileSync(await got.path(), "utf8"),
  ] as const;
}

async function work({ page, url }: Studio, stub: Stub) {
  const files: (readonly [string, string])[] = [];
  const dialog = page.getByRole("dialog");
  // A chat, with two answers and a snippet.
  await button(page, "Assistant").click();
  const panel = page.locator(".assistant");
  const box = panel.getByPlaceholder(either("Ask about your writing…"));
  await expect(panel.getByLabel(either("Assistant model"))).toHaveValue(
    "API · one",
  );
  stub.say("The Heron.");
  await box.fill("Name the ship.");
  await box.press("Enter");
  stub.say("The Tern.");
  await button(page, "Regenerate").click();
  await expect(panel).toContainText("The Tern.");
  await button(page, "Save as snippet").click();
  await button(page, "New chat").click();
  stub.say("A lamp.");
  await box.fill("What burns?");
  await box.press("Enter");
  await expect(panel).toContainText("A lamp.");
  await expect(button(page, "Regenerate")).toBeVisible();
  await box.press("Escape");
  await expect(panel).toHaveCount(0);

  // A suggestion for the scene, from a prompt that is saved.
  await page.locator(".ProseMirror").first().click();
  await page.keyboard.press("Control+a");
  await button(page, "Writing assistant").click();
  const composer = page.locator("dialog.compose");
  await composer.getByLabel(either("Instruction")).fill("Rewrite it");
  stub.say("The water rose.");
  await button(page, "Generate").click();
  await expect(composer.locator("textarea").last()).toHaveValue(
    "The water rose.",
  );
  await composer.locator("section button.primary").click();
  await expect(composer).toHaveCount(0);
  await expect(page.locator(".ProseMirror").first()).toHaveText(
    "The water rose.",
  );
  await saved(page);

  // A profile and three jobs in Workshop.
  await page.goto(url + "#/main/workshop");
  await button(page, "New assistant").click();
  await page
    .getByRole("textbox", { name: either("Role and instructions") })
    .fill("Be brief");
  await page
    .getByRole("combobox", { name: either("Specialist") })
    .selectOption({ index: 2 });
  await saved(page);
  for (const [job, keep, says] of [
    ["Run for current scene", "Save to snippets", "Shorter is better."],
    ["Summarize chapter", "Use chapter recap", "It rains."],
  ]) {
    stub.say(says);
    await button(page, job).click();
    await dialog.locator("button.primary").click();
    await button(page, keep).click();
    await expect(button(page, keep)).toHaveCount(0);
    await saved(page);
  }
  stub.say(
    '[{"title":"Heron","category":"Locations","body":"A ship of two masts."}]',
  );
  await button(page, "Extract Codex").click();
  await dialog.locator("button.primary").click();
  await button(page, "Add facts · {title}", { title: "Heron" }).click();
  await button(page, "Discard").click();
  await expect(button(page, "Discard")).toHaveCount(0);
  await saved(page);

  // A part of the book with a page before it, saved as a preset.
  await page.goto(url + "#/main/manuscript");
  await button(page, "Export").click();
  await button(page, "More options and preview").click();
  await dialog
    .locator("select:has(option[value=markdown])")
    .selectOption("markdown");
  await button(page, "Choose chapters").click();
  await button(page, "Choose none").click();
  await page.getByRole("treeitem").last().click();
  files.push(await download(page, "Download {name}", "Markdown"));
  await button(page, "Choose all").click();
  await dialog
    .locator("select:has(option[value=markdown])")
    .selectOption("epub");
  await page.getByRole("button", { name: /: (Dedication|Αφιέρωση)$/ }).click();
  await page
    .getByRole("textbox", { name: either("Dedication") })
    .fill("For Ben");
  await button(page, "Save as preset").click();
  await page.getByLabel(either("Name of the preset")).fill("Friends");
  await button(page, "Save preset").click();
  await expect(button(page, "Delete preset")).toBeVisible();
  await button(page, "Back").click();
  files.push(await download(page, "Manuscript (.md)", ""));
  files.push(await download(page, "Without formatting (.txt)", ""));
  files.push(await download(page, "Screenplay (.fountain)", ""));

  // A file of somebody else goes to the end of the project.
  await dialog.locator("input[type=file]").setInputFiles({
    name: "The mill.fountain",
    mimeType: "text/plain",
    buffer: Buffer.from(
      "Title: The Mill\n\n## Dawn\n\nINT. MILL - DAY\n\nRain. [[Louder]]\n",
    ),
  });
  await expect(text(page, "Show the chapters")).toBeVisible();
  await dialog.getByRole("radio").nth(1).check();
  await button(page, "Import project").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".ProseMirror").first()).toContainText("Rain.");
  await saved(page);
  return files;
}
/** Without what differs each time: ids and moments. */
function plain(value: unknown) {
  const ids = new Map<string, number>();
  return JSON.parse(
    JSON.stringify(value)
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
        if (!ids.has(id)) ids.set(id, ids.size);
        return "id " + ids.get(id);
      })
      .replace(/\b1\d{12}\b/g, "0")
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "then"),
  );
}

test("the same work in Greek saves, sends and exports the same", async ({
  studio,
  stub,
}) => {
  test.slow();
  const { page, url } = studio;
  await page.setViewportSize({ width: 1536, height: 1024 });
  const given: Project = await stored(page, url);
  given.title = "The Lamp";
  given.acts = [
    {
      ...newAct(),
      chapters: ["The tide went out.", "Nobody came."].map((body, i) => ({
        ...newChapter(),
        title: i ? "Later" : "",
        scenes: [{ ...newScene(), body: `<p>${body}</p>`, html: true }],
      })),
    },
  ];
  const results = [];
  for (const language of ["en", "el"]) {
    await start(studio, structuredClone(given), language);
    const from = stub.seen.length;
    const files = await work(studio, stub);
    const asked = stub.seen
      .slice(from)
      .map(({ model, messages }) => ({ model, messages }));
    results.push(plain({ files, asked, project: await stored(page, url) }));
  }
  const [english, other] = results;
  expect(english.asked).toHaveLength(7);
  expect(english.project.publishing.presets[0].name).toBe("Friends");
  expect(other).toEqual(english);
  expect(JSON.stringify(other)).not.toMatch(/\p{Script=Greek}/u);
});
