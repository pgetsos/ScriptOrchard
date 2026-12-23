import { readFileSync } from "node:fs";
import type { Project } from "../shared/model.ts";
import { expect, test, type Desk } from "./desk";

// The Codex, the world, snippets, schedules and the team in Greek. Names of
// categories and relationships are shown in Greek and saved in English.

const greek: Record<string, string> = JSON.parse(
  readFileSync(new URL("../src/locales/el.json", import.meta.url), "utf8"),
);
const headers = { "X-Writer": "1" };
/** Finds a name in both languages, so the same steps work in each. */
function either(text: string, values: Record<string, string> = {}) {
  const [english] = text.split(/##|\|/);
  const fill = (x: string) =>
    x
      .replace(/\{(\w+)\}/g, (_, key: string) => values[key])
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  expect(greek, text).toHaveProperty([text]);
  return new RegExp(`^(${fill(english)}|${fill(greek[text])})$`);
}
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

async function work(desk: Desk) {
  const { page } = desk;
  await page.setViewportSize({ width: 1536, height: 1600 });
  const button = (name: string, values?: Record<string, string>) =>
    page.getByRole("button", { name: either(name, values) });
  const box = (name: string, values?: Record<string, string>) =>
    page.getByRole("textbox", { name: either(name, values) });
  const choice = (name: string, values?: Record<string, string>) =>
    page.getByRole("combobox", { name: either(name, values) });

  // Categories: looking at a name changes nothing, and a typed one is found.
  await go(desk, "codex/categories");
  const names = page.locator(".arrange-row input");
  await expect(names.first()).toBeVisible();
  const known = await names.count();
  for (let i = 0; i < known; i++) await names.nth(i).focus();
  await names.nth(0).press("Enter");
  await names.nth(1).fill("x");
  await names.nth(1).press("Escape");
  const added = box("New category");
  await added.fill(await names.nth(1).inputValue());
  await expect(button("Add category")).toBeDisabled();
  await added.fill("Magic");
  await button("Add category").click();
  await expect(names).toHaveCount(known + 1);
  await names.nth(known).fill("Spells");
  await names.nth(known).press("Enter");

  const form = page.locator("form", { has: button("Create entry") });
  for (const [name, category] of [
    ["Old pier", "Locations"],
    ["Harbour", "Locations"],
    ["Maria", "Characters"],
    ["Ivo", "Characters"],
    ["Fog", "Spells"],
  ]) {
    await go(desk, "codex");
    await button("New entry").click();
    await form.getByRole("textbox", { name: either("Name") }).fill(name);
    await form
      .getByRole("combobox", { name: either("Category") })
      .selectOption(category);
    await button("Create entry").click();
    await expect(form).toBeHidden();
  }
  const open = (name: string) =>
    page
      .locator(".codex-list")
      .getByRole("button", { name: new RegExp("^" + name) })
      .click();
  await open("Maria");
  const tab = (name: string) =>
    page.getByRole("tab", { name: either(name) }).click();
  await tab("Overview");
  await button("Add field").click();
  await box("Field name").fill("Age");
  await tab("Arc");
  await button("Add turning point").click();
  await button("Add learned fact").click();
  await tab("AI & sharing");
  await page
    .getByRole("checkbox", { name: either("Always include in AI context") })
    .check();
  await tab("Relationships");
  await choice("Relationship kind").selectOption("Parent");
  await choice("Second entry").selectOption({ label: "Ivo" });
  await button("Add relationship").click();
  await expect(page.locator(".link-list li")).toHaveCount(1);

  await go(desk, "world/relationships");
  await button("Hierarchy").click();
  const place = choice("Place {name} inside", { name: "Old pier" });
  const harbour = place.getByRole("option", {
    name: either("Inside {name}", { name: "Harbour" }),
  });
  await place.selectOption((await harbour.getAttribute("value"))!);
  await expect(button("Undo").first()).toBeVisible();
  await page
    .getByText(either("Relationship history · {n} scenes|other", { n: "0" }))
    .click();
  await button("Save snapshot").click();
  await expect(button("Replace snapshot")).toBeVisible();

  await go(desk, "world/timeline");
  const events = ["Storm", "Calm"];
  for (const name of events) {
    await button("Add event").first().click();
    await box("Event title").fill(name);
    await choice("Story date or day").fill("Day " + name.length);
    await button("Close event details").click();
  }

  await go(desk, "world/maps");
  await button("Blank map").first().click();
  await choice("Add a pin").selectOption({ label: "Harbour" });
  await button("Place in the middle").click();
  await expect(page.locator("button.pin")).toHaveCount(1);

  await go(desk, "game/schedules");
  await button("Add shift").click();
  await expect(button("Delete shift")).toBeVisible();

  await go(desk, "manuscript");
  await expect(button("Saved")).toBeVisible();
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
      .replace(/\b1\d{12}\b/g, "0")
      .replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, '"then"'),
  );
}
test("a world made in Greek is the same as one made in English", async ({
  desk,
}) => {
  const before = await desk.project();
  const results: Project[] = [];
  for (const language of ["en", "el"]) {
    await desk.edit((p) => {
      for (const key of Object.keys(p)) delete (p as any)[key];
      Object.assign(p, structuredClone(before));
    });
    await speak(desk, language);
    await work(desk);
    results.push(plain(await desk.project()));
  }
  const [english, other] = results;
  expect(english.entries.map((e) => e.category)).toEqual([
    "Locations",
    "Locations",
    "Characters",
    "Characters",
    "Spells",
  ]);
  expect(english.connections![0].kind).toBe("Parent");
  expect(english.events).toHaveLength(2);
  expect(other).toEqual(english);
  expect(JSON.stringify(other)).not.toMatch(/\p{Script=Greek}/u);
});

test.describe("in Britain", () => {
  test.use({ locale: "en-GB" });
  test("English dates have the order of the browser", async ({ desk }) => {
    const { page, url } = desk;
    const made = await page.request.post(url + "api/links", {
      headers,
      data: { name: "Ann", role: "viewer", days: 7 },
    });
    expect(made.ok(), await made.text()).toBe(true);
    await page.goto(url + "#/settings/team");
    const until = new Date(Date.now() + 7 * 86400000);
    const month = until.toLocaleDateString("en-GB", { month: "long" });
    await expect(
      page.getByText(RegExp(`Works until \\d+ ${month}`)),
    ).toBeVisible();
  });
});
