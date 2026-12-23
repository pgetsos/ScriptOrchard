import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  test as base,
  expect as usual,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import type { GivenRole } from "../server/access.ts";
import { newScene, type Project, type Scene } from "../shared/model.ts";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";

/** Waits longer, for computers that run several browsers at once. */
export const expect = usual.configure({ timeout: 15_000 });

/** A new workspace of its own for a browser test. */
export type Desk = {
  page: Page;
  url: string;
  /** The password of its owner. */
  password: string;
  project: () => Promise<Project>;
  /** Changes the stored project and opens the workspace again. */
  edit: (change: (p: Project) => void) => Promise<void>;
  /** Fills the first chapter with these scenes. */
  scenes: (...scenes: Partial<Scene>[]) => Promise<void>;
  reload: () => Promise<void>;
  /** The text of a scene editor. */
  text: ReturnType<Page["getByRole"]>;
  /** Waits until everything is stored. */
  saved: () => Promise<void>;
  /** The same project in the browser of somebody else. */
  join: (name: string, role: GivenRole) => Promise<Page>;
};
export const test = base.extend<{ desk: Desk }>({
  desk: async ({ page, browser }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-desk-"));
    const port = await freePort(),
      url = `http://127.0.0.1:${port}/`,
      password = crypto.randomUUID();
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
    const text = page.getByRole("textbox", { name: "Scene text", exact: true });
    const others: BrowserContext[] = [];
    const read = async (): Promise<{ project: Project; rev: number }> => {
      const response = await page.request.get(url + "api/project");
      expect(response.ok()).toBe(true);
      return response.json();
    };
    const desk: Desk = {
      page,
      url,
      password,
      text,
      project: async () => (await read()).project,
      async reload() {
        await page.reload();
        await expect(text).toBeVisible();
      },
      async edit(change) {
        const data = await read();
        change(data.project);
        const response = await page.request.put(url + "api/project", {
          headers: { "X-Writer": "1" },
          data,
        });
        expect(response.ok(), await response.text()).toBe(true);
        await desk.reload();
      },
      scenes: (...scenes) =>
        desk.edit((p) => {
          p.acts[0].chapters[0].scenes = scenes.map((scene) => ({
            ...newScene(),
            html: true,
            ...scene,
          }));
        }),
      saved: () =>
        expect(
          page.getByRole("button", { name: "Saved", exact: true }),
        ).toBeVisible(),
      async join(name, role) {
        const headers = { "X-Writer": "1" },
          data = { name, role, password: crypto.randomUUID() };
        const made = await page.request.post(url + "api/accounts", {
          headers,
          data,
        });
        expect(made.ok(), await made.text()).toBe(true);
        const context = await browser.newContext();
        others.push(context);
        const login = await context.request.post(url + "api/login", {
          headers,
          data,
        });
        expect(login.ok(), await login.text()).toBe(true);
        const other = await context.newPage();
        await other.goto(url);
        await chooseWritingAndGames(other);
        await expect(
          other.getByRole("textbox", { name: "Scene text", exact: true }),
        ).toBeVisible();
        return other;
      },
    };
    try {
      await once(server.stdout, "data");
      await page.goto(url);
      await page.getByLabel("Workspace password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await chooseWritingAndGames(page);
      await expect(text).toBeVisible();
      await use(desk);
    } finally {
      for (const context of others) await context.close();
      if (server.exitCode === null) {
        const exited = once(server, "exit");
        server.kill();
        await exited;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  },
});
