import { freePorts } from "./ports";
import { readFileSync } from "node:fs";
import { chooseWritingAndGames } from "./onboarding";
import { test as base, expect, type Page } from "@playwright/test";
import AxeBuilder from "./axe";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [port] = await freePorts(1);

const url = `http://127.0.0.1:${port}/`;
const test = base.extend<{
  data: string;
  workspace: Page;
  ownerPassword: string;
}>({
  ownerPassword: async ({ browserName }, use) => {
    await use(browserName + "-" + crypto.randomUUID());
  },
  data: async ({ browserName }, use) => {
    const dir = mkdtempSync(join(tmpdir(), `orchard-${browserName}-`));
    await use(dir);
    rmSync(dir, { recursive: true, force: true });
  },
  workspace: async ({ page, data: dir, ownerPassword: password }, use) => {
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
      // A model that answers at once, except to "Slow".
      await page.addInitScript(() => {
        const real = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          if (input === "/api/models") return Response.json(["Test model"]);
          if (input !== "/api/chat") return real(input, init);
          if (JSON.parse(String(init?.body)).prompt.includes("Slow"))
            return new Promise(() => {});
          return new Response(
            JSON.stringify({
              result: { content: "The tide turned.", sources: [] },
            }) + "\n",
          );
        };
      });
      await page.goto(url);
      await page.getByLabel("Workspace password").fill(password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await chooseWritingAndGames(page);
      await expect(scene(page)).toBeVisible();
      await use(page);
    } finally {
      if (server.exitCode === null) {
        const exited = once(server, "exit");
        server.kill();
        await exited;
      }
    }
  },
});
const scene = (page: Page) =>
  page.getByRole("textbox", { name: "Scene text" }).first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/** The project as the server has it. */
async function stored(page: Page) {
  const response = await page.request.get(url + "api/project");
  expect(response.ok()).toBe(true);
  return response.json();
}
const firstScene = (snapshot: any) =>
  snapshot.project.acts[0].chapters[0].scenes[0];
async function enableOffline(page: Page, phrase: string) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await button(page, "Settings").click();
  await button(page, "Project").click();
  await page.getByText("Offline writing", { exact: true }).click();
  await page.getByLabel("Offline passphrase").fill(phrase);
  await button(page, "Enable offline writing").click();
  await expect(page.getByText(/enabled in this tab/)).toBeVisible();
  await button(page, "Manuscript").click();
}
async function capture(page: Page, name: string) {
  if (process.env.QA_SHOTS)
    await page.screenshot({ path: join(process.env.QA_SHOTS, name + ".png") });
}

test("writing tools open from the keyboard and only act when chosen", async ({
  workspace: page,
}) => {
  await scene(page).fill("The tide came in.");
  await scene(page).press("Control+a");
  const more = button(page, "More writing tools");
  const menu = page.getByRole("menu", { name: "More writing tools" });
  const item = (name: string) => menu.getByRole("menuitem", { name });
  await more.press("Enter");
  await expect(item("Continue at cursor")).toBeFocused();
  await capture(page, "menu-desktop");
  expect(
    (await new AxeBuilder({ page }).include(".menu").analyze()).violations,
  ).toEqual([]);
  // Moving through the items changes nothing in the text.
  await page.keyboard.press("ArrowUp");
  await expect(item("Clear formatting")).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("h");
  await expect(item("Highlight")).toBeFocused();
  await expect(scene(page).locator("mark")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.press("Enter");
  await page.keyboard.press("h");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(scene(page).locator("mark")).toHaveText("The tide came in.");
  await expect(scene(page)).toBeFocused();

  // On a phone the toolbar scrolls, and the menu must not be cut off by it.
  await page.setViewportSize({ width: 390, height: 700 });
  await button(page, "Format").click();
  await more.click();
  await expect(item("Continue at cursor")).toBeFocused();
  await capture(page, "menu-phone");
  const box = (await menu.boundingBox())!;
  // One item per row.
  expect(box.height).toBeGreaterThan(400);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual(700);
  await item("Clear formatting").click();
  await expect(scene(page).locator("mark")).toHaveCount(0);
});

test("typing is saved quietly and leaves the rest of the workspace alone", async ({
  workspace: page,
}) => {
  await expect(button(page, "Saved")).toBeVisible();
  // React gives an element new props whenever its component renders again.
  const props = () =>
    page
      .locator('#navigation [aria-label="Codex"]')
      .evaluateHandle(
        (el) =>
          (el as any)[
            Object.keys(el).find((k) => k.startsWith("__reactProps"))!
          ],
      );
  const before = await props();
  await scene(page).click();
  await page.keyboard.type("The tide came in.");
  await expect(page.locator(".sync")).toHaveAttribute("data-sync", "Editing…");
  await expect(button(page, "Saved")).toBeVisible();
  expect(
    await page.evaluate(([a, b]) => !!a && a === b, [before, await props()]),
  ).toBe(true);
  // Text typed without the workspace rendering still reaches other views.
  await button(page, "Board").click();
  await expect(page.getByRole("main")).toContainText("4 words");
  await button(page, "Manuscript").click();

  const spoken = page.getByRole("status").filter({ hasText: "changes saved" });
  await expect(page.locator(".sync")).not.toHaveAttribute("aria-live");
  await expect(spoken).toHaveCount(0);
  await scene(page).press("Control+s");
  await expect(spoken).toHaveText("All changes saved");
});

test("saving in the background keeps a selection that was just made", async ({
  workspace: page,
}) => {
  await scene(page).click();
  await page.keyboard.type("The tide came in.");
  // The browser reports a new selection a moment late. Return to the text from
  // another field and commit it, which redraws the editor, before that.
  const selected = await scene(page).evaluate(async (el: HTMLElement) => {
    const other = document.createElement("input");
    document.body.append(other);
    other.value = "Elsewhere";
    other.select();
    await new Promise((resolve) => setTimeout(resolve, 50));
    el.focus();
    getSelection()!.selectAllChildren(el.querySelector("p")!);
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return getSelection()!.toString();
  });
  expect(selected).toBe("The tide came in.");
  await page.keyboard.type("It left.");
  await expect(scene(page)).toHaveText("It left.");
});

test("Escape never throws away suggestions without asking", async ({
  workspace: page,
}) => {
  await scene(page).fill("The tide came in.");
  const composer = page.locator("dialog.compose"),
    question = page.locator("dialog.ask");
  await button(page, "Focus mode").click();
  const focused = page.locator(".shell.focused");
  await expect(focused).toHaveCount(1);
  await button(page, "Writing assistant").click();

  // Nothing to lose yet. Focus mode stays on behind the dialog.
  await expect(composer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(composer).toHaveCount(0);
  await expect(focused).toHaveCount(1);

  await button(page, "Writing assistant").click();
  await composer.getByLabel("Instruction").fill("Continue");
  await composer.getByRole("button", { name: /^Generate/ }).click();
  const reply = composer.getByLabel("Suggestion 1");
  await expect(reply).toHaveValue("The tide turned.");
  // Browsers may close the dialog by force on a repeated Escape.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Escape");
    await expect(question).toContainText("Discard these suggestions?");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(composer).toBeVisible();
    await expect(reply).toHaveValue("The tide turned.");
  }
  await capture(page, "composer");
  await composer.getByTitle("Close suggestions").click();
  await question.getByRole("button", { name: "Discard" }).click();
  await expect(composer).toHaveCount(0);
  await expect(focused).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(focused).toHaveCount(0);

  // It also leaves focus mode from within the text.
  await button(page, "Focus mode").click();
  await expect(focused).toHaveCount(1);
  await scene(page).click();
  await page.keyboard.press("Escape");
  await expect(focused).toHaveCount(0);
});

test("search opens directly from focus and existing shortcuts take precedence", async ({
  workspace: page,
}) => {
  await page.evaluate(() =>
    localStorage.setItem("desk-v1", JSON.stringify({ shortcut: "m" })),
  );
  await page.reload();
  await button(page, "Focus mode").click();
  await page.keyboard.press("Control+Alt+h");
  await expect(page.locator("dialog.palette input")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Alt+m");
  await expect(page.getByRole("main", { name: "Review" })).toBeVisible();
  await button(page, "Settings").click();
  await button(page, "Appearance").click();
  await page.getByText("Layout, theme and shortcuts", { exact: true }).click();
  await expect(button(page, "Manuscript shortcut: none")).toBeVisible();
  await expect(button(page, "Open review shortcut: Ctrl+Alt+M")).toBeVisible();
});

test.describe("without a service worker", () => {
  // WebKit can bypass page.route once one takes control of the page.
  test.use({ serviceWorkers: "block" });
  test("a failed backup status refresh cannot mask a completed restore", async ({
    workspace: page,
    ownerPassword,
  }) => {
    await scene(page).fill("Original draft");
    await page.keyboard.press("Control+s");
    await expect
      .poll(async () => firstScene(await stored(page)).body)
      .toContain("Original draft");
    await page.route("**/api/backup-health*", (r) =>
      r.fulfill({ status: 429 }),
    );
    const backups = async () => {
      await button(page, "Settings").click();
      await button(page, "Workspace").click();
      await page.getByText("Server backups", { exact: true }).click();
      await page
        .getByLabel("Owner password", { exact: true })
        .fill(ownerPassword);
    };
    await backups();
    await button(page, "Create backup").click();
    await expect(
      page.getByLabel("Owner password", { exact: true }),
    ).toHaveValue("");
    const row = page
      .locator(".flow")
      .filter({ has: page.getByText(/^writer-manual-/) })
      .last();
    await expect(row).toBeVisible();
    await button(page, "Manuscript").click();
    await scene(page).fill("A later draft");
    await page.keyboard.press("Control+s");
    await expect
      .poll(async () => firstScene(await stored(page)).body)
      .toContain("A later draft");
    await backups();
    await row.getByRole("button", { name: "Restore project" }).click();
    const reload = page.waitForEvent("load");
    await page
      .locator("dialog.ask")
      .getByRole("button", { name: "Restore project" })
      .click();
    await reload;
    await button(page, "Manuscript").click();
    await expect(scene(page)).toHaveText("Original draft");
  });
});

test("temporary hosted windows never promise a durable offline save", async ({
  workspace: page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "orchardTemporarySession", { value: true }),
  );
  await page.reload();
  await button(page, "Settings").click();
  await button(page, "Project").click();
  await expect(page.getByText(/Offline writing is unavailable/)).toBeVisible();
  await expect(page.getByLabel("Offline passphrase")).toHaveCount(0);
  await button(page, "Manuscript").click();
  await page.context().setOffline(true);
  try {
    await scene(page).fill("An unsynced edit");
    await expect(button(page, "Unsaved")).toBeVisible();
    await expect(button(page, "Saved offline")).toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
  }
  await page.keyboard.press("Control+s");
  await expect(button(page, "Saved")).toBeVisible();
  expect(firstScene(await stored(page)).body).toContain("An unsynced edit");
});

test("a reload asks for the offline passphrase to keep the copy current", async ({
  workspace: page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "One browser covers local storage.");
  const phrase = crypto.randomUUID();
  const notice = page.getByRole("form", { name: "Offline copy" });
  await expect(notice).toHaveCount(0);
  await enableOffline(page, phrase);
  await expect(notice).toHaveCount(0);

  await page.reload();
  await expect(notice).toContainText("Offline saving is paused");
  await capture(page, "offline");
  const field = notice.getByLabel("Passphrase to unlock the offline copy");
  await field.fill("not the passphrase");
  await field.press("Enter");
  await expect(notice.getByRole("alert")).toContainText("passphrase");
  await field.fill(phrase);
  await field.press("Enter");
  await expect(notice).toHaveCount(0);

  // The copy is current again: an offline edit survives a reload and syncs.
  await page.context().setOffline(true);
  await scene(page).fill("Written offline.");
  await expect(button(page, "Saved offline")).toBeVisible();
  await page.context().setOffline(false);
  await expect(button(page, "Saved")).toBeVisible();
  await page.reload();
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Not now" }).click();
  await expect(notice).toHaveCount(0);
  await expect(scene(page)).toContainText("Written offline.");
});

test("an offline draft never replaces text it overlaps with", async ({
  workspace: page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "One browser covers local storage.");
  const phrase = crypto.randomUUID();
  await scene(page).fill("The tide came in.");
  await expect(button(page, "Saved")).toBeVisible();
  await enableOffline(page, phrase);
  await page.context().setOffline(true);
  await scene(page).fill("The tide went out.");
  await expect(button(page, "Saved offline")).toBeVisible();
  await page.goto("about:blank");
  await page.context().setOffline(false);

  // Someone else rewrites the same sentence meanwhile.
  const { rev, project } = await stored(page);
  firstScene({ project }).body = "<p>The tide never came.</p>";
  const response = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev, project },
  });
  expect(response.ok()).toBe(true);

  await page.goto(url);
  await expect(scene(page)).toHaveText("The tide never came.");
  // Hold the copy while it opens, and keep writing.
  await page.evaluate(() => {
    const real = crypto.subtle.deriveKey.bind(crypto.subtle);
    crypto.subtle.deriveKey = async (...args: any[]) => {
      await new Promise<void>((open) => ((window as any).openCopy = open));
      return (real as any)(...args);
    };
  });
  const notice = page.getByRole("form", { name: "Offline copy" });
  await expect(notice).toContainText("aren’t synced yet");
  await notice.getByLabel("Passphrase to unlock the offline copy").fill(phrase);
  await notice.getByRole("button", { name: "Unlock" }).click();
  await scene(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Nobody minded.");
  await page.evaluate(() => (window as any).openCopy());

  // The saved text stays, and the draft waits next to it.
  const bar = page.getByRole("region", { name: "Versions to choose from" });
  await expect(bar).toContainText("1 change needs your decision");
  await expect(scene(page)).toHaveText("The tide never came. Nobody minded.");
  expect(firstScene(await stored(page)).body).toContain(
    "The tide never came. Nobody minded.",
  );
  await bar.getByRole("button", { name: "Compare versions" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a version" });
  await expect(dialog).toContainText("The tide went out.");
  await dialog.getByRole("button", { name: "Keep this" }).click();
  await expect(bar).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(scene(page)).toHaveText("The tide never came. Nobody minded.");
  await expect(button(page, "Saved")).toBeVisible();
});

test("an open tab reports that the server went back to an earlier version", async ({
  workspace: page,
  data,
}) => {
  await scene(page).fill("First.");
  await expect(button(page, "Saved")).toBeVisible();
  const { rev } = await stored(page);
  await scene(page).fill("Second.");
  await expect.poll(async () => (await stored(page)).rev).toBeGreaterThan(rev);
  await expect(button(page, "Saved")).toBeVisible();
  {
    using db = new DatabaseSync(join(data, "writer.sqlite"));
    db.prepare("DELETE FROM revisions WHERE id>?").run(rev);
  }
  let saves = 0;
  page.on("request", (r) => (saves += r.method() === "PUT" ? 1 : 0));
  // Where the button to keep the draft stands, in every frame.
  const places = await page.evaluateHandle(() => {
    const seen: string[] = [];
    (function look() {
      const at = [...document.querySelectorAll("[role=alert] button")]
        .find((x) => x.textContent === "Keep my draft")
        ?.getBoundingClientRect();
      if (at) seen.push(at.x + " " + at.y);
      requestAnimationFrame(look);
    })();
    return seen;
  });
  await scene(page).fill("Third.");
  const warning = page.getByRole("alert");
  await expect(warning).toContainText("restored to an earlier version");
  await expect(warning.getByText("Compare manuscript")).toBeVisible();
  expect(new Set(await places.jsonValue()).size).toBe(1);
  expect(saves).toBeLessThan(4);
  await warning.getByRole("button", { name: "Keep my draft" }).click();
  await button(page, "Replace server version").click();
  await expect(warning).toHaveCount(0);
  await expect(button(page, "Saved")).toBeVisible();
  expect(firstScene(await stored(page)).body).toContain("Third.");
});

test("an unlocked offline tab waits for a decision when restored revision IDs are reused", async ({
  workspace: page,
  data,
}) => {
  const phrase = crypto.randomUUID();
  await enableOffline(page, phrase);
  const base = await stored(page);
  await scene(page).fill("Before rollback.");
  await expect
    .poll(async () => (await stored(page)).rev)
    .toBeGreaterThan(base.rev);
  await expect(button(page, "Saved")).toBeVisible();
  {
    using db = new DatabaseSync(join(data, "writer.sqlite"));
    db.prepare("DELETE FROM revisions WHERE id>?").run(base.rev);
  }
  await scene(page).fill("My unsaved draft.");
  const warning = page.getByRole("alert");
  await expect(warning).toContainText("restored to an earlier version");
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") writes.push(r.url());
  });
  firstScene(base).body = "<p>Other writer.</p>";
  const response = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev: base.rev, project: base.project },
  });
  expect(response.ok()).toBe(true);
  // Exercise both the tab visibility flush and the five-second offline retry.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await page.waitForTimeout(6500);
  expect(writes).toEqual([]);
  await expect(warning).toBeVisible();
  await expect(scene(page)).toHaveText("My unsaved draft.");
  expect(firstScene(await stored(page)).body).toContain("Other writer.");
  await page.reload();
  const field = page.getByLabel("Passphrase to unlock the offline copy");
  await field.fill(phrase);
  await field.press("Enter");
  await expect(warning).toContainText("restored to an earlier version");
  await expect(scene(page)).toHaveText("My unsaved draft.");
  expect(writes).toEqual([]);
  await warning.getByRole("button", { name: "Use latest" }).click();
  await button(page, "Discard my draft").click();
  await expect(scene(page)).toHaveText("Other writer.");
  await expect(warning).toHaveCount(0);
});

test("the audit log separates account events from edits", async ({
  workspace: page,
}) => {
  await scene(page).fill("The tide came in.");
  await expect(button(page, "Saved")).toBeVisible();
  await button(page, "Settings").click();
  await button(page, "Workspace").click();
  await page.getByText("Audit log", { exact: true }).click();
  const log = page
    .locator("details")
    .filter({ has: page.getByText("Audit log", { exact: true }) });
  await expect(log.locator("section")).toHaveCount(2);
  await log.getByLabel("Show").selectOption("account");
  await expect(log.locator("section")).toHaveCount(1);
  await expect(log.locator("section")).toContainText("Sign in");
  await log.getByLabel("Show").selectOption("edits");
  await expect(log.locator("section")).toContainText("Autosave");
  await capture(page, "audit");
});

test("writing only resets the game specialist and keeps a paused mixed queue usable", async ({
  workspace: page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const jobs = async (data: object) => {
    const response = await page.request.post(url + "api/jobs", {
      headers: { "X-Writer": "1" },
      data,
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const { project, rev } = await (
    await page.request.get(url + "api/project")
  ).json();
  const scene = project.acts[0].chapters[0].scenes[0].id;
  await jobs({ action: "pause" });
  const queue = await jobs({
    action: "enqueue",
    model: "Test model",
    rev,
    tasks: [
      { label: "hidden", type: "playtest", scene, prompt: "one" },
      { label: "visible", type: "Summary", scene, prompt: "two" },
    ],
  });
  expect(queue.paused).toBe(true);
  await button("Workshop").click();
  const specialist = page.getByLabel("Specialist", { exact: true });
  await specialist.selectOption("Game designer");
  await expect(page.getByText(/Check choice agency/)).toBeVisible();
  await button("Settings").click();
  await button("Appearance").click();
  await page.getByRole("checkbox", { name: "Show game tools" }).uncheck();
  await button("Workshop").click();
  await expect(specialist).toHaveValue("Dialogue editor");
  await expect(page.getByText(/Check choice agency/)).toHaveCount(0);
  await expect(
    page.getByText(/Check speakers against learned facts/),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Generation queue · 1" }),
  ).toBeVisible();
  await expect(button("Clear queue")).toHaveCount(0);
  await button("Resume queue").click();
  await expect(button("Pause queue")).toBeVisible();
  await button("Pause queue").click();
  await expect(button("Resume queue")).toBeVisible();
});

test("writing only hides game navigation and restores it without changing the manuscript", async ({
  workspace: page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const games = page.getByRole("checkbox", { name: "Show game tools" });
  const result = await page.request.post(url + "api/projects", {
    headers: { "X-Writer": "1" },
    data: { sample: true },
  });
  expect(result.ok()).toBe(true);
  const { id } = await result.json();
  const projectUrl = url + "api/project?book=" + id;
  const before = await (await page.request.get(projectUrl)).json();
  expect(before.project.game.lines.length).toBeGreaterThan(0);
  await button("Settings").click();
  await button("Appearance").click();
  await games.uncheck();
  await expect(games).toBeEnabled();
  await expect(games).not.toBeChecked();
  await expect(button("Game")).toHaveCount(0);
  await page.goto(url + "?book=" + id + "#/" + id + "/game/quests");
  await expect(scene(page)).toBeVisible();
  await expect(page).toHaveURL(/manuscript/);
  await expect(button("Scene storyboard")).toHaveCount(0);
  await expect(button("Scene overview")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  const search = page.getByLabel("Search scenes, Codex and actions", {
    exact: true,
  });
  await search.fill("quests");
  await expect(page.locator(".palette")).not.toContainText("Game ›");
  await search.fill("new dialogue");
  await expect(page.locator(".palette")).not.toContainText("New dialogue");
  await page.keyboard.press("Escape");
  await button("Review").click();
  await expect(page.getByLabel("Search scope")).toBeAttached();
  await expect(
    page.getByLabel("Search scope").locator("option"),
  ).not.toContainText(["Dialogue"]);
  await button("Workshop").click();
  await expect(
    page.getByText("Generation queue", { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByText("Playtester", { exact: true })).toHaveCount(0);
  await button("Settings").click();
  await button("Appearance").click();
  await games.check();
  await expect(games).toBeEnabled();
  await expect(button("Game")).toBeVisible();
  await page.reload();
  await expect(games).toBeChecked();
  expect(await (await page.request.get(projectUrl)).json()).toEqual(before);
});

test("screenwriter preset survives reload and templates preserve independent projects", async ({
  workspace: page,
}) => {
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await press("Settings");
  await press("Appearance");
  await page.keyboard.press("Control+Alt+c");
  await expect(page.getByRole("main", { name: "Codex" })).toBeVisible();
  await page.keyboard.press("Control+Alt+w");
  await expect(page.getByRole("main", { name: "Workshop" })).toBeVisible();
  await press("Settings");
  await press("Appearance");
  const preset = page.getByLabel("Workspace preset", { exact: true });
  await preset.selectOption("screen");
  await expect(preset).toBeEnabled();
  await page.reload();
  await expect(preset).toHaveValue("screen");
  const projectPreset = page.getByLabel("Preset for this project", {
    exact: true,
  });
  await projectPreset.selectOption("writing");
  await expect(projectPreset).toBeEnabled();
  await page.reload();
  await expect(projectPreset).toHaveValue("writing");
  await expect(preset).toHaveValue("screen");
  await projectPreset.selectOption("");
  await expect(projectPreset).toBeEnabled();
  await page.keyboard.press("Control+Alt+b");
  await expect(page.getByRole("main", { name: "Board" })).toBeVisible();
  await page.keyboard.press("Control+Alt+m");
  await press("Manuscript");
  await expect(page.getByLabel("Screenplay cue")).toBeAttached();
  await press("Projects");
  await press("New project");
  await page.locator("#template-picker").selectOption("screenplay");
  await page.getByPlaceholder("New project title").fill("After the rain");
  await press("Create project");
  await expect(scene(page)).toContainText("INT. LOCATION");
  await expect(page.getByLabel("Screenplay cue")).toBeAttached();
  await expect(
    page.getByRole("button", { name: "Game", exact: true }),
  ).toHaveCount(0);
});

test("a new workspace offers a first project without inventing one", async ({
  workspace: page,
}) => {
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  const title = page.getByPlaceholder("New project title");
  await press("Projects");
  await expect(heading("Welcome to Script Orchard")).toBeVisible();
  await expect(heading("Your projects")).toHaveCount(0);
  await expect(heading("Compare branches")).toHaveCount(0);
  await expect(page.locator("header button.project")).toHaveCount(0);
  await expect(page.getByText("Untitled project")).toHaveCount(0);

  // The form opens on request and keeps what was typed.
  await expect(heading("New project")).toHaveCount(0);
  await press("New project");
  await expect(page.locator("#template-picker")).toBeFocused();
  await expect(page.getByLabel(/Join this universe/)).toHaveCount(0);
  await title.fill("The salt road");
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  await press("Cancel");
  await expect(heading("New project")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New project" })).toBeFocused();
  // The cursor is there at once, so it can't jump out of the title later.
  const at = await page
    .getByRole("button", { name: "New project" })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      return document.activeElement?.id;
    });
  expect(at).toBe("template-picker");
  await expect(title).toHaveValue("The salt road");
  await page.locator("#template-picker").selectOption("novel");
  await title.press("Enter");
  await expect(scene(page)).toBeVisible();

  await press("Projects");
  await expect(heading("Welcome back")).toBeVisible();
  await expect(page.locator(".project-card")).toHaveCount(1);
  await expect(page.locator(".project-card")).toContainText("The salt road");
  await expect(button(page, "Continue The salt road")).toBeVisible();

  // Writing in the blank project makes it the writer's own.
  await page.goto(url + "?book=main#/projects");
  await expect(button(page, "Continue The salt road")).toBeVisible();
  await press("Manuscript");
  await scene(page).fill("Salt on the wind.");
  await expect(button(page, "Saved")).toBeVisible();
  await press("Projects");
  await expect(page.locator(".project-card")).toHaveCount(2);
  await expect(button(page, "Continue Untitled project")).toBeVisible();
});

test("opening a settings panel leaves everything above it in place", async ({
  workspace: page,
}) => {
  await button(page, "Settings").click();
  const tabs = page.getByRole("group", { name: "Settings sections" });
  const place = (name: string) =>
    tabs.getByRole("button", { name, exact: true }).boundingBox();
  const workspace = await place("Workspace");
  await button(page, "Appearance").click();
  expect(await place("Workspace")).toEqual(workspace);
  const panel = page.getByText("Layout, theme and shortcuts", { exact: true });
  const before = await panel.boundingBox();
  await panel.click();
  await expect(page.getByLabel("theme", { exact: true })).toBeVisible();
  expect(await panel.boundingBox()).toEqual(before);
});

test("encrypted project opens independently without replacing the source", async ({
  workspace: page,
}) => {
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await scene(page).fill("An invented manuscript");
  await press("Export");
  await page.getByLabel("Encrypt portable backup").check();
  const phrase = "a temporary test phrase";
  await page.getByLabel("Backup passphrase", { exact: true }).fill(phrase);
  await page.getByLabel("Repeat passphrase").fill(phrase);
  const wait = page.waitForEvent("download");
  await press("Save portable project (.scriptorchard)");
  const file = await wait;
  const bytes = readFileSync(await file.path());
  expect(bytes.includes("An invented manuscript")).toBe(false);
  await page.locator("input[type=file]").setInputFiles({
    name: file.suggestedFilename(),
    mimeType: "application/octet-stream",
    buffer: bytes,
  });
  await page.getByLabel("Backup passphrase", { exact: true }).fill("bogus");
  await press("Unlock backup");
  await expect(page.getByText(/Incorrect passphrase/)).toBeVisible();
  await page.getByLabel("Backup passphrase", { exact: true }).fill(phrase);
  await press("Unlock backup");
  await press("Import as new project");
  await expect(page).toHaveURL(/\?book=[a-f0-9-]+/);
  await expect(scene(page)).toContainText("An invented manuscript");
  expect(
    (await (await page.request.get(url + "api/projects")).json()).length,
  ).toBe(2);
});

test("prompts can be created, edited, reordered, deleted and restored", async ({
  workspace: page,
}) => {
  const open = async () => {
    await button(page, "Settings").click();
    await button(page, "AI").click();
  };
  await open();
  const own = page.getByRole("list", { name: "Your prompts" });
  const names = own.locator(".arrange-name strong");
  const initial = await names.allTextContents();
  expect(initial).toContain("Make funnier");
  await expect(button(page, "Restore defaults")).toHaveCount(0);

  await button(page, "Delete Make funnier").click();
  await expect(names).toHaveCount(initial.length - 1);
  await button(page, "Undo").click();
  await expect(names).toHaveText(initial);
  await expect(button(page, "Restore defaults")).toHaveCount(0);

  const up = button(page, "Move Improve dialogue up");
  await up.click();
  await expect(up).toBeFocused();
  await up.press("Enter");
  expect((await names.allTextContents()).indexOf("Improve dialogue")).toBe(
    initial.indexOf("Improve dialogue") - 2,
  );

  await button(page, "Edit Critique pacing and humor").click();
  await page.getByLabel("Prompt name").fill("Be a harsh editor");
  await button(page, "Save").click();
  await button(page, "New prompt").first().click();
  await page.getByLabel("Prompt name").fill("Quieter");
  await page.getByLabel("Instruction").fill("Make this scene quieter.");
  await page.getByLabel("Also offer it when a chat starts").check();
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  // A half-written prompt is not lost by changing tabs.
  await button(page, "Appearance").click();
  await button(page, "Keep editing").click();
  await button(page, "Add prompt").click();
  await expect(names.last()).toHaveText("Quieter");

  await page.reload();
  await button(page, "Assistant").click();
  const starters = page.locator(".starters");
  await expect(button(page, "Be a harsh editor")).toBeVisible();
  await starters.getByRole("button", { name: "Quieter" }).click();
  await expect(page.getByPlaceholder("Ask about your writing…")).toHaveValue(
    "Make this scene quieter.",
  );
  await starters.getByRole("button", { name: "Edit prompts" }).click();
  await expect(names.last()).toHaveText("Quieter");
  await button(page, "Restore defaults").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Restore defaults" })
    .click();
  await expect(names).toHaveText(initial);
});
test("Codex categories can be renamed, added and deleted", async ({
  workspace: page,
}) => {
  await button(page, "Codex").click();
  await button(page, "New entry").click();
  await page.getByLabel("Name", { exact: true }).fill("Mara");
  await button(page, "Create entry").click();
  await button(page, "Edit categories").click();
  const name = page.getByLabel("Name of Characters");
  await name.fill("Cast");
  await name.press("Enter");
  await expect(button(page, "Cast holds characters")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("New category", { exact: true }).fill("Magic");
  await button(page, "Add category").click();
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);

  // Deleting a category that is in use asks where its entries go.
  await button(page, "Delete Cast").click();
  await page.getByLabel("Move 1 entry to").selectOption("Magic");
  await button(page, "Move and delete").click();
  await expect(page.getByLabel("Name of Cast")).toHaveCount(0);
  await button(page, "Delete Lore").click();
  await expect(page.getByLabel("Name of Lore")).toHaveCount(0);

  await page.locator(".entry-card", { hasText: "Mara" }).click();
  const category = page.getByLabel("Category", { exact: true });
  await expect(category).toHaveValue("Magic");
  await expect(category.locator("option", { hasText: "Lore" })).toHaveCount(0);
  await category.selectOption({ label: "New category…" });
  await page.getByPlaceholder("New category name").fill("Ghosts");
  await page.getByPlaceholder("New category name").press("Enter");
  await expect(category).toHaveValue("Ghosts");
  await page.locator("header .sync").click();
  await expect
    .poll(async () => (await stored(page)).project.entries[0].category)
    .toBe("Ghosts");
});
test("a longer autosave interval waits, and the save button does not", async ({
  workspace: page,
}) => {
  await button(page, "Settings").click();
  await button(page, "Appearance").click();
  await page.getByLabel("Autosave interval").selectOption("30 seconds");
  await button(page, "Manuscript").click();
  await scene(page).click();
  await page.keyboard.type("Held back.");
  await page.waitForTimeout(2500);
  const body = async () => firstScene(await stored(page)).body;
  expect(await body()).not.toContain("Held back.");
  await page.locator("header .sync").click();
  await expect.poll(body).toContain("Held back.");
});
test("proofreading reviews findings in place, fixes them and learns words", async ({
  workspace: page,
}) => {
  // Words from a version that kept them in the browser move to the account.
  await page.evaluate(() => localStorage.setItem("words:owner", "quombly"));
  await page.reload();
  await scene(page).click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(
    "Teh quombly tide met Brannoch. We saw teh boat , and Brannoch waved. He he left.",
  );
  const top = () =>
    scene(page).evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  // Marks and their count appear by themselves, in place of the browser's.
  const open = page.getByRole("button", { name: /^Proofread/ });
  await expect(open).toHaveAccessibleName("Proofread, 6 findings", {
    timeout: 15000,
  });
  await expect(scene(page).locator(".proof-mark")).toHaveCount(6);
  await expect(scene(page).locator(".proof-current")).toHaveCount(0);
  await expect(scene(page)).toHaveAttribute("spellcheck", "false");
  await page.keyboard.press("F7");
  const card = page.getByRole("region", { name: "Proofreading" });
  await expect(card).toContainText("1 of 6");
  await expect(card).toContainText("Teh");
  await expect(scene(page).locator(".proof-mark")).toHaveCount(6);
  await expect(scene(page)).toHaveAttribute("spellcheck", "false");
  expect(await top()).toBe(before);
  const results = await new AxeBuilder({ page })
    .include(".proof-card")
    .analyze();
  expect(results.violations).toEqual([]);

  // One correction for every place, each with its own capitals.
  await card.getByLabel("Change all 2").check();
  await card.getByRole("button", { name: "The", exact: true }).click();
  await expect(scene(page)).toContainText("The quombly tide");
  await expect(scene(page)).toContainText("We saw the boat");
  await expect(card).toContainText("Brannoch");
  // Focus stays in the card, so a review needs only the keyboard.
  await expect
    .poll(() => card.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await card.getByRole("button", { name: "Add to project dictionary" }).click();
  await expect(card).toContainText("boat ,");
  await card.getByRole("button", { name: "boat,", exact: true }).click();
  await expect(scene(page)).toContainText("the boat, and Brannoch waved");
  await expect(card).toContainText("Repeated word");
  await card.getByRole("button", { name: "Ignore" }).click();
  await expect(card).toContainText("Nothing else to review in this scene.");
  await expect
    .poll(async () => (await stored(page)).project.dictionary)
    .toEqual(["Brannoch"]);

  // Clicking a marked word opens that finding, and undo brings text back.
  await card.getByRole("button", { name: "Review 1 ignored" }).click();
  await expect(card).toContainText("1 of 1");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(scene(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" Zzirt sang.");
  await open.click();
  await expect(card).toContainText("of 2");
  await scene(page).getByText("Zzirt").click();
  await expect(card).toContainText("2 of 2");
  await expect(card).toContainText("Zzirt");

  // Opening a review shows its current finding, also in a long scene.
  await page.keyboard.press("F7");
  await expect(card).toHaveCount(0);
  await page.keyboard.press("Control+End");
  for (let i = 0; i < 24; i++) await page.keyboard.press("Enter");
  await expect(scene(page).getByText("Zzirt")).not.toBeInViewport();
  await expect(open).toHaveAccessibleName("Proofread, 2 findings");
  await page.keyboard.press("F7");
  await expect(card).toBeVisible();
  await expect(scene(page).locator(".proof-current")).toBeInViewport();
});
test("a wrong word is marked once the cursor leaves it, and corrected from a menu", async ({
  workspace: page,
}) => {
  const marks = scene(page).locator(".proof-mark");
  const menu = page.getByRole("menu", { name: /^Corrections/ });
  await scene(page).click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("The harbour was quiet. Η Μαρία άνοιξε το παραθυρο");
  // The word being typed stays plain, also after a pause.
  await page.waitForTimeout(3000);
  await expect(marks).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Proofread", exact: true }),
  ).toBeVisible();
  await page.keyboard.type(" ");
  await expect(marks).toHaveText(["παραθυρο"]);
  // Typing goes on while earlier words are checked.
  await page.keyboard.type("και teh boat left. ", { delay: 40 });
  await expect(marks).toHaveText(["παραθυρο", "teh"]);

  // Changing a word hides its mark until the cursor moves to another word.
  await scene(page).getByText("teh", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("Mroe");
  await page.waitForTimeout(400);
  await expect(marks).toHaveCount(2);
  await page.keyboard.press("Home");
  await expect(marks).toHaveText(["παραθυρο", "teh", "Mroe"]);

  await marks.first().click({ button: "right" });
  await expect(menu).toContainText("The accent is missing");
  const results = await new AxeBuilder({ page })
    .include(".proof-menu")
    .analyze();
  expect(results.violations).toEqual([]);
  await menu.getByRole("menuitem", { name: "παράθυρο" }).click();
  await expect(menu).toHaveCount(0);
  await expect(scene(page)).toBeFocused();
  await expect(scene(page)).toContainText("άνοιξε το παράθυρο και");
  await expect(marks).toHaveText(["teh", "Mroe"]);

  // The keyboard reaches the same menu, and Escape returns to the text.
  await marks.first().click({ button: "right" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(scene(page)).toBeFocused();
  await marks.last().click({ button: "right" });
  await menu
    .getByRole("menuitem", { name: "Add to project dictionary" })
    .click();
  await expect(marks).toHaveText(["teh"]);
  await expect
    .poll(async () => (await stored(page)).project.dictionary)
    .toEqual(["Mroe"]);
  await marks.first().click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Review this scene" }).click();
  await expect(
    page.getByRole("region", { name: "Proofreading" }),
  ).toContainText("1 of 1");
  await page.keyboard.press("Escape");

  // Without marks, the browser checks spelling itself.
  await button(page, "Settings").click();
  await button(page, "Appearance").click();
  await page.getByLabel("Mark mistakes while I write").uncheck();
  await button(page, "Manuscript").click();
  await expect(scene(page)).toHaveAttribute("spellcheck", "true");
  await expect(marks).toHaveCount(0);
});
test("proofreading recognises Greek and checks the languages a writer picks", async ({
  workspace: page,
}) => {
  await scene(page).click();
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(
    "Η θαλασα ηταν ήρεμη. Ο Πέτρος κοίταξε τη βάρκα και χαμογέλασε.",
  );
  await page.keyboard.press("F7");
  const card = page.getByRole("region", { name: "Proofreading" });
  await expect(card).toContainText("1 of 2");
  await expect(card).toContainText("Spelling · Greek");
  await card.getByRole("button", { name: "θάλασσα", exact: true }).click();
  await expect(card).toContainText("The accent is missing");
  await card.getByRole("button", { name: "ήταν", exact: true }).click();
  await expect(scene(page)).toContainText("Η θάλασσα ήταν ήρεμη.");
  await expect(card).toContainText("Checked in Greek.");

  // Another language leaves the Greek text alone, and Automatic comes back.
  await card.getByRole("button", { name: "Options…" }).click();
  const picker = page.getByRole("group", { name: "Proofreading languages" });
  const choice = (name: string) =>
    picker.getByRole("button", { name, exact: true });
  await expect(choice("Automatic")).toHaveAttribute("aria-pressed", "true");
  await choice("French").click();
  await choice("English").click();
  await expect(choice("Automatic")).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(async () => (await stored(page)).project.proofLanguages)
    .toEqual(["en", "fr"]);
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Checked in English and French.");
  await card.getByRole("button", { name: "Options…" }).click();
  await choice("Automatic").click();
  await expect(choice("French")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Checked in Greek.");
});
test("project and general dictionaries can be edited in Settings", async ({
  workspace: page,
}) => {
  await button(page, "Settings").click();
  await button(page, "Appearance").click();
  const list = (name: string) => page.getByRole("list", { name, exact: true });
  const add = async (name: string, words: string) => {
    await page.getByLabel("Add words to the " + name).fill(words);
    await page.keyboard.press("Enter");
  };
  await add("project dictionary", "Brannoch, Ael-Thar");
  await expect(list("Project dictionary").getByRole("listitem")).toHaveCount(2);
  await add("general dictionary", "quombly zorp");
  await expect(list("General dictionary").getByRole("listitem")).toHaveCount(2);
  await page.getByLabel("Edit quombly").fill("quombling");
  await page.keyboard.press("Enter");
  await button(page, "Remove Brannoch").click();
  await expect(page.getByLabel("Edit Brannoch")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("Edit Brannoch")).toBeVisible();
  await button(page, "Remove zorp").click();
  await expect
    .poll(async () => (await stored(page)).project.dictionary)
    .toEqual(["Ael-Thar", "Brannoch"]);
  await page.reload();
  await expect(page.getByLabel("Edit quombling")).toBeVisible();
  await expect(page.getByLabel("Edit zorp")).toHaveCount(0);
});
test("million-word screenplay accepts keyboard edits, keeps cues and saves on reload", async ({
  workspace: page,
}) => {
  test.setTimeout(120000);
  const response = await page.evaluate(async () => {
    const headers = { "Content-Type": "application/json", "X-Writer": "1" };
    const { project, rev } = await (await fetch("/api/project")).json();
    const chapter = project.acts[0].chapters[0],
      source = chapter.scenes[0];
    chapter.scenes = Array.from({ length: 500 }, (_, i) => ({
      ...source,
      id: i ? crypto.randomUUID() : source.id,
      title: "Scene " + (i + 1),
      html: true,
      body:
        "<p>MARA</p><p>" +
        "The lighthouse beam swept past. ".repeat(400) +
        "</p>",
    }));
    const saved = await fetch("/api/project", {
      headers,
      method: "PUT",
      body: JSON.stringify({ project, rev }),
    });
    const pref = await fetch("/api/writing-tools", {
      headers,
      method: "PUT",
      body: JSON.stringify({ scope: "project", preset: "screen" }),
    });
    return [saved.status, pref.status];
  });
  expect(response).toEqual([200, 200]);
  await page.reload();
  await expect(scene(page)).toBeVisible({ timeout: 30000 });
  await expect(
    scene(page).locator('[data-cue="dialogue"]').first(),
  ).toBeVisible();
  await scene(page).focus();
  await page.keyboard.press("Control+End");
  const t = Date.now();
  await page.keyboard.type("In the distance.");
  await expect(scene(page)).toContainText("In the distance.");
  console.log("Screenplay keyboard edit (ms)", Date.now() - t);
  await expect
    .poll(
      async () =>
        await page.evaluate(async () => {
          const { project } = await (await fetch("/api/project")).json();
          return project.acts[0].chapters[0].scenes.some(
            (s: { body: string }) => s.body.includes("In the distance."),
          );
        }),
      { timeout: 30000, intervals: [1200, 2000] },
    )
    .toBe(true);
  await page.reload();
  await expect(scene(page)).toContainText("In the distance.", {
    timeout: 30000,
  });
});
