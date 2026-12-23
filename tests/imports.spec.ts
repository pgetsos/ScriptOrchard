import { test as base, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePorts } from "./ports";
import { savedName } from "./savedName";
import { chooseWritingAndGames } from "./onboarding";
import type { Project } from "../shared/model.ts";

// The export test intercepts requests. WebKit can bypass page.route once a
// service worker takes control of the page.
base.use({ serviceWorkers: "block" });
const [port] = await freePorts(1);
const url = `http://127.0.0.1:${port}/`;
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-imports-"));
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
/** Changes the stored project as another device would, and opens it again. */
async function prepare(page: Page, change: (p: Project) => void) {
  const { rev, project } = await stored(page);
  change(project);
  const saved = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev, project },
  });
  expect(saved.ok()).toBeTruthy();
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Scene text" }).first(),
  ).toBeVisible();
}

test("a screenplay from an earlier release keeps its lines when opened and saved", async ({
  workspace: page,
}) => {
  const body =
    "The door opens.\n\nSAM (V.O.)\n(low)\nHello\nthere, *friend*.\n\nMARA\nNo.\n\nCUT TO:";
  await prepare(page, (p) =>
    Object.assign(p.acts[0].chapters[0].scenes[0], { body, html: false }),
  );
  const editor = page.getByLabel("Scene text", { exact: true });
  const lines = [
    "The door opens.",
    "SAM (V.O.)",
    "(low)",
    "Hello\nthere, friend.",
    "MARA",
    "No.",
    "CUT TO:",
  ];
  const paragraphs = () =>
    editor
      .locator("p")
      .evaluateAll((all) =>
        all.map((p) => (p as HTMLElement).innerText.trim()),
      );
  await expect.poll(paragraphs).toEqual(lines);
  const scene = async () =>
    (await stored(page)).project.acts[0].chapters[0].scenes[0];

  // Opened and saved without typing, the scene stays as it was stored.
  await editor.click();
  await page.keyboard.press("Control+s");
  await page.getByRole("button", { name: "Revision history" }).click();
  await page.getByRole("button", { name: "Keep a snapshot" }).click();
  await expect(page.getByText(/^#\d+ · Snapshot/).first()).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  expect(await scene()).toMatchObject({ body, html: false });

  // The first edit stores paragraphs, and every other line survives it.
  await editor.locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(async () => (await scene()).html).toBe(true);
  await page.reload();
  await expect.poll(paragraphs).toEqual([...lines.slice(0, -1), "CUT TO:!"]);
});

test("a scene drafts as a screenplay with its real speakers", async ({
  workspace: page,
}) => {
  await prepare(page, (p) => {
    Object.assign(p.acts[0].chapters[0].scenes[0], {
      title: "The mill",
      html: true,
      body: "<p>He knew one thing: the door was open.</p><p>He went in.</p><p>Rain fell.</p>",
    });
  });
  await page.keyboard.press("Control+k");
  const find = page.locator("dialog.palette input");
  await find.fill("Cutscenes");
  await find.press("Enter");
  await page
    .getByRole("group", { name: "Storyboard source" })
    .getByRole("button", { name: "Manuscript" })
    .click();
  await page.getByRole("button", { name: "Draft screenplay" }).click();
  const draft = page.getByLabel("Screenplay draft", { exact: true });
  await expect(draft).toHaveValue(
    "NARRATE: He knew one thing: the door was open.\nHe went in.\nRain fell.",
  );
  await expect(page.locator("#script-errors button")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Create conversation" }),
  ).toBeEnabled();
});

test("a file from a newer version says what importing it would lose", async ({
  workspace: page,
}) => {
  const { project } = await stored(page);
  const newer = structuredClone(project) as any;
  newer.title = "From the future";
  newer.readingPlan = ["Monday"];
  newer.acts[0].chapters[0].scenes[0].soundDesign = "wind";
  const choose = async (name: string, content: unknown) => {
    await page.locator("input[type=file]").setInputFiles({
      name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(JSON.stringify(content)),
    });
  };
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await choose("future.json", newer);
  const warning = dialog.getByRole("alert");
  await expect(warning).toContainText("sound design in 1 scene");
  await expect(warning).toContainText("reading plan");
  await expect(
    dialog.getByRole("button", { name: "Import project" }),
  ).toBeEnabled();
  await dialog.getByRole("button", { name: "Back" }).click();

  await choose("same.json", project);
  await expect(
    dialog.getByRole("button", { name: "Import project" }),
  ).toBeVisible();
  await expect(warning).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back" }).click();

  const portable = { format: "ScriptOrchard/1", project: newer, media: [] };
  await choose("future.scriptorchard", portable);
  await expect(warning).toContainText("sound design in 1 scene");
  await expect(
    dialog.getByRole("button", { name: "Import as new project" }),
  ).toBeEnabled();
  await dialog.getByRole("button", { name: "Back" }).click();
  await choose("later.scriptorchard", {
    ...portable,
    format: "ScriptOrchard/2",
  });
  await expect(warning).toContainText("newer version of Script Orchard");
});

test("exports follow the chosen options and report problems in the app", async ({
  workspace: page,
}) => {
  await prepare(page, (p) => {
    p.title = "The Mill";
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const asked: URL[] = [];
  let answer: Parameters<
    Parameters<Parameters<Page["route"]>[1]>[0]["fulfill"]
  >[0];
  await page.route(/\/api\/(epub|pdf|word|manuscript)\?/, async (route) => {
    asked.push(new URL(route.request().url()));
    await (answer ? route.fulfill(answer) : route.continue());
  });
  await button("Export").click();
  const dialog = page.getByRole("dialog");
  const format = dialog.getByRole("combobox", { name: "Format" });

  // The real server makes this one.
  await expect(format).toHaveValue("epub");
  await expect(dialog.getByLabel("Page size")).toHaveCount(0);
  const book = page.waitForEvent("download");
  await button("Download EPUB").click();
  expect(savedName(await book)).toBe("The Mill.epub");
  await expect(dialog.getByText("Saved The Mill.epub")).toBeVisible();
  expect(readFileSync(await (await book).path()).subarray(0, 2)).toEqual(
    Buffer.from("PK"),
  );
  expect([...asked.at(-1)!.searchParams.keys()]).toEqual(["book"]);

  // Every choice reaches the server.
  answer = {
    body: "file",
    contentType: "application/octet-stream",
    headers: {
      "X-Export-Notice": encodeURIComponent(
        "Some signs are missing: \u{13000}",
      ),
    },
  };
  await format.selectOption("word");
  await dialog.getByLabel("Page size").selectOption({ label: "US Letter" });
  await dialog.getByLabel("Contents page").uncheck();
  await dialog.getByLabel("Scene titles").check();
  await dialog.getByLabel("Comments").check();
  let saved = page.waitForEvent("download");
  await button("Download Word").click();
  expect(savedName(await saved)).toBe("The Mill.docx");
  expect(Object.fromEntries(asked.at(-1)!.searchParams)).toMatchObject({
    page: "letter",
    titles: "1",
    contents: "0",
    comments: "1",
  });
  await expect(
    dialog.getByText("Some signs are missing: \u{13000}"),
  ).toBeVisible();
  await format.selectOption("screenplay");
  await expect(dialog.getByText("Some signs are missing")).toHaveCount(0);
  await dialog.getByLabel("Scene numbers").check();
  // A notice that can't be read does not stop the download.
  answer.headers = { "X-Export-Notice": "%E0%A4%A" };
  saved = page.waitForEvent("download");
  await button("Download Screenplay").click();
  expect(savedName(await saved)).toBe("The Mill.pdf");
  expect(Object.fromEntries(asked.at(-1)!.searchParams)).toMatchObject({
    layout: "screenplay",
    numbers: "1",
  });

  // A problem is shown here, and the writer stays where they are.
  const alert = dialog.getByRole("alert");
  answer = {
    status: 400,
    contentType: "application/json",
    body: JSON.stringify({ error: "This book is too long for one file." }),
  };
  await button("Download Screenplay").click();
  await expect(alert).toHaveText("This book is too long for one file.");
  answer = { status: 200, contentType: "text/html", body: "<h1>Sign in</h1>" };
  await button("Manuscript (.md)").click();
  await expect(alert).toContainText("web page instead of the file");
  await page.unrouteAll();
  await page.route(/\/api\/manuscript\?/, (route) => route.abort());
  await button("Manuscript (.md)").click();
  await expect(alert).toContainText("Could not reach the server");
  await expect(format).toBeVisible();

  // The choices are remembered on this device.
  await button("Close").click();
  await page.reload();
  await button("Export").click();
  await expect(format).toHaveValue("screenplay");
  await expect(dialog.getByLabel("Scene numbers")).toBeChecked();
  await format.selectOption("word");
  await expect(dialog.getByLabel("Page size")).toHaveValue("letter");
});

test("the same file can be chosen twice", async ({ workspace: page }) => {
  const file = {
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{"),
  };
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const input = dialog.locator("input[type=file]");
  await input.setInputFiles(file);
  await expect(dialog.getByRole("alert")).toContainText("Invalid file");
  // A browser reports a file only when it differs from the one before.
  await expect(input).toHaveValue("");
  await input.setInputFiles({
    ...file,
    buffer: Buffer.from(JSON.stringify((await stored(page)).project)),
  });
  await expect(
    dialog.getByRole("button", { name: "Import project" }),
  ).toBeVisible();
});

test("someone who only reads is not offered comments or an import", async ({
  workspace: owner,
  browser,
}) => {
  const headers = { "X-Writer": "1" };
  const data = {
    name: "reader",
    role: "viewer",
    password: crypto.randomUUID(),
  };
  const made = await owner.request.post(url + "api/accounts", {
    headers,
    data,
  });
  expect(made.ok()).toBe(true);
  const context = await browser.newContext();
  try {
    const signedIn = await context.request.post(url + "api/login", {
      headers,
      data,
    });
    expect(signedIn.ok()).toBe(true);
    const page = await context.newPage();
    await page.goto(url);
    await chooseWritingAndGames(page);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: "Format" }).selectOption("word");
    await expect(dialog.getByLabel("Scene titles")).toBeVisible();
    await expect(dialog.getByLabel("Comments")).toHaveCount(0);
    // The server keeps the whole project from readers.
    await expect(
      dialog.getByRole("heading", { name: "Portable project" }),
    ).toHaveCount(0);
    await expect(dialog.locator("input[type=file]")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
