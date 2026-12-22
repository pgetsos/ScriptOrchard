import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test as base, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshGame, line } from "../shared/game.ts";
import { newScene, type Project } from "../shared/model.ts";

const [port] = await freePorts(1);

const url = `http://127.0.0.1:${port}/`;
const test = base.extend<{ workspace: Page }>({
  workspace: async ({ page }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-scenes-"));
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

test("cross-scene writing, history, dependencies, pacing and deadlines", async ({
  workspace: page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = (name: string) =>
    page.getByRole("combobox", { name, exact: true });
  const { project, rev } = await snapshot(page);
  const chapter = project.acts[0].chapters[0];
  const a = chapter.scenes[0],
    b = newScene(),
    c = newScene();
  chapter.scenes.push(b, c);
  a.title = "Departure";
  a.cast = ["pilot"];
  a.location = "bay";
  a.threads = "Voyage";
  b.title = "Detour";
  b.beats = "Ask for help\nSend signal";
  b.threads = "Echo";
  c.title = "Arrival";
  project.entries = [
    { id: "pilot", title: "Ava", category: "Characters" },
    { id: "friend", title: "Milo", category: "Characters" },
    { id: "bay", title: "Shore", category: "Locations" },
  ].map((e) => ({
    ...e,
    tags: [],
    aliases: [],
    body: "",
    manual: false,
    always: false,
  }));
  project.connections = [
    {
      id: "team",
      source: "pilot",
      target: "friend",
      kind: "Alliance",
      note: "First voyage",
    },
  ];
  project.events = [
    { id: "first", title: "Set sail", when: "Day 1", scene: a.id, body: "" },
    {
      id: "second",
      title: "Change course",
      when: "Day 2",
      scene: b.id,
      body: "",
    },
  ];
  project.promises = [
    { id: "promise", title: "Storm", setup: a.id, payoff: "" },
  ];
  const spoken = {
    ...line(a.id),
    character: "pilot",
    speaker: "Ava",
    text: "Look east.",
  };
  project.game = { ...freshGame(), lines: [spoken] };
  const response = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { project, rev },
  });
  expect(response.ok()).toBe(true);
  await reloadWorkspace(page);
  await button("Scene overview").click();
  await expect(field("Overview scene")).toHaveValue(a.id);
  await expect(page.locator(".scene-line")).toContainText("Look east.");
  await expect(field("Scene location")).toHaveValue("bay");
  await field("Overview scene").selectOption(b.id);
  await button("Move beat 2 up").click();
  const beats = page.getByRole("textbox", { name: /Story beats/ });
  await expect(beats).toHaveValue("Send signal\nAsk for help");
  await page
    .locator(".scene-beats [draggable=true]")
    .first()
    .press("Alt+ArrowDown");
  await expect(beats).toHaveValue(b.beats);
  await field("Scene prerequisites").selectOption(a.id);
  await field("Overview scene").selectOption(a.id);
  await expect(field("Scene prerequisites").locator("option")).toHaveCount(2);
  await button("Review pacing").click();
  await field("Pacing overlay").selectOption("seconds");
  await expect(page.locator(".pacing [role=status]")).toContainText(
    "Dialogue seconds · 1",
  );
  await command(page, "Timeline");
  const lanes = page.getByRole("region", { name: "Timeline lanes" });
  await expect(lanes).toContainText("Set sail");
  await expect(lanes).toContainText("Change course");
  await field("Cast member").selectOption("pilot");
  await expect(lanes).not.toContainText("Change course");
  await field("Location").selectOption("bay");
  await field("Storyline").selectOption("Echo");
  await expect(
    page.getByText("No linked events match these filters."),
  ).toBeVisible();
  await field("Storyline").selectOption("Voyage");
  await expect(lanes).toContainText("Set sail");
  await command(page, "Relationships");
  const history = page.locator(".relationships .scene-history");
  await history.locator("summary").click();
  await field("Snapshot scene").selectOption(a.id);
  await button("Save snapshot").click();
  await expect(history.locator("ol")).toContainText("First voyage");
  await field("Snapshot scene").selectOption(b.id);
  await button("Save snapshot").click();
  await expect(history.locator("ol")).toContainText("Unchanged");
  await command(page, "Threads");
  await field("Due by").selectOption(b.id);
  await expect(page.locator(".promise .badge")).toHaveText("Unresolved");
  await expect(button("Saved")).toBeVisible();
  const state = (await snapshot(page)).project;
  expect(state.acts[0].chapters[0].scenes[1].dependsOn).toEqual([a.id]);
  expect(state.relationshipHistory).toHaveLength(2);
  expect(state.promises?.[0].due).toBe(b.id);
  await reloadWorkspace(page);
  await button("Scene overview").click();
  await field("Overview scene").selectOption(c.id);
  await button("Open manuscript").click();
  await expect(page.getByTitle("Toggle scene summary")).toHaveText("Arrival");
  await command(page, "Threads");
  await expect(page.locator(".promise .badge")).toHaveText("Overdue");
});
