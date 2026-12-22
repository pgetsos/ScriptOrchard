import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test as base, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { choice, freshGame, line } from "../shared/game.ts";
import type { Project } from "../shared/model.ts";

const [port] = await freePorts(1);

const url = `http://127.0.0.1:${port}/`;
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-editing-"));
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

async function reloadWorkspace(page: Page) {
  // Reopen the workspace without a deep link, which starts in the manuscript.
  await page.evaluate(() =>
    history.replaceState(null, "", location.pathname + location.search),
  );
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Scene text" }).first(),
  ).toBeVisible();
}

async function command(page: Page, text: string) {
  await expect(
    page.getByRole("button", { name: "Search", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const input = page.locator("dialog.palette input");
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveCount(0);
}

async function snapshot(
  page: Page,
): Promise<{ project: Project; rev: number }> {
  const response = await page.request.get(url + "api/project");
  expect(response.ok()).toBe(true);
  return response.json();
}

test("sidebar labels stay put and the outline has its own pane", async ({
  workspace: page,
  browserName,
}) => {
  const sidebar = page.locator("#navigation");
  const button = (name: string) =>
    sidebar.getByRole("button", { name, exact: true });
  const nav = sidebar.getByRole("navigation", { name: "Sections" });
  const pane = sidebar.locator("#outline-pane");
  const toggle = page.getByTitle("Toggle sidebar", { exact: true });
  async function capture(name: string) {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  }
  async function labels() {
    const visible = await nav
      .locator("button > span")
      .evaluateAll((nodes) =>
        nodes
          .filter((el) => el.clientWidth && el.scrollWidth <= el.clientWidth)
          .map((el) => el.textContent),
      );
    expect(visible).toEqual(
      expect.arrayContaining([
        "Manuscript",
        "Codex",
        "Snippets",
        "Chats",
        "Board",
        "World",
        "Game",
        "Workshop",
        "Review",
        "Projects",
      ]),
    );
  }
  const bounds = async () => {
    const rect = await nav.boundingBox();
    if (!rect) throw Error("Navigation is hidden");
    return [rect.x, rect.y, rect.width];
  };
  const initial = await bounds();
  await labels();
  const outline = await pane.boundingBox();
  expect(outline!.x).toBeGreaterThanOrEqual(initial[0] + initial[2]);
  expect(outline!.height).toBeGreaterThan(800);
  await capture("sidebar-manuscript");
  await button("References").click();
  await page.getByLabel("Search references").fill("note");
  await button("Collapse sidebar").press("Enter");
  await expect(button("Expand sidebar")).toBeFocused();
  await expect(page.getByLabel("Search references")).toHaveValue("note");
  await expect(button("Game").locator("span")).toBeHidden();
  await button("Outline").click();
  await button("Outline panel").click();
  await expect(pane).toBeHidden();
  await button("Game").click();
  await expect(button("Game")).toHaveAttribute("aria-current", "page");
  await expect(button("Game").locator("span")).toBeHidden();
  await toggle.click();
  await expect(sidebar).toBeHidden();
  await toggle.click();
  await expect(button("Expand sidebar")).toBeVisible();
  await reloadWorkspace(page);
  await expect(button("Expand sidebar")).toBeVisible();
  await expect(pane).toBeHidden();
  await page.getByTitle("Open another scene").click();
  await expect(pane).toBeVisible();
  await expect(button("Expand sidebar")).toBeVisible();
  await capture("sidebar-icons");
  await button("Expand sidebar").click();
  for (const name of [
    "Game",
    "Codex",
    "Snippets",
    "Chats",
    "World",
    "Workshop",
    "Review",
    "Board",
    "Manuscript",
  ]) {
    await button(name).click();
    await expect(button(name)).toHaveAttribute("aria-current", "page");
    await labels();
    expect(await bounds()).toEqual(initial);
    await expect(pane).toHaveCount(
      ["Manuscript", "Board"].includes(name) ? 1 : 0,
    );
    if (name === "Game") {
      await page.locator(".game-workspace").waitFor();
      expect(
        (await page.locator(".dialogues .line-empty").boundingBox())!.width,
      ).toBeGreaterThan(400);
      await capture("sidebar-game");
    }
  }
  await button("Switch sidebar side").click();
  expect((await pane.boundingBox())!.x).toBeLessThan((await bounds())[0]);
  const handle = sidebar.getByRole("separator");
  const rect = await handle.boundingBox();
  await page.mouse.move(rect!.x + 4, rect!.y + 80);
  await page.mouse.down();
  await page.mouse.move(rect!.x + 44, rect!.y + 80, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await pane.boundingBox())!.width)
    .toBeLessThan(outline!.width - 25);
  await capture("sidebar-right");
  await button("Switch sidebar side").click();
  await button("Collapse sidebar").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await labels();
  await expect(pane).toBeVisible();
  await expect(button("Expand sidebar")).toHaveCount(0);
  await button("Game").click();
  await toggle.click();
  await labels();
  await capture("sidebar-phone");
  await button("Snippets").click();
  await expect(sidebar).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(button("Expand sidebar")).toBeVisible();
  await button("Settings").click();
  // Settings sections are in the page, not the sidebar.
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByText("Layout, theme and shortcuts", { exact: true }).click();
  await page.getByRole("button", { name: "Reset layout", exact: true }).click();
  await page.keyboard.press("Escape");
  await labels();
  await reloadWorkspace(page);
  await labels();
  await expect(pane).toBeVisible();
  await expect
    .poll(async () =>
      page
        .locator(".paper .toolbar")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBeLessThan(65);
  await capture("sidebar-laptop");
  if (browserName === "chromium") {
    await button("Collapse sidebar").click();
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      scan.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
});

test("write in both views, use commands, restore panels and inspect on a phone", async ({
  workspace: page,
  browserName,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const input = (name: string) => page.getByLabel(name, { exact: true });
  const capture = async (name: string) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  await button("Game").click();
  await button("New dialogue").click();
  await expect(button("Conversation")).toHaveAttribute("aria-pressed", "true");
  await input("Speaker 1").fill("Anna");
  const turn = input("Turn 1");
  await turn.fill("The light is still on.");
  await turn.press("Home");
  await turn.press("/");
  await input("Insert").fill("camera");
  await input("Insert").press("Enter");
  await input("Camera").fill("Window");
  await button("Add cue").click();
  await expect(turn).toHaveValue("The light is still on.");
  await turn.press("Control+Enter");
  await input("Speaker 2").fill("Jon");
  await input("Turn 2").fill("Then who is inside?");
  await input("Turn 2").press("Control+Shift+Enter");
  await input("Turn 2 answer 1").fill("Knock");
  await button("Reply to 2.1").click();
  await expect(input("Speaker 3")).toHaveValue("Anna");
  await input("Turn 3").fill("Wait.");
  await button("Collapse branch to turn 3").click();
  await expect(input("Turn 3")).toHaveCount(0);
  await button("Expand branch to turn 3").click();
  await button("Script").click();
  await input("Turn 3").fill("Wait for me.");
  await button("Focus on writing").click();
  await expect(input("Find speaker or line")).toBeHidden();
  await capture("focused-script");
  await button("Exit focus").click();
  await button("Conversation").click();
  await expect(input("Turn 3")).toHaveValue("Wait for me.");
  await turn.focus();
  await turn.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 9));
  await button("Inspect turn 1").click();
  await expect(input("Spoken line")).toHaveValue("The light is still on.");
  if (browserName === "chromium") {
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
  }
  await button("Close line details").click();
  await expect(turn).toBeFocused();
  expect(
    await turn.evaluate((el: HTMLTextAreaElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]),
  ).toEqual([4, 9]);
  await button("Line details").click();
  const grip = page.getByRole("separator", { name: "Resize navigator" });
  await grip.press("Home");
  await grip.press("ArrowRight");
  await expect(grip).toHaveAttribute("aria-valuenow", "226");
  await button("Compact spacing").click();
  await expect(button("Saved")).toBeVisible();
  await reloadWorkspace(page);
  await button("Game").click();
  await expect(grip).toHaveAttribute("aria-valuenow", "226");
  await expect(button("Compact spacing")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(input("Spoken line")).toBeVisible();
  expect(
    (await snapshot(page)).project.game!.lines[0].sequence?.[0].value,
  ).toBe("Window");
  await button("Reset workspace layout").click();
  await expect(grip).toHaveAttribute("aria-valuenow", "268");
  await expect(input("Spoken line")).toBeHidden();
  await input("Turn 2").focus();
  await button("Commands for turn 2").click();
  await button("/condition").click();
  await expect(
    page.locator(".orchard-inspector details.rules summary").first(),
  ).toBeFocused();
  const fieldId = await input("Player response").getAttribute("id");
  await expect(page.locator('[id="' + fieldId + '"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(input("Turn 2")).toBeFocused();
  await input("Turn 2").press("Home");
  await input("Turn 2").press("/");
  await input("Insert").press("Escape");
  await expect(input("Turn 2")).toHaveValue("Then who is inside?");
  await button("Design").click();
  await button("Quests").click();
  await button("Write").click();
  await button("Design").click();
  await expect(button("Quests")).toHaveAttribute("aria-pressed", "true");
  await button("Write").click();
  for (const width of [1024, 768, 390, 375]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(input("Turn 2")).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator(".game-workspace")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await button("Inspect turn 2").click();
    await expect(input("Spoken line")).toHaveValue("Then who is inside?");
    await expect
      .poll(() =>
        page
          .locator(".orchard-inspector")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await capture("inspector-" + width);
    await button("Close line details").click();
    await expect(input("Turn 2")).toBeFocused();
  }
  await capture("writing-375");
});

test("viewers can explore a long graph and preview dialogue without changing the source", async ({
  workspace: owner,
  browser,
}) => {
  const { project, rev } = await snapshot(owner);
  const scene = project.acts[0].chapters[0].scenes[0].id;
  const lines = Array.from({ length: 80 }, (_, i) => ({
    ...line(scene),
    speaker: "Guide",
    text: "Step " + (i + 1) + " · Από εδώ.",
  }));
  lines[0].entry = "trail";
  for (let i = 0; i < lines.length - 1; i++)
    lines[i].choices.push({
      ...choice(),
      text: "Go ahead",
      target: lines[i + 1].id,
    });
  lines[2].speaker = "Α".repeat(90);
  project.game = { ...freshGame(), lines };
  const headers = { "X-Writer": "1" };
  expect(
    (
      await owner.request.put(url + "api/project", {
        headers,
        data: { project, rev },
      })
    ).ok(),
  ).toBe(true);
  const user = {
    name: "reader",
    role: "viewer",
    password: crypto.randomUUID(),
  };
  expect(
    (
      await owner.request.post(url + "api/accounts", { headers, data: user })
    ).ok(),
  ).toBe(true);
  const before = await snapshot(owner);
  const viewer = await browser.newContext({
    viewport: { width: 1366, height: 840 },
    reducedMotion: "reduce",
  });
  try {
    expect(
      (
        await viewer.request.post(url + "api/login", { headers, data: user })
      ).ok(),
    ).toBe(true);
    const page = await viewer.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await page.goto(url);
    await chooseWritingAndGames(page);
    await command(page, "Flowchart");
    await expect(page.locator("[data-card-id]")).toHaveCount(80);
    await expect(button("Duplicate")).toHaveCount(0);
    await expect(page.locator(".chart-grip").first()).toBeDisabled();
    await button("Zoom in").click();
    await expect(page.getByLabel("Zoom level")).toHaveText("125%");
    await button("Fullscreen").click();
    await expect(button("Exit fullscreen")).toBeVisible();
    if ((await button("Minimap").getAttribute("aria-pressed")) === "false")
      await button("Minimap").click();
    const map = page.locator(".chart-minimap");
    await map.press("ArrowRight");
    await map.press("Enter");
    await page.keyboard.press("Escape");
    await expect(button("Fullscreen")).toBeVisible();
    await button("Back to Conversation").click();
    await expect(page.getByLabel("Turn 1", { exact: true })).toHaveJSProperty(
      "readOnly",
      true,
    );
    await button("Inspect turn 1").click();
    await expect(page.locator("#line-text")).toHaveJSProperty("readOnly", true);
    await expect(button("Add choice")).toBeDisabled();
    await expect(button("Remove choice")).toBeDisabled();
    await button("Open reply").click();
    await expect(page.locator("#line-text")).toHaveValue(lines[1].text);
    await button("Close line details").click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(
      () => (document.documentElement.style.fontSize = "125%"),
    );
    await expect
      .poll(() =>
        page
          .locator(".game-workspace")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await button("Play from start").click();
    await expect(button("Typewriter")).toBeDisabled();
    await button("Player").click();
    await button("Go ahead").click();
    await expect(
      page.getByRole("heading", { name: lines[1].text }),
    ).toBeVisible();
    await button("Step back").click();
    await expect(
      page.getByRole("heading", { name: lines[0].text }),
    ).toBeVisible();
    expect(errors).toEqual([]);
    expect(await snapshot(owner)).toEqual(before);
  } finally {
    await viewer.close();
  }
});

test("an interrupted autosave recovers without duplicating a committed write", async ({
  workspace: page,
}) => {
  const editor = page.getByRole("textbox", { name: "Scene text" }).first();
  for (const loseReply of [false, true]) {
    const before = await snapshot(page);
    const text = loseReply ? "Reply lost" : "Request lost";
    await page.evaluate((afterWrite) => {
      const fetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        if (input !== "/api/project" || init?.method !== "PUT")
          return fetch(input, init);
        window.fetch = fetch;
        if (afterWrite) await fetch(input, init);
        throw new TypeError("Load failed");
      };
    }, loseReply);
    await editor.fill(text);
    await page.keyboard.press("Control+s");
    await expect(
      page.getByRole("button", { name: "Saved", exact: true }),
    ).toBeVisible();
    const after = await snapshot(page);
    expect(after.rev).toBe(before.rev + 1);
    expect(after.project.acts[0].chapters[0].scenes[0].body).toContain(text);
    await reloadWorkspace(page);
    await expect(editor).toContainText(text);
  }
});

test("draft guards, modal Undo and Codex autosave across Escape and reload", async ({
  workspace: page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const label = (name: string) => page.getByLabel(name, { exact: true });
  await command(page, "New snippet");
  const snippet = page.getByRole("dialog", { name: "Snippet" });
  await snippet.getByLabel("Title").fill("A note");
  const note = snippet.getByRole("textbox", { name: "Text", exact: true });
  await note.fill("Do not lose this");
  await command(page, "Settings");
  await button("Keep editing").click();
  await expect(note).toHaveValue("Do not lose this");
  await command(page, "Settings");
  await button("Discard").click();
  await expect(page.getByRole("main")).toHaveAccessibleName("Settings");
  await button("Appearance").click();
  await page.getByLabel("Highlight Codex references in scenes").check();

  await button("Codex").click();
  await button("New entry").click();
  await label("Name").fill("Iona");
  await page.locator(".new-entry textarea").fill("Pilot");
  await button("Board").click();
  await button("Keep editing").click();
  await expect(label("Name")).toHaveValue("Iona");
  await expect(page.locator(".new-entry textarea")).toHaveValue("Pilot");
  await button("Create entry").click();
  const description = page.locator(".codex-editor textarea").first();
  await description.fill("First officer");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await snapshot(page)).project.entries[0]?.body)
    .toBe("First officer");
  await reloadWorkspace(page);
  await command(page, "Iona");
  await expect(description).toHaveValue("First officer");

  await button("Manuscript").click();
  const editor = page.getByRole("textbox", { name: "Scene text" }).first();
  await editor.fill("Iona spoke.");
  await editor.getByText("Iona", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Codex entry" });
  await button("Add field").click();
  await label("Field name").last().fill("Call sign");
  await button("Remove field Call sign").click();
  await dialog.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(label("Field name").last()).toHaveValue("Call sign");
  await dialog.getByLabel("Description").fill("Captain");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => (await snapshot(page)).project.entries[0]?.body)
    .toBe("Captain");
  await reloadWorkspace(page);
  await command(page, "Iona");
  await expect(description).toHaveValue("Captain");
});

test("rejoined branches, dialogue Undo, thread collisions and narrow Maps", async ({
  workspace: page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const data = await snapshot(page);
  const scene = data.project.acts[0].chapters[0].scenes[0].id;
  const lines = [
    "Opening Alpha",
    "Left Delta",
    "Right Beta",
    "Rejoined Echo",
    "End Omega",
  ].map((text) => ({ ...line(scene), text, speaker: "Narrator" }));
  for (const [from, to] of [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 3],
    [3, 4],
  ]) {
    lines[from].choices.push({
      ...choice(),
      text: "Go to " + lines[to].text,
      target: lines[to].id,
    });
  }
  data.project.game = { ...freshGame(), lines };
  const saved = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { project: data.project, rev: data.rev },
  });
  expect(saved.ok()).toBe(true);
  await reloadWorkspace(page);
  await command(page, "Rejoined Echo");
  await button("Play from start").click();
  const start = page.locator(".game-start select");
  await expect(start).toHaveValue(lines[0].id);
  await command(page, "Flowchart");
  await expect(start).toHaveValue(lines[0].id);
  await command(page, "Left Delta");
  await button("More line actions").click();
  await page.getByText("Delete line", { exact: true }).click();
  await page.locator("#line-text").fill("Later correction");
  await button("Undo").click();
  await expect
    .poll(async () => {
      const restored = (await snapshot(page)).project.game!.lines;
      return [
        restored.map((l) => l.id),
        restored[0].text,
        restored[0].choices[0].target,
      ];
    })
    .toEqual([lines.map((l) => l.id), "Later correction", lines[1].id]);

  await command(page, "Threads");
  for (const name of ["Heir", "Gem"]) {
    await page.getByLabel("New thread name").fill(name);
    await button("Add thread").click();
  }
  const heir = page.getByLabel("Rename thread Heir");
  for (const action of ["Cancel", "Merge threads"]) {
    await heir.fill("Gem");
    await heir.press("Enter");
    await button(action).click();
    if (action === "Cancel") await expect(heir).toHaveValue("Heir");
  }
  await expect(heir).toHaveCount(0);
  await button("Undo").click();
  await expect(heir).toHaveValue("Heir");
  await expect(page.getByLabel("Rename thread Gem")).toHaveValue("Gem");
  await command(page, "Maps");
  await expect(page.getByLabel("Import map image")).toBeAttached();
  for (const width of [375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(1);
  }
});
