import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newAct, newChapter, newScene, type Project } from "../shared/model.ts";
import { figure, pictures } from "./illustrated";
import { chooseWritingAndGames } from "./onboarding";
import { freePorts } from "./ports";
import { savedName } from "./savedName";
import { faded } from "./faded";

const [port] = await freePorts(1);
const url = `http://127.0.0.1:${port}/`;
const headers = { "X-Writer": "1" };
// WebKit can bypass page.route once a service worker takes control of the page.
base.use({ serviceWorkers: "block" });
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-export-"));
    const password = crypto.randomUUID();
    const server = spawn(process.execPath, ["server/main.ts"], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        DATA_DIR: dir,
        WRITER_PASSWORD: password,
        SECURE_COOKIE: "false",
        SEED_PATH: "",
        OLLAMA_URL: "http://127.0.0.1:1",
        BACKUP_SCHEDULE: "off",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await once(server.stdout, "data");
      await page.goto(url);
      await page.getByLabel("Workspace password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await chooseWritingAndGames(page);
      await expect(
        page.getByRole("textbox", { name: "Scene text" }).first(),
      ).toBeVisible();
      await use(page);
      expect(errors).toEqual([]);
    } finally {
      if (server.exitCode === null) {
        const exited = once(server, "exit");
        server.kill();
        await exited;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  },
});
const stored = async (page: Page) =>
  (await (await page.request.get(url + "api/project")).json()) as {
    rev: number;
    project: Project;
  };
async function prepare(page: Page, change: (p: Project) => void) {
  const { rev, project } = await stored(page);
  change(project);
  const saved = await page.request.put(url + "api/project", {
    headers,
    data: { rev, project },
  });
  expect(saved.ok()).toBeTruthy();
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Scene text" }).first(),
  ).toBeVisible();
}
/** Two acts of three chapters with two scenes, each with words of its own. */
function story(p: Project) {
  p.title = "The Mill";
  p.author = "Ann Ash";
  let n = 0;
  p.acts = ["Night", "Day"].map((title) => ({
    ...newAct(),
    title,
    chapters: Array.from({ length: 3 }, () => ({
      ...newChapter(),
      scenes: Array.from({ length: 2 }, () => ({
        ...newScene(),
        title: "Part " + ++n,
        body: `<p>These are the words of scene ${n}.</p>`,
        html: true,
      })),
    })),
  }));
}
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function openBuilder(page: Page) {
  await button(page, "Export").click();
  await button(page, "More options and preview").click();
  await expect(
    page.getByRole("heading", { name: "Options and preview" }),
  ).toBeFocused();
}
/** One of the lists in the dialogue. The editor behind it has some, too. */
const list = (page: Page, name: string) =>
  page.getByRole("dialog").getByRole("combobox", { name, exact: true });
const sheets = (page: Page) =>
  page.getByRole("region", { name: "Pages of the file" });

test("a preset is one choice away from its file", async ({
  workspace: page,
}) => {
  await prepare(page, story);
  await button(page, "Export").click();
  const preset = list(page, "Preset"),
    format = list(page, "Format");
  await expect(preset).toHaveValue("ebook");
  await preset.selectOption({ label: "Paperback" });
  await expect(format).toHaveValue("pdf");
  await expect(page.getByLabel("Page size")).toHaveValue("trade");
  const asked = page.waitForRequest(/\/api\/pdf\?/),
    saved = page.waitForEvent("download");
  await button(page, "Download PDF").click();
  expect(
    Object.fromEntries(new URL((await asked).url()).searchParams),
  ).toMatchObject({ page: "trade", mirror: "1", halfTitle: "1", cover: "0" });
  expect(readFileSync(await (await saved).path()).toString("latin1")).toMatch(
    /^%PDF/,
  );
  await page.getByLabel("Page size").selectOption("a5");
  await expect(preset.locator("option:checked")).toHaveText("Your own choices");
});

test("chapters are chosen with the keyboard and kept for the next time", async ({
  workspace: page,
}) => {
  await prepare(page, story);
  await openBuilder(page);
  await list(page, "Format").selectOption("markdown");
  await expect(page.getByText("This format has no pages")).toBeVisible();
  await button(page, "Choose chapters").click();
  await button(page, "Choose none").click();
  await expect(page.getByText("Nothing is chosen")).toBeVisible();
  await expect(button(page, "Download Markdown")).toBeDisabled();

  // One stop for the Tab key, and arrows inside.
  await page.keyboard.press("Tab");
  const row = (name: string) =>
    page.getByRole("treeitem", { name, exact: false });
  await expect(row("Night")).toBeFocused();
  await page.keyboard.press("End");
  await expect(row("Chapter 6")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(row("Chapter 6")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(row("Part 3")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(row("Chapter 2")).toHaveAttribute("aria-checked", "mixed");
  await expect(row("Night")).toHaveAttribute("aria-checked", "mixed");
  await page.keyboard.press("ArrowLeft");
  await expect(row("Chapter 2")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(row("Part 3")).toHaveCount(0);
  await expect(page.getByText("3 of 12 scenes")).toBeVisible();

  const file = async (name: string) => {
    const saved = page.waitForEvent("download");
    await button(page, name).click();
    return readFileSync(await (await saved).path(), "utf8");
  };
  const text = await file("Download Markdown");
  expect(text.match(/scene \d+/g)).toEqual(["scene 3", "scene 11", "scene 12"]);
  expect(text.match(/Chapter \d/g)).toEqual(["Chapter 2", "Chapter 6"]);
  await expect(page.getByText("Saved The Mill.md")).toBeVisible();

  // The quick export has the whole book, and says so.
  await button(page, "Back").click();
  await expect(button(page, "More options and preview")).toBeFocused();
  await expect(page.getByText("This saves the whole book.")).toBeVisible();
  expect((await file("Manuscript (.md)")).match(/scene \d+/g)).toHaveLength(12);

  await page.reload();
  await openBuilder(page);
  await expect(page.getByText("3 of 12 scenes")).toBeVisible();
  await expect(list(page, "Format")).toHaveValue("markdown");
  await button(page, "Choose chapters").click();
  await page.getByLabel("Find a chapter or scene").fill("part 9");
  await expect(page.getByRole("treeitem")).toHaveCount(3);
  await row("Part 9").click();
  await expect(page.getByText("4 of 12 scenes")).toBeVisible();
  await button(page, "Choose all").click();
  await expect(page.getByText("The whole book")).toBeVisible();
});

test("the pages around the story are written here and shown at once", async ({
  workspace: page,
}) => {
  await prepare(page, story);
  await openBuilder(page);
  await expect(
    sheets(page).getByText("These are the words of scene 1."),
  ).toBeVisible();
  await button(page, "Edit: Dedication").click();
  await page.getByRole("textbox", { name: "Dedication" }).fill("For Ben");
  await expect(sheets(page).getByText("For Ben")).toBeVisible();
  // Only the check box keeps it out of the file.
  await page.getByLabel("Dedication", { exact: true }).first().uncheck();
  await expect(sheets(page).getByText("For Ben")).toHaveCount(0);

  const missing = page.getByText("No picture yet");
  await expect(missing).toBeVisible();
  await expect(page.locator("input[type=file]")).toHaveCount(0);
  await button(page, "Edit: Cover").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "front.jpg",
    mimeType: "image/jpeg",
    buffer: pictures.jpeg,
  });
  await expect(missing).toHaveCount(0);
  await expect(page.getByLabel("Picture")).toHaveValue(/^media:/);
  const drawn = sheets(page).getByRole("img", { name: "The Mill" });
  await expect
    .poll(() => drawn.evaluate((x: HTMLImageElement) => x.naturalWidth))
    .toBe(60);

  // What was typed last is kept when the dialogue closes.
  await button(page, "Edit: About the author").click();
  await page
    .getByRole("textbox", { name: "About the author" })
    .fill("Ann lives by the sea.");
  await button(page, "Close").click();
  await expect
    .poll(async () => (await stored(page)).project.publishing)
    .toMatchObject({
      dedication: "For Ben",
      about: "Ann lives by the sea.",
      cover: expect.stringMatching(/^media:/),
    });
});

test("printed pages show their pictures, and Word has no preview", async ({
  workspace: page,
}) => {
  const added = await page.request.post(url + "api/media?title=House", {
    headers: { ...headers, "Content-Type": "application/octet-stream" },
    data: pictures.jpeg,
  });
  const { id } = await added.json();
  await prepare(page, (p) => {
    story(p);
    p.acts[0].chapters[0].scenes[0].body += figure(id, { alt: "A house" });
  });
  await openBuilder(page);
  await list(page, "Preset").selectOption({ label: "Paperback" });
  const pages = sheets(page).getByRole("img", { name: /^Page \d+ of \d+$/ });
  await expect(pages.first()).toBeVisible();
  expect(await pages.count()).toBeGreaterThan(8);
  const photo = page.locator(".export-photo");
  await photo.scrollIntoViewIfNeeded();
  await expect
    .poll(() => photo.evaluate((x: HTMLImageElement) => x.naturalWidth))
    .toBe(60);
  await expect
    .poll(() =>
      pages.first().evaluate((x: HTMLImageElement) => x.naturalWidth > 0),
    )
    .toBe(true);
  await button(page, "Large pages").click();
  await expect(button(page, "Large pages")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await list(page, "Preset").selectOption({ label: "Manuscript for agents" });
  await expect(page.getByText("so there is no preview")).toBeVisible();
  await expect(page.getByLabel("Name and address")).toBeVisible();

  // A server that is busy says so, and can be asked again.
  await page.route("**/api/export/preview", (route) =>
    route.fulfill({ status: 503, json: { error: "Other files come first." } }),
  );
  await list(page, "Preset").selectOption({ label: "Screenplay" });
  await expect(page.getByRole("alert")).toHaveText("Other files come first.");
  await page.unrouteAll();
  await button(page, "Try again").click();
  await expect(pages.first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("presets are saved for the project, replaced and deleted", async ({
  workspace: page,
}) => {
  await prepare(page, story);
  await openBuilder(page);
  const preset = list(page, "Preset"),
    chosen = preset.locator("option:checked"),
    name = page.getByLabel("Name of the preset");
  await preset.selectOption({ label: "Paperback" });
  await page.getByLabel("Page size").selectOption("a5");
  await button(page, "Save as preset").click();
  await expect(name).toBeFocused();
  await expect(button(page, "Save preset")).toBeDisabled();
  await name.fill("Small print");
  await page.keyboard.press("Enter");
  await expect(chosen).toHaveText("Small print");
  await expect(button(page, "Save as preset")).toBeFocused();

  // The same name replaces it.
  await list(page, "Font").selectOption("sans");
  await expect(chosen).toHaveText("Your own choices");
  await button(page, "Save as preset").click();
  await expect(name).toHaveValue("Small print");
  await button(page, "Replace preset").click();
  await expect(chosen).toHaveText("Small print");
  await expect
    .poll(async () => (await stored(page)).project.publishing?.presets)
    .toMatchObject([
      { name: "Small print", options: { page: "a5", font: "sans" } },
    ]);

  // The quick export knows it too.
  await page.reload();
  await button(page, "Export").click();
  await preset.selectOption({ label: "E-book" });
  await preset.selectOption({ label: "Small print" });
  await expect(page.getByLabel("Page size")).toHaveValue("a5");
  await button(page, "More options and preview").click();
  await button(page, "Delete preset").click();
  await expect(chosen).toHaveText("Your own choices");
  await page.locator(".toast-undo").click();
  await expect(chosen).toHaveText("Small print");
});

test("readers choose and look, but write nothing", async ({
  workspace: owner,
  browser,
}) => {
  await prepare(owner, (p) => {
    story(p);
    p.publishing = { contact: "1 Secret Road", dedication: "For Ben" };
  });
  const data = {
    name: "reader",
    role: "viewer",
    password: crypto.randomUUID(),
  };
  await owner.request.post(url + "api/accounts", { headers, data });
  const context = await browser.newContext();
  try {
    await context.request.post(url + "api/login", { headers, data });
    const page = await context.newPage();
    await page.goto(url);
    await chooseWritingAndGames(page);
    await openBuilder(page);
    await expect(sheets(page).getByText("For Ben")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Edit: / })).toHaveCount(0);
    await expect(button(page, "Save as preset")).toHaveCount(0);
    await button(page, "Choose chapters").click();
    await page.getByRole("treeitem", { name: "Night" }).click();
    await expect(page.getByText("6 of 12 scenes")).toBeVisible();
    const saved = page.waitForEvent("download");
    await button(page, "Download EPUB").click();
    expect(savedName(await saved)).toBe("The Mill.epub");
    await list(page, "Preset").selectOption({ label: "Manuscript for agents" });
    await expect(page.getByLabel("Comments")).toHaveCount(0);
    await expect(page.getByLabel("Name and address")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("the page fits a phone and passes in every theme", async ({
  workspace: page,
  browserName,
}) => {
  await prepare(page, story);
  await openBuilder(page);
  await button(page, "Choose chapters").click();
  await button(page, "Edit: Copyright page").click();
  await expect(
    sheets(page).getByText("These are the words of scene 1."),
  ).toBeVisible();
  const audit = async (label: string) => {
    if (browserName !== "chromium") return;
    const report = await new AxeBuilder({ page })
      .include("dialog")
      // The book has the colours and headings of the file, not of the studio.
      .exclude(".export-book")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      label,
    ).toEqual([]);
  };
  for (const [width, height] of [
    [1280, 860],
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ["Midnight", "Paper", "Forest"]) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await faded(page);
      await audit(`${theme} at ${width}`);
    }
    const wide = () =>
      page
        .getByRole("dialog")
        .evaluate((dialog) =>
          [dialog, ...dialog.querySelectorAll("*")]
            .filter((x) => x.getBoundingClientRect().right > innerWidth + 1)
            .map((x) => x.className || x.tagName),
        );
    expect(await wide(), `options at ${width}`).toEqual([]);
    await expect(button(page, "Download EPUB")).toBeInViewport();
    if (width > 1000) continue;
    await expect(sheets(page)).toBeHidden();
    await button(page, "Preview").click();
    await expect(sheets(page)).toBeVisible();
    await audit("Preview at " + width);
    expect(await wide(), `preview at ${width}`).toEqual([]);
    await button(page, "Options").click();
  }
});

test("a book with 2,000 scenes stays easy to choose from", async ({
  workspace: page,
}) => {
  await prepare(page, (p) => {
    p.acts = Array.from({ length: 4 }, () => ({
      ...newAct(),
      chapters: Array.from({ length: 50 }, () => ({
        ...newChapter(),
        scenes: Array.from({ length: 10 }, () => ({
          ...newScene(),
          body: "A few words.",
        })),
      })),
    }));
  });
  await openBuilder(page);
  await button(page, "Choose chapters").click();
  await expect(page.getByRole("treeitem")).toHaveCount(204);
  // A search for a word that every scene has opens all chapters.
  await page.getByLabel("Find a chapter or scene").fill("scene");
  await expect(page.getByRole("treeitem")).toHaveCount(2204);
  // Finding it by its name would work out 2,204 names, which takes seconds.
  const row = page.locator('[role="treeitem"][aria-level="3"]').nth(1506);
  await expect(row).toContainText("Scene 7");
  await row.scrollIntoViewIfNeeded();
  const took = await row.evaluate(async (x: HTMLElement) => {
    const start = performance.now();
    x.click();
    while (x.getAttribute("aria-checked") !== "false")
      await new Promise(requestAnimationFrame);
    return performance.now() - start;
  });
  // Far above what it takes, for a busy computer.
  expect(took).toBeLessThan(1500);
  await expect(page.getByText("1,999 of 2,000 scenes")).toBeVisible();
  const asked = page.waitForRequest("**/api/export/preview");
  expect((await asked).postDataJSON().parts.length).toBeLessThan(80);
});
