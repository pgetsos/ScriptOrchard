import { expect, test, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chooseWritingAndGames } from "./onboarding";
import { freshGame } from "../shared/game.ts";
import type { Game, Project } from "../shared/model.ts";

/** Starts the app with an empty project before each test in the file. */
export function gameApp(port: number) {
  const url = `http://127.0.0.1:${port}/`;
  const password = crypto.randomUUID();
  const headers = { "X-Writer": "1" };
  let dir = "",
    server: ChildProcess;
  test.beforeEach(async ({ page }) => {
    dir = mkdtempSync(join(tmpdir(), "orchard-game-"));
    server = spawn(process.execPath, ["server/main.ts"], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        SEED_PATH: "",
        OLLAMA_URL: "http://127.0.0.1:1",
        WRITER_PASSWORD: password,
        DATA_DIR: dir,
        SECURE_COOKIE: "false",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await once(server.stdout!, "data");
    await page.goto(url);
    await page.getByLabel("Workspace password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await chooseWritingAndGames(page);
    await expect(
      page.getByRole("textbox", { name: "Scene text" }).first(),
    ).toBeVisible();
  });
  test.afterEach(async () => {
    if (server.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const project = async (
    page: Page,
  ): Promise<{ project: Project; rev: number }> =>
    (await page.request.get(url + "api/project")).json();
  return {
    url,
    project,
    /** Replaces the game of the project and opens its first page. */
    async open(page: Page, fill: (game: Game, scene: string) => void) {
      const { project: p, rev } = await project(page);
      p.game = freshGame();
      fill(p.game, p.acts[0].chapters[0].scenes[0].id);
      const saved = await page.request.put(url + "api/project", {
        headers,
        data: { project: p, rev, label: "Import" },
      });
      expect(saved.ok()).toBe(true);
      await page.reload();
      await page.getByRole("button", { name: "Game", exact: true }).click();
    },
    /** The same project for someone who may only read. */
    async asViewer(page: Page, browser: Browser) {
      const user = {
        name: "reader",
        role: "viewer",
        password: crypto.randomUUID(),
      };
      const made = await page.request.post(url + "api/accounts", {
        headers,
        data: user,
      });
      expect(made.ok()).toBe(true);
      const context = await browser.newContext();
      const signed = await context.request.post(url + "api/login", {
        headers,
        data: user,
      });
      expect(signed.ok()).toBe(true);
      const viewer = await context.newPage();
      await viewer.goto(url);
      await chooseWritingAndGames(viewer);
      return viewer;
    },
  };
}
export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/** Presses buttons one after the other, such as Playtest, then Routes. */
export async function view(page: Page, ...names: string[]) {
  for (const name of names) await button(page, name).click();
}
/** Opens a page of the Game section, such as Localization under Deliver. */
export async function tab(page: Page, group: string, name: string) {
  await button(page, group).click();
  await page.locator(".tabs").getByText(name, { exact: true }).click();
}
