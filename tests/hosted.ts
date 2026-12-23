// A server of its own for browser tests about hosting, with pictures for
// people to look at when QA_SHOTS names a folder.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";
import { faded } from "./faded";

export async function hosted(env: Record<string, string> = {}) {
  const port = await freePort(),
    dir = mkdtempSync(join(tmpdir(), "nw-hosted-")),
    password = randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      SEED_PATH: "",
      HOST: "127.0.0.1",
      WRITER_PASSWORD: password,
      DATA_DIR: dir,
      SECURE_COOKIE: "false",
      OLLAMA_URL: "http://127.0.0.1:1",
      BACKUP_SCHEDULE: "off",
      ...env,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(server.stdout, "data", { signal: AbortSignal.timeout(20000) });
  const url = `http://127.0.0.1:${port}/`;
  return {
    url,
    dir,
    password,
    async signIn(page: Page) {
      await page.goto(url);
      await page.getByLabel("Workspace password").fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await chooseWritingAndGames(page);
      await expect(page.getByLabel("Scene text")).toBeVisible();
    },
    async stop() {
      server.kill();
      if (server.exitCode === null) await once(server, "exit");
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Accessible, and nothing wider than a phone, in every theme. */
export async function inspect(page: Page, name: string) {
  const folder = process.env.QA_SHOTS;
  const size = page.viewportSize()!;
  // Colors would still be changing while they are measured.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["", "Paper", "Forest"]) {
    const before = await page.evaluate((next) => {
      const { theme } = document.documentElement.dataset;
      document.documentElement.dataset.theme = next;
      // What lies under the tabs would count them as neighbors.
      document.querySelector(".settings-page")!.scrollTop = 0;
      return theme;
    }, theme);
    await faded(page);
    const { violations } = await new AxeBuilder({ page })
      .include(".settings-page")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      `${name} ${theme}`,
    ).toEqual([]);
    for (const width of [size.width, 390]) {
      await page.setViewportSize({ width, height: size.height });
      const wide = await page.evaluate(() => {
        const page = document.querySelector(".settings-page")!;
        return page.scrollWidth - page.clientWidth;
      });
      expect(wide, `${name} at ${width} px`).toBeLessThanOrEqual(0);
      if (!folder) continue;
      // The page scrolls inside the window, so the window grows for a moment.
      const height = await page.evaluate(
        () => document.querySelector(".settings-page")!.scrollHeight + 240,
      );
      await page.setViewportSize({ width, height });
      await page.screenshot({
        path: join(
          folder,
          [name, theme || "Default", width].join("-") + ".png",
        ),
      });
    }
    await page.setViewportSize(size);
    await page.evaluate((theme) => {
      if (theme === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
    }, before);
  }
}
