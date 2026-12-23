import { freePorts } from "./ports";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { unzipSync, strFromU8 } from "fflate";

const [port] = await freePorts(1);

// Intercept presence polls directly. The offline workflow exercises the service worker separately.
test.use({ serviceWorkers: "block" });
test("source, keyboard access, responsive navigation and live update recovery", async ({
  page,
  browserName,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "nw-quality-")),
    password = crypto.randomUUID();
  const root = `http://127.0.0.1:${port}/`;
  const child = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SECURE_COOKIE: "false",
      SEED_PATH: "",
      BACKUP_DIR: join(dir, "copies"),
      OLLAMA_URL: "http://127.0.0.1:1",
      DESKTOP_COMPUTE: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  async function audit(label: string) {
    if (browserName !== "chromium") return;
    // Lists that still load push the rest down, halfway out of the window.
    let height = -1;
    await expect
      .poll(() =>
        page
          .evaluate(() =>
            [...document.querySelectorAll("main, main *")].reduce(
              (most, el) => Math.max(most, el.scrollHeight),
              0,
            ),
          )
          .then((now) => now === height || ((height = now), false)),
      )
      .toBe(true);
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(report.passes.length, label + " scan ran").toBeGreaterThan(3);
    expect(
      report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
      label,
    ).toEqual([]);
  }
  try {
    await once(child.stdout, "data", { signal: AbortSignal.timeout(16000) });
    let polls = 0;
    await page.route(/\/api\/live\?/, (route) => {
      if (++polls === 1) return route.fulfill({ json: {} });
      if (polls === 2)
        return route.fulfill({ contentType: "application/json", body: "{" });
      return route.continue();
    });
    await page.goto(root);
    const request = page.request;
    expect((await request.get(root + "api/source")).status()).toBe(401);
    await expect(page.getByLabel("Workspace password")).toBeFocused();
    await audit("Sign in");
    await button("Show password").click();
    await expect(page.getByLabel("Workspace password")).toHaveAttribute(
      "type",
      "text",
    );
    await button("Hide password").click();
    await expect(page.getByLabel("Workspace password")).toHaveAttribute(
      "type",
      "password",
    );
    await page.getByLabel("Workspace password").fill(password);
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: "What do you write?" }),
    ).toBeVisible();
    await audit("Writing tools");
    await page.getByRole("button", { name: "Writing and games" }).click();
    const editor = page.getByLabel("Scene text", { exact: true });
    await expect(editor).toBeVisible();
    await expect(page.locator(".settings a")).toHaveAttribute(
      "href",
      "/api/source",
    );
    const response = await request.get(root + "api/source");
    expect(response.ok()).toBeTruthy();
    const files = unzipSync(await response.body());
    const paths = Object.keys(files).map((p) => p.slice(p.indexOf("/") + 1));
    for (const name of [
      "LICENSE",
      "package-lock.json",
      "server/main.ts",
      "src/main.tsx",
      "source-files.json",
    ])
      expect(paths).toContain(name);
    expect(
      paths.filter((path) =>
        /(^|\/)(?:data|private|node_modules|\.git|\.env|backups)(\/|$)|\.(?:sqlite|pem|key|log)$/.test(
          path,
        ),
      ),
    ).toEqual([]);
    expect(
      strFromU8(files[Object.keys(files).find((p) => p.endsWith("/LICENSE"))!]),
    ).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    await button("Skip to workspace").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await audit("Manuscript");
    await button("References").click();
    await expect(page.getByLabel("Search references")).toBeVisible();
    await expect(editor).toBeVisible();
    await audit("Reference panel");
    await button("Outline").click();
    await editor.fill("A lantern on the pier.");
    await button("Board").click();
    const search = page.getByLabel("Search scenes", { exact: true });
    await search.fill("lantern");
    await button("Outline view").click();
    await expect(page.locator(".outline-list")).toContainText("5 words");
    await page.getByLabel("Filter scenes by status").selectOption("Review");
    await expect(page.getByText("No matching scenes")).toBeVisible();
    await button("Clear filters").click();
    await page.locator(".outline-list button").click();
    await expect(editor).toContainText("lantern");
    await page.getByTitle("Read full manuscript", { exact: true }).click();
    await page.getByLabel("Reading scope").selectOption({ index: 2 });
    await expect(page.locator(".reader-scope")).toContainText("5 words");
    await page.getByTitle("Edit scene in manuscript").click();
    await expect(editor).toBeVisible();
    await button("Board").click();
    await button("Chapters").click();
    await button("Manuscript").click();
    await button("Settings").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toHaveAccessibleName("Settings");
    await expect(button("Settings")).toHaveAttribute("aria-current", "page");
    await audit("Settings");
    await button("Appearance").click();
    await page
      .getByText("Layout, theme and shortcuts", { exact: true })
      .click();
    await audit("Appearance settings");
    await button("Workspace").click();
    await page.getByText("Server backups", { exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Backup health" }),
    ).toBeVisible();
    await audit("Workspace settings");
    await button("AI").click();
    const connections = page.getByRole("region", { name: "Connect AI" });
    await expect(connections).toContainText("ScriptOrchard.exe");
    await expect(connections).toContainText("Website pairing is off");
    await expect(button("Pair subscriptions")).toHaveCount(0);
    await audit("Bridge setup");
    await page.route("**/api/providers", (route) =>
      route.fulfill({
        json: {
          bridge: true,
          local: [],
          chatgpt: true,
          anthropic: true,
          codexPlan: "plus",
          claudePlan: "max",
          limits: [
            { used: 100, minutes: 300, reset: Date.now() / 1000 + 3600 },
            { used: 40, minutes: 10080 },
          ],
          pairing: { canPair: true, message: "Website unpaired" },
        },
      }),
    );
    await page.route("**/api/pair-subscriptions", (route) => {
      expect(route.request().method()).toBe("POST");
      return route.fulfill({
        json: { message: "Website paired", canPair: false },
      });
    });
    await button("Recheck").click();
    await expect(button("Pair subscriptions")).toBeVisible();
    await audit("Connected assistants");
    await button("Pair subscriptions").click();
    await expect(connections).toContainText("Website paired");
    await expect(button("Pair subscriptions")).toHaveCount(0);
    await page.unroute("**/api/providers");
    await page.unroute("**/api/pair-subscriptions");
    for (const name of [
      "Codex",
      "Snippets",
      "Chats",
      "Board",
      "World",
      "Game",
      "Workshop",
      "Review",
      "Projects",
      "Manuscript",
    ]) {
      await button(name).click();
      await expect(page.getByRole("main")).toHaveAccessibleName(name);
      await expect(page.locator(".loading-view")).toHaveCount(0);
      if (name === "Codex") {
        await expect(page.getByText("Start your story bible")).toBeVisible();
        await page.getByLabel("Search codex").fill("no matches");
        await button("Clear filters").click();
        await expect(page.getByLabel("Search codex")).toHaveValue("");
      }
      await audit(name);
    }
    await expect.poll(() => polls).toBeGreaterThan(2);
    await button("Settings").click();
    await button("Appearance").click();
    await page
      .getByText("Layout, theme and shortcuts", { exact: true })
      .click();
    await page.getByLabel("theme", { exact: true }).selectOption("Paper");
    await page.keyboard.press("Escape");
    await button("Assistant").click();
    await button("Assistant").hover();
    await audit("Paper assistant");
    await page.getByTitle("Close assistant").click();
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "Midnight"),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = page.getByTitle("Toggle sidebar", { exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.focus();
    await page.keyboard.press("Enter");
    // Focus moves to the current page, here Settings in the sidebar footer.
    await expect(button("Settings")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    for (const name of ["Game", "World", "Board", "Review", "Manuscript"]) {
      await toggle.click();
      await button(name).click();
      if (name === "Game" || name === "World") {
        const section = page.getByLabel(name + " section", { exact: true });
        await section.selectOption(name === "Game" ? "Export" : "Maps");
        if (name === "Game") {
          await expect(
            page.getByText("Game files", { exact: true }),
          ).toBeVisible();
          await audit("Game exports on phone");
        } else await expect(page.getByLabel("Import map image")).toBeAttached();
      }
      await expect(page.locator(".loading-view")).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(1);
    }
    await expect(editor).toBeVisible();
    await expect(page.getByTitle("Revision history")).toBeHidden();
    await button("Format").click();
    await expect(page.getByTitle("Revision history")).toBeVisible();
    await button("Hide tools").click();
    await audit("Phone");
    await page.reload();
    await expect(editor).toBeVisible();
    const presence = await page.waitForResponse((r) =>
      r.url().includes("/api/live?"),
    );
    expect((await presence.json()).names).toEqual([]);
    await expect(page.locator(".online-count")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
