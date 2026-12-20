import { readFileSync } from "node:fs";
import { chooseWritingAndGames } from "./onboarding";
import { test as base, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = "http://127.0.0.1:31951/";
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
        PORT: "31951",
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
  await expect(page.getByLabel(/Manuscript · Ctrl/)).toHaveValue("");
  await expect(page.getByLabel(/Open review · Ctrl/)).toHaveValue("m");
});

test("a failed backup status refresh cannot mask a completed restore", async ({
  workspace: page,
  ownerPassword,
}) => {
  await scene(page).fill("Original draft");
  await page.keyboard.press("Control+s");
  await expect
    .poll(async () => firstScene(await stored(page)).body)
    .toContain("Original draft");
  await page.route("**/api/backup-health*", (r) => r.fulfill({ status: 429 }));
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
  await expect(page.getByLabel("Owner password", { exact: true })).toHaveValue(
    "",
  );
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

  const warning = page.getByRole("alert");
  await expect(warning).toContainText("changed in the same place");
  await expect(scene(page)).toHaveText("The tide went out.");
  expect(firstScene(await stored(page)).body).toContain(
    "The tide never came. Nobody minded.",
  );
  await warning.getByRole("button", { name: "Use latest" }).click();
  await button(page, "Discard my draft").click();
  await expect(warning).toHaveCount(0);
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
  await scene(page).fill("Third.");
  const warning = page.getByRole("alert");
  await expect(warning).toContainText("restored to an earlier version");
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
  await expect(page.getByText("Welcome back", { exact: true })).toBeVisible();
  await press("Start a project");
  await page.locator("#template-picker").selectOption("screenplay");
  await press("Next · Project details");
  await expect(page.getByPlaceholder("New project title")).toBeFocused();
  await page.getByPlaceholder("New project title").fill("After the rain");
  await press("Create project");
  await expect(scene(page)).toContainText("INT. LOCATION");
  await expect(page.getByLabel("Screenplay cue")).toBeAttached();
  await expect(
    page.getByRole("button", { name: "Game", exact: true }),
  ).toHaveCount(0);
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
