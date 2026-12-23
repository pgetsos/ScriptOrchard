import { expect, test as base, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Project } from "../shared/model";
import { chooseWritingAndGames } from "./onboarding";
import { freePorts } from "./ports";

// A signed-in writer with a small story, on a server of their own.

const [port] = await freePorts(1);
export const url = `http://127.0.0.1:${port}/`,
  password = crypto.randomUUID();

const scene = (id: string, title: string, body = "") => ({
  id,
  title,
  body,
  summary: "",
  html: false,
});
const entry = (id: string, title: string, category: string) => ({
  id,
  title,
  category,
  body: "",
  tags: [],
  aliases: [],
  always: false,
  manual: false,
});
/** Two acts: Dusk and Dawn, then Noon, then Night. */
export function fill(p: Project) {
  p.title = "The Tide";
  p.acts = [
    {
      id: "act-1",
      title: "Out",
      chapters: [
        {
          id: "ch-1",
          title: "The Ferry",
          scenes: [
            scene("dusk", "Dusk", "The tide came in."),
            scene("dawn", "Dawn", "The tide went out."),
          ],
        },
        { id: "ch-2", title: "The Quay", scenes: [scene("noon", "Noon")] },
      ],
    },
    {
      id: "act-2",
      title: "Back",
      chapters: [
        { id: "ch-3", title: "The Bell", scenes: [scene("night", "Night")] },
      ],
    },
  ];
  p.entries = [
    entry("mara", "Mara Vale", "Characters"),
    entry("quay", "North Quay", "Locations"),
    entry("town", "Harbour Town", "Locations"),
  ];
}

type Server = { start: () => Promise<void>; stop: () => Promise<void> };
export const test = base.extend<{ server: Server; writer: Page }>({
  server: async ({ browserName }, use) => {
    const dir = mkdtempSync(join(tmpdir(), `orchard-${browserName}-`));
    let child: ReturnType<typeof spawn> | undefined;
    const server = {
      async start() {
        child = spawn(process.execPath, ["server/main.ts"], {
          env: {
            ...process.env,
            PORT: String(port),
            HOST: "127.0.0.1",
            DATA_DIR: dir,
            WRITER_PASSWORD: password,
            SECURE_COOKIE: "false",
            SEED_PATH: "",
            BACKUP_SCHEDULE: "off",
            OLLAMA_URL: "http://127.0.0.1:1",
          },
          stdio: ["ignore", "pipe", "inherit"],
        });
        await once(child.stdout!, "data");
      },
      async stop() {
        if (!child || child.exitCode !== null) return;
        const exited = once(child, "exit");
        child.kill();
        await exited;
      },
    };
    await server.start();
    await use(server);
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  },
  writer: async ({ page, server: _ }, use) => {
    await signIn(page);
    await chooseWritingAndGames(page);
    await expect(text(page)).toBeVisible();
    await change(page, fill);
    await page.reload();
    await expect(button(page, "The Tide", false)).toBeVisible();
    await use(page);
  },
});
export async function signIn(page: Page, name = "", secret = password) {
  await page.goto(url);
  await page.getByLabel("Username").fill(name);
  await page.getByLabel("Workspace password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
}
export const text = (page: Page) =>
  page.getByRole("textbox", { name: "Scene text" }).first();
export const button = (page: Page, name: string, exact = true) =>
  page.getByRole("button", { name, exact });
/** The project as the server has it. */
export async function stored(page: Page) {
  const response = await page.request.get(url + "api/project");
  expect(response.ok()).toBe(true);
  return (await response.json()) as { rev: number; project: Project };
}
/** Change the stored project directly. The page has to be opened again. */
export async function change(page: Page, edit: (p: Project) => void) {
  const { rev, project } = await stored(page);
  edit(project);
  const response = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev, project, label: "Autosave" },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
/** "Dusk,Dawn / Noon | Night" */
export const outlineOf = async (page: Page) =>
  (await stored(page)).project.acts
    .map((a) =>
      a.chapters
        .map((c) => c.scenes.map((s) => s.title || "new").join(","))
        .join(" / "),
    )
    .join(" | ");
