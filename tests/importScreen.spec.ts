import { test as base, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseWritingAndGames } from "./onboarding";
import { freePorts } from "./ports";
import { savedName } from "./savedName";
import {
  Document,
  FootnoteReferenceRun,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { png } from "./manuscripts.ts";
import { blank, newAct, newChapter, type Project } from "../shared/model.ts";
import { faded } from "./faded";

const [port] = await freePorts(1);
const url = `http://127.0.0.1:${port}/`;
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-import-"));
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
        LOG_LEVEL: "error",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      // Only errors are logged, so nothing says when the server is ready.
      await expect
        .poll(() =>
          fetch(url + "health").then(
            (r) => r.ok,
            () => false,
          ),
        )
        .toBe(true);
      await page.goto(url);
      await page.getByLabel("Workspace password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await chooseWritingAndGames(page);
      await scene(page).fill("The first words.");
      await expect(button(page, "Saved")).toBeVisible();
      await use(page);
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
const scene = (page: Page) =>
  page.getByRole("textbox", { name: "Scene text" }).first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/** The button on the notice, not the one of the editor. */
const undo = (page: Page) => page.locator(".toasts .toast-undo").last();
const stored = async (page: Page): Promise<Project> =>
  (await (await page.request.get(url + "api/project")).json()).project;
const chapters = (p: Project) =>
  p.acts.flatMap((a) => a.chapters.map((c) => c.title));

const script = {
  name: "The mill.fountain",
  mimeType: "text/plain",
  buffer: Buffer.from(
    "Title: The Mill\nAuthor: Nell Tide\n\n## Dawn\n\nINT. MILL - DAY\n\nRain. [[Louder]]\n\n## Dusk\n\nEXT. POND - NIGHT\n\nStill.\n",
  ),
};
async function choose(page: Page, file: typeof script) {
  await button(page, "Export").click();
  await page
    .getByRole("dialog")
    .locator("input[type=file]")
    .setInputFiles(file);
}

test("a file is shown first, and becomes a project of its own", async ({
  workspace: page,
}) => {
  const before = await stored(page);
  await choose(page, script);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "The Mill" })).toBeFocused();
  await expect(
    dialog.getByText("Fountain screenplay · The mill.fountain · Nell Tide"),
  ).toBeVisible();
  await expect(dialog.getByText(/^2 chapters · 2 scenes/)).toBeVisible();
  await expect(dialog.getByText("1 comment on a scene")).toBeVisible();
  await dialog.getByText("Show the chapters").click();
  await expect(
    dialog.getByRole("region", { name: "Chapters in this file" }),
  ).toContainText("Dusk");
  expect(await stored(page)).toEqual(before);

  await expect(
    dialog.getByRole("radio", { name: /^Into a new project/ }),
  ).toBeChecked();
  await button(page, "Import project").click();
  await expect(page).toHaveURL(/\?book=[a-f0-9-]+/);
  await expect(scene(page)).toContainText("Rain.");
  expect(await stored(page)).toEqual(before);
});

test("a file can be added to the open project and taken out again", async ({
  workspace: page,
}) => {
  await choose(page, script);
  await page.getByRole("radio", { name: /at the end/ }).check();
  await button(page, "Import project").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(scene(page)).toContainText("Rain.");
  await expect
    .poll(async () => chapters(await stored(page)))
    .toEqual(["", "Dawn", "Dusk"]);
  await undo(page).click();
  await expect.poll(async () => chapters(await stored(page))).toEqual([""]);
  await expect(scene(page)).toContainText("The first words.");
  // Imported words are not words of today.
  const days = await (await page.request.get(url + "api/activity")).json();
  expect(days).toEqual([expect.objectContaining({ words: 3 })]);
});

test("Undo of an added file asks when somebody wrote in it", async ({
  workspace: page,
}) => {
  await choose(page, script);
  await page.getByRole("radio", { name: /at the end/ }).check();
  await button(page, "Import project").click();
  await expect(scene(page)).toContainText("Rain.");
  await scene(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" An hour of work.");
  await expect(button(page, "Saved")).toBeVisible();
  await undo(page).click();
  const dialog = page.getByRole("dialog", {
    name: "Move what you added to the trash?",
  });
  await expect(dialog).toContainText("“INT. MILL - DAY” changed since");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(scene(page)).toContainText("An hour of work.");
  // It can still be undone.
  await undo(page).click();
  await dialog.getByRole("button", { name: "Move to trash" }).click();
  await expect.poll(async () => chapters(await stored(page))).toEqual([""]);
  expect(JSON.stringify((await stored(page)).trash)).toContain(
    "An hour of work.",
  );
});

test("a file can replace the open project, and Undo brings it back", async ({
  workspace: page,
}) => {
  await choose(page, script);
  await page.getByRole("radio", { name: /^In place of/ }).check();
  await expect(page.getByText(/^Compare manuscript/)).toBeVisible();
  await button(page, "Import project").click();
  await expect.poll(async () => (await stored(page)).title).toBe("The Mill");
  // What was written since then is worth a question.
  await scene(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" More.");
  await expect(button(page, "Saved")).toBeVisible();
  await undo(page).click();
  await button(page, "Go back").click();
  await expect(scene(page)).toContainText("The first words.");
  await expect
    .poll(async () => (await stored(page)).title)
    .toBe("Untitled project");
});

test("a file without its pictures is named before the import, and backups say so", async ({
  workspace: page,
}) => {
  const sent = await page.request.post(url + "api/media?title=Ben", {
    headers: { "X-Writer": "1", "Content-Type": "application/octet-stream" },
    data: png,
  });
  const { id: here } = await sent.json();
  const file = blank();
  file.title = "Saved offline";
  file.acts[0].chapters[0].scenes[0].body = "Words.";
  file.entries = [
    ["Ada", "0123456789abcdef"],
    ["Ben", here],
  ].map(([title, picture]) => ({
    id: title,
    title,
    category: "Character",
    aliases: [],
    tags: [],
    always: false,
    manual: false,
    body: "",
    portrait: "media:" + picture,
  }));
  await choose(page, {
    name: "offline.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText(
    "This file names pictures or recordings that are not in it, and the open project doesn’t have them: the portrait of “Ada”. You can import it and add them again afterwards.",
  );
  const { violations } = await new AxeBuilder({ page })
    .include("dialog")
    .analyze();
  expect(violations).toEqual([]);
  await button(page, "Import project").click();
  await expect(page).toHaveURL(/\?book=[a-f0-9-]+/);
  await expect(scene(page)).toContainText("Words.");
  // What the open project has came along.
  const book = new URL(page.url()).searchParams.get("book");
  const copy = await page.request.get(`${url}api/media/${here}?book=${book}`);
  expect(await copy.body()).toEqual(Buffer.from(png));

  await button(page, "Settings").click();
  await button(page, "Workspace").click();
  await page.getByText("Server backups", { exact: true }).click();
  const health = page.getByRole("region", { name: "Backup health" });
  await expect(health.getByRole("alert")).toContainText(
    "Files are missing in “Saved offline”: the portrait of “Ada”.",
  );
  await page.goto(url + "#/settings/server");
  await expect(
    page
      .getByRole("region", { name: "Backups on this server" })
      .getByRole("alert"),
  ).toContainText("the portrait of “Ada”");
});

test("the import screen works from the keyboard on a phone", async ({
  workspace: page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const long = blank();
  long.title = "A long book";
  long.acts = [1, 2, 3].map((a) => ({
    ...newAct(),
    title: "Part " + a,
    chapters: Array.from({ length: 20 }, (_, c) => ({
      ...newChapter(),
      title: `A chapter title that takes some room ${a}.${c + 1}`,
    })),
  }));
  long.acts[0].chapters[0].scenes[0].body = "Words.";
  await page.getByTitle("Export").click();
  const dialog = page.getByRole("dialog"),
    input = dialog.locator("input[type=file]");
  await input.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  });
  await expect(dialog.getByRole("alert")).toBeInViewport();
  await expect(input).toBeFocused();
  await input.setInputFiles({
    name: "long.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(long)),
  });
  await expect(
    dialog.getByRole("heading", { name: "A long book" }),
  ).toBeFocused();
  await expect(dialog.getByText(/^3 acts · 60 chapters/)).toBeVisible();
  for (const theme of ["Dusk", "Paper", "Forest"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    await faded(page);
    const { violations } = await new AxeBuilder({ page })
      .include("dialog")
      .analyze();
    expect(violations).toEqual([]);
  }
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const list = dialog.getByRole("region", { name: "Chapters in this file" });
  await expect(list.getByRole("listitem")).toHaveCount(60);
  await page.keyboard.press("Tab");
  await expect(list).toBeFocused();
  await page.keyboard.press("End");
  await expect(list.getByText("3.20")).toBeInViewport();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /at the end/ })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(button(page, "Import project")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
});

test("a screenplay goes to Final Draft and comes back", async ({
  workspace: page,
}) => {
  await scene(page).fill("");
  await choose(page, script);
  await page.getByRole("radio", { name: /^In place of/ }).check();
  await button(page, "Import project").click();
  await expect(scene(page)).toContainText("Rain.");
  await button(page, "Export").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Format").selectOption("finalDraft");
  await expect(dialog.getByLabel("Scene numbers")).toBeVisible();
  await expect(dialog.getByLabel("Page size")).toHaveCount(0);
  const saved = page.waitForEvent("download");
  await button(page, "Download Final Draft").click();
  const file = await saved;
  expect(savedName(file)).toBe("The Mill.fdx");
  await expect(
    dialog.getByText(/names of acts and chapters are not in this file/),
  ).toBeVisible();
  await dialog.locator("input[type=file]").setInputFiles(await file.path());
  await expect(dialog.getByRole("heading", { name: "THE MILL" })).toBeFocused();
  await expect(
    dialog.getByText(/^1 chapter · 2 scenes · 2 words/),
  ).toBeVisible();
});

test("pictures and footnotes come along, into any project", async ({
  workspace: page,
}) => {
  const buffer = await Packer.toBuffer(
    new Document({
      footnotes: { 1: { children: [new Paragraph("A note.")] } },
      sections: [
        {
          children: [
            new Paragraph({
              children: [new TextRun("Rain."), new FootnoteReferenceRun(1)],
            }),
            new Paragraph({
              children: [
                new ImageRun({
                  type: "png",
                  data: png,
                  transformation: { width: 300, height: 300 },
                }),
              ],
            }),
          ],
        },
      ],
    }),
  );
  const file = {
    name: "Mill.docx",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(buffer),
  };
  const pictureOf = (p: Project) =>
    /\/api\/media\/([\w-]+)/.exec(JSON.stringify(p.acts))?.[1] ?? "";
  const show = async (id: string, book: string) =>
    (
      await page.request.get(url + "api/media/" + id, {
        headers: { "X-Project": book },
      })
    ).status();

  await choose(page, file);
  await expect(
    page.getByText("1 chapter · 1 scene · 1 word · 1 picture · 1 footnote"),
  ).toBeVisible();
  await page.getByRole("radio", { name: /at the end/ }).check();
  await button(page, "Import project").click();
  await expect
    .poll(async () => pictureOf(await stored(page)))
    .toMatch(/^[\w-]{8,}$/);
  const added = await stored(page);
  expect(JSON.stringify(added.acts)).toContain("data-footnote=");
  expect(await show(pictureOf(added), "main")).toBe(200);

  await choose(page, file);
  await button(page, "Import project").click();
  await expect(page).toHaveURL(/\?book=[a-f0-9-]+/);
  const book = new URL(page.url()).searchParams.get("book")!;
  const { project } = await (
    await page.request.get(url + "api/project", {
      headers: { "X-Project": book },
    })
  ).json();
  expect(project.title).toBe("Mill");
  expect(await show(pictureOf(project), book)).toBe(200);
});

test("the writer can correct how a text file was read", async ({
  workspace: page,
}) => {
  const dialog = page.getByRole("dialog");
  await choose(page, {
    name: "The mill.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# One\n\nRain.\n\n## Pond\n\nStill.\n\n# Two\n\nEnd."),
  });
  await expect(dialog.getByText(/^2 chapters · 3 scenes/)).toBeVisible();
  const headings = dialog.getByLabel("Largest headings");
  await expect(headings).toHaveValue("chapters");
  await headings.selectOption("acts");
  await expect(dialog.getByText(/^2 acts · 3 chapters/)).toBeVisible();
  await expect(headings).toHaveValue("acts");
  const issues = await new AxeBuilder({ page }).include("dialog").analyze();
  expect(issues.violations).toEqual([]);
  await button(page, "Back").click();

  // "Βροχή" in the Greek letters of old Windows programs.
  await dialog.locator("input[type=file]").setInputFiles({
    name: "Rain.txt",
    mimeType: "text/plain",
    buffer: Buffer.from([0xc2, 0xf1, 0xef, 0xf7, 0xde]),
  });
  await expect(dialog.getByText("Βροχή")).toBeVisible();
  await dialog.getByLabel("Letters").selectOption("Western European");
  await expect(dialog.getByText("Âñï÷Þ")).toBeVisible();
  await dialog.getByLabel("Letters").selectOption("Greek");
  await button(page, "Import project").click();
  await expect(scene(page)).toContainText("Βροχή");
});

test("the manuscript is saved as text and as one file for each chapter", async ({
  workspace: page,
}) => {
  await button(page, "Export").click();
  for (const [name, start] of [
    ["One file for each chapter (.zip)", "PK"],
    ["Without formatting (.txt)", "Untitled project"],
  ]) {
    const saved = page.waitForEvent("download");
    await button(page, name).click();
    const file = await saved;
    expect(file.suggestedFilename()).toMatch(/\.(?:zip|txt)$/);
    const data = await readFile(await file.path());
    expect(data.toString()).toMatch(new RegExp("^" + start));
  }
});
