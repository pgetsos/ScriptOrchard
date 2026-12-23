import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { merge3 } from "../shared/merge.ts";
import { outline } from "../shared/model.ts";
import { chooseWritingAndGames } from "./onboarding";
import { freePorts } from "./ports";

const [port] = await freePorts(1);
const url = `http://127.0.0.1:${port}/`,
  password = crypto.randomUUID();
/** Set to a folder to keep pictures of the versions dialog. */
const pictures = process.env.QA_SHOTS;

type Server = { start: () => Promise<void>; stop: () => Promise<void> };
const test = base.extend<{ server: Server; writer: Page }>({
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
    await expect(scene(page)).toBeVisible();
    await use(page);
  },
});
async function signIn(page: Page) {
  await page.goto(url);
  await page.getByLabel("Workspace password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const scene = (page: Page) => page.getByLabel("Scene text", { exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const stored = async (page: Page) =>
  (await (await page.request.get(url + "api/project")).json()) as {
    rev: number;
    project: any;
  };
const body = async (page: Page) =>
  (await stored(page)).project.acts[0].chapters[0].scenes[0].body as string;

test("text typed while the server is away arrives without a click", async ({
  writer: page,
  server,
}) => {
  const outage = Number(process.env.OUTAGE_SECONDS) || 3;
  test.setTimeout(60_000 + outage * 1000);
  await scene(page).fill("Before.");
  await expect(button(page, "Saved")).toBeVisible();
  await server.stop();
  await scene(page).click();
  await page.keyboard.press("End");
  const end = Date.now() + outage * 1000;
  for (let i = 0; Date.now() < end; i++) {
    await page.keyboard.type(" Line " + i + ".");
    await page.waitForTimeout(400);
  }
  await expect(button(page, "Unsaved")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Can’t reach the server");
  const typed = (await scene(page).textContent())!;
  await server.start();
  await expect(button(page, "Saved")).toBeVisible({ timeout: 35_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await body(page)).toBe("<p>" + typed + "</p>");
});

test("the last words are saved when the page is closed at once", async ({
  writer: page,
  context,
}) => {
  await scene(page).fill("First words.");
  await expect(button(page, "Saved")).toBeVisible();
  const other = await context.newPage();
  await other.goto(url);
  await scene(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Last words.");
  await page.close({ runBeforeUnload: false });
  await expect
    .poll(async () => await body(other))
    .toBe("<p>First words. Last words.</p>");
});

test("two versions of one sentence are both kept until a writer chooses", async ({
  writer: page,
  browser,
}) => {
  test.setTimeout(90_000);
  await scene(page).fill("The tide came in. Nobody spoke.");
  await expect(button(page, "Saved")).toBeVisible();
  const second = await browser.newContext(),
    other = await second.newPage();
  try {
    await signIn(other);
    await expect(scene(other)).toHaveText("The tide came in. Nobody spoke.");
    await page.context().setOffline(true);
    await scene(page).fill("The tide went out. Nobody spoke.");
    await expect(button(page, "Unsaved")).toBeVisible();
    await scene(other).fill("The tide never came. Nobody spoke.");
    await expect(button(other, "Saved")).toBeVisible();
    await page.context().setOffline(false);

    // Saving goes on, and both see the question.
    await expect(button(page, "Saved")).toBeVisible({ timeout: 35_000 });
    for (const each of [page, other]) {
      await expect(scene(each)).toHaveText(
        "The tide never came. Nobody spoke.",
      );
      await expect(
        each.getByRole("region", { name: "Versions to choose from" }),
      ).toContainText("1 change needs your decision");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    if (pictures)
      await page.screenshot({ path: join(pictures, "versions-bar.png") });
    await button(page, "Compare versions").focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Choose a version" });
    await expect(dialog).toContainText("Scene 1.1 · Text");
    await expect(dialog).toContainText("The tide went out.");
    for (const [theme, width] of [
      ["Midnight", 390],
      ["Forest", 390],
      ["Paper", 390],
      ["Midnight", 1280],
      ["Forest", 1280],
      ["Paper", 1280],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate((x) => {
        document.documentElement.dataset.theme = x;
      }, theme);
      // Colours fade from one theme to the next.
      await expect
        .poll(() => page.evaluate(() => document.getAnimations().length))
        .toBe(0);
      const { violations } = await new AxeBuilder({ page })
        .include("dialog")
        .analyze();
      expect(violations.map((v) => v.id + " " + theme + " " + width)).toEqual(
        [],
      );
      const wide = await dialog.evaluate((x) => x.scrollWidth - x.clientWidth);
      expect(wide).toBeLessThanOrEqual(0);
      if (pictures)
        await page.screenshot({
          path: join(pictures, `versions-${theme}-${width}.png`),
        });
    }

    // By keyboard only: my version, then undo, then both.
    await button(page, "Use this instead").focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText("Everything is decided");
    await expect(dialog.locator("[data-done]")).toBeFocused();
    await expect.poll(() => body(page)).toContain("The tide went out.");
    await expect(scene(other)).toHaveText("The tide went out. Nobody spoke.");
    await expect(
      other.getByRole("region", { name: "Versions to choose from" }),
    ).toHaveCount(0);
    await dialog.locator(".toast-undo").click();
    await expect(dialog).toContainText("In the project now");
    await button(page, "Keep both").click();
    await expect(dialog).toContainText("Everything is decided");
    await button(page, "Close").last().click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => body(page))
      .toBe(
        "<p>The tide never came. Nobody spoke.</p>" +
          "<p>The tide went out. Nobody spoke.</p>",
      );
  } finally {
    await second.close();
  }
});

test("versions of a place that changed since are added, or wait to be looked at", async ({
  writer: page,
}) => {
  const { rev, project: base } = await stored(page);
  Object.assign(outline(base)[0].scene, {
    title: "Old",
    summary: "Old.",
    status: "Draft",
  });
  const version = (title: string, summary: string, status: string) => {
    const p = structuredClone(base);
    Object.assign(outline(p)[0].scene, { title, summary, status });
    return p;
  };
  const { project: merged } = merge3(
    base,
    version("Mine", "My summary.", "Outline"),
    version("Theirs", "Their summary.", "Edited"),
    { author: "", date: new Date().toISOString() },
  );
  expect(merged.conflicts).toHaveLength(3);
  Object.assign(outline(merged)[0].scene, { title: "Newer", status: "Done" });
  const saved = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev, project: merged },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.reload();

  await button(page, "Compare versions").click();
  const dialog = page.getByRole("dialog", { name: "Choose a version" });
  await expect(dialog).toContainText("The other version can only be added");
  await expect(dialog).toContainText("it replaces what is there now");
  await button(page, "Use all the other versions").click();
  await expect(dialog).toContainText("Decide the rest one by one.");
  const now = async () => outline((await stored(page)).project)[0].scene;
  await expect.poll(async () => (await now()).title).toBe("Newer / Mine");
  expect(await now()).toMatchObject({ summary: "My summary.", status: "Done" });
  await button(page, "Use this instead").click();
  await expect(dialog).toContainText("Everything is decided");
  await expect.poll(async () => (await now()).status).toBe("Outline");
});

// In WebKit a test can't stop requests of a page with a service worker.
test.describe(() => {
  test.use({ serviceWorkers: "block" });
  test("co-writing goes on after a failed request", async ({
    writer: page,
    browser,
    server,
  }) => {
    test.setTimeout(120_000);
    await scene(page).fill("Seed.");
    await expect(button(page, "Saved")).toBeVisible();
    const second = await browser.newContext(),
      other = await second.newPage();
    const shared = (x: Page) => x.getByLabel("Shared scene");
    try {
      await signIn(other);
      for (const each of [page, other]) {
        await each.getByTitle("Co-write this scene").click();
        await expect(shared(each)).toBeEditable();
        await expect(shared(each)).toContainText("Seed.");
      }
      const type = async (x: Page, text: string) => {
        await shared(x).press("End");
        await x.keyboard.insertText(text);
      };
      await page.route("**/api/room/*", (route) => route.abort());
      await type(page, " One.");
      await expect(page.getByText(/Reconnecting/)).toBeVisible();
      await expect(shared(page)).toBeEditable();
      await expect(button(page, "Publish draft")).toBeDisabled();
      await type(page, " Two.");
      await page.unroute("**/api/room/*");
      await expect(shared(other)).toContainText("Seed. One. Two.");
      await expect(button(page, "Publish draft")).toBeEnabled();

      // The whole server is away, and one of them closes the dialog meanwhile.
      await server.stop();
      await type(page, " Three.");
      await expect(page.getByText(/Reconnecting/)).toBeVisible();
      await page.getByRole("dialog").getByTitle("Close").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await server.start();
      await expect(shared(other)).toContainText("Seed. One. Two. Three.", {
        timeout: 40_000,
      });

      // Text that comes too late for a published draft goes to Drafts.
      await page.getByTitle("Co-write this scene").click();
      await expect(shared(page)).toBeEditable();
      await page.route("**/api/room/*", (route) => route.abort());
      await type(page, " Late.");
      await expect(page.getByText(/Reconnecting/)).toBeVisible();
      await expect(button(other, "Publish draft")).toBeEnabled();
      await button(other, "Publish draft").click();
      await expect(shared(other)).toHaveCount(0);
      await expect(
        page.getByRole("dialog").getByText(/Draft closed/),
      ).toBeVisible();
      await page.unroute("**/api/room/*");
      await expect
        .poll(async () => {
          const [{ drafts, body }] = (await stored(page)).project.acts[0]
            .chapters[0].scenes;
          return [body, ...drafts.map((x: any) => x.title + ": " + x.body)];
        })
        .toEqual([
          "<p>Seed. One. Two. Three.</p>",
          "Before co-writing: <p>Seed.</p>",
          "Co-writing, not published: <p>Seed. One. Two. Three. Late.</p>",
        ]);
    } finally {
      await second.close();
    }
  });
});

test("someone else's edit arrives without the rest of the project", async ({
  writer: page,
  browser,
}) => {
  test.setTimeout(60_000);
  const long = "The harbour was quiet. ".repeat(2000);
  await scene(page).fill(long);
  await expect(button(page, "Saved")).toBeVisible();
  const second = await browser.newContext(),
    other = await second.newPage();
  try {
    await signIn(other);
    await expect(scene(other)).toContainText("The harbour was quiet.");
    const replies: { path: string; size: Promise<number> }[] = [];
    page.on("response", (r) => {
      const { pathname } = new URL(r.url());
      if (r.request().method() === "GET" && pathname.startsWith("/api/project"))
        replies.push({
          path: pathname,
          size: r.body().then((x) => x.length),
        });
    });
    await button(other, "Codex").click();
    await button(other, "New entry").first().click();
    await other.getByLabel("Name", { exact: true }).fill("Orrin");
    await other.keyboard.press("Enter");
    await expect
      .poll(async () =>
        (await stored(other)).project.entries.some(
          (e: { title: string }) => e.title === "Orrin",
        ),
      )
      .toBe(true);
    await button(page, "Codex").click();
    await expect(page.getByText("Orrin").first()).toBeVisible();
    expect(replies.length).toBeGreaterThan(0);
    for (const { path, size } of replies) {
      expect(path).toBe("/api/project/changes");
      expect(await size).toBeLessThan(5000);
    }
  } finally {
    await second.close();
  }
});

test("two tabs that close offline lose nothing", async ({
  writer: page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "One browser covers local storage.");
  test.setTimeout(120_000);
  const phrase = crypto.randomUUID();
  await scene(page).click();
  await page.keyboard.type("Alpha.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Omega.");
  await expect(button(page, "Saved")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await button(page, "Settings").click();
  await button(page, "Project").click();
  await page.getByText("Offline writing", { exact: true }).click();
  await page.getByLabel("Offline passphrase").fill(phrase);
  await button(page, "Enable offline writing").click();
  await expect(page.getByText(/enabled in this tab/)).toBeVisible();
  await button(page, "Manuscript").click();

  const other = await context.newPage();
  await other.goto(url);
  const notice = other.getByRole("form", { name: "Offline copy" });
  await notice.getByLabel("Passphrase to unlock the offline copy").fill(phrase);
  await notice.getByRole("button", { name: "Unlock" }).click();
  await expect(notice).toHaveCount(0);

  await context.setOffline(true);
  await page.bringToFront();
  await scene(page).click();
  // For 200 ms after it gets the focus, the editor library takes a jump to the
  // start of the text for a browser fault and puts the caret back.
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Home");
  await page.keyboard.type("First tab. ");
  await expect(scene(page)).toHaveText("First tab. Alpha.Omega.");
  await other.bringToFront();
  await scene(other).click();
  await other.keyboard.press("Control+End");
  await other.keyboard.type(" Second tab.");
  for (const each of [page, other])
    await expect(button(each, "Saved offline")).toBeVisible();
  // A phone closes a page without asking, in the middle of a sentence.
  await other.keyboard.type(" Last words.");
  await other.goto("about:blank");
  await page.close();
  await other.close();

  const next = await context.newPage();
  await next.goto(url);
  await next.getByText("Open an offline copy").click();
  await next.getByLabel("Unlock offline passphrase").fill(phrase);
  await next.getByRole("button", { name: "Unlock offline" }).click();
  const text = "First tab. Alpha.Omega. Second tab. Last words.";
  await expect(scene(next)).toHaveText(text);
  await context.setOffline(false);
  await expect(button(next, "Saved")).toBeVisible({ timeout: 35_000 });
  expect(await body(next)).toBe(
    "<p>First tab. Alpha.</p><p>Omega. Second tab. Last words.</p>",
  );
});
