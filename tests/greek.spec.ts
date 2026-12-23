import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { Project } from "../shared/model.ts";
import { pseudo } from "../src/pseudo.ts";
import { settingsNavigation } from "../src/settingItems.ts";
import { expect, test, type Desk } from "./desk";

// The interface in another language: people can work in it, what they save is
// the same as in English, and the longer words have room.

const greek: Record<string, string> = JSON.parse(
  readFileSync(new URL("../src/locales/el.json", import.meta.url), "utf8"),
);
const headers = { "X-Writer": "1" };
/** Finds a name in both languages, so the same steps work in each. */
function either(text: string, values: Record<string, string | number> = {}) {
  const fill = (x: string) =>
    x
      .replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]))
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(${fill(text)}|${fill(greek[text] ?? text)})$`);
}
const go = async ({ page, url }: Desk, route: string) => {
  // The address of a page also opens it while the workspace is running.
  await page.goto(`${url}#/main/${route}`);
};
/** After loading: waits until the workspace follows its address. */
const listens = (desk: Desk) =>
  expect(async () => {
    const name = () => desk.page.locator("main").getAttribute("aria-label");
    await go(desk, "board");
    const board = await name();
    await go(desk, "projects");
    await expect.poll(name, { timeout: 1000 }).not.toBe(board);
  }).toPass({ timeout: 30_000 });
const speak = async (desk: Desk, language: string) => {
  const { page, url } = desk;
  const answer = await page.request.put(url + "api/language", {
    headers,
    data: { language },
  });
  expect(answer.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  await listens(desk);
};

test("someone chooses Greek, signs out and in, and goes back to English", async ({
  desk,
}) => {
  const { page } = desk;
  await go(desk, "settings/appearance");
  await page.getByLabel("Interface language").selectOption("el");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "el");
  await expect(html).toHaveAttribute("dir", "ltr");
  const heading = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  await expect(heading("Εμφάνιση")).toBeVisible();
  await page.reload();
  await expect(heading("Εμφάνιση")).toBeVisible();
  // The manuscript keeps a language of its own.
  await go(desk, "manuscript");
  await expect(
    page.getByRole("textbox", { name: greek["Scene text"], exact: true }),
  ).not.toHaveAttribute("lang", "el");

  await go(desk, "settings/account");
  await page.getByRole("button", { name: "Αποσύνδεση", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Σύνδεση", exact: true }),
  ).toBeVisible();
  // The answer of the server is English. The browser knows its translation.
  await page.getByLabel("Κωδικός πρόσβασης χώρου εργασίας").fill("wrong");
  await page.getByRole("button", { name: "Σύνδεση", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    greek["Check your username and password."],
  );

  // The account remembers it too, for a browser that never saw the choice.
  await page.evaluate(() => localStorage.removeItem("interface-language"));
  await page.request.post(desk.url + "api/login", {
    headers,
    data: { password: desk.password },
  });
  await page.reload();
  await expect(html).toHaveAttribute("lang", "el");
  await listens(desk);
  await go(desk, "settings/appearance");
  await page.getByLabel("Γλώσσα περιβάλλοντος").selectOption("en");
  await expect(heading("Appearance")).toBeVisible();
  await expect(html).toHaveAttribute("lang", "en");
});

/** Some of everything that saves a value which the interface translates. */
async function work(desk: Desk) {
  const { page } = desk;
  // Every card is in sight: nothing can be dropped where the page must scroll.
  await page.setViewportSize({ width: 1536, height: 1600 });
  const button = (name: string, values?: Record<string, string | number>) =>
    page.getByRole("button", { name: either(name, values) });
  await go(desk, "codex");
  await button("New entry").click();
  const form = page.locator("form", { has: button("Create entry") });
  await form.getByRole("textbox", { name: either("Name") }).fill("Old pier");
  await form
    .getByRole("combobox", { name: either("Category") })
    .selectOption("Locations");
  await button("Create entry").click();
  await expect(form).toBeHidden();

  await go(desk, "board/chapters");
  const cards = page.locator(".board section");
  await expect(cards).toHaveCount(2);
  await button("New scene").click();
  await expect(cards).toHaveCount(3);
  const status = cards.nth(1).getByLabel(either("Status"));
  await status.selectOption("Complete");
  await expect(status).toHaveValue("Complete");
  await cards
    .nth(2)
    .getByRole("button", { name: either("Add summary") })
    .click();
  await page
    .getByRole("textbox", { name: either("Scene summary") })
    .fill("Fog");
  await button("Done").click();
  // The second scene goes before the first one.
  await cards.nth(1).dragTo(cards.nth(0));
  await expect(cards.nth(0).getByLabel(either("Status"))).toHaveValue(
    "Complete",
  );

  await go(desk, "board/corkboard");
  const grip = page
    .locator(".cork section")
    .first()
    .getByRole("button")
    .first();
  await grip.press("ArrowRight");
  await grip.press("Shift+ArrowDown");

  await go(desk, "board/threads");
  await page
    .getByRole("textbox", { name: either("New thread name") })
    .fill("The heir");
  // Which scene is open depends on what the browser remembers.
  await page
    .getByRole("combobox", { name: either("Starts in scene") })
    .selectOption({ index: 0 });
  await button("Add thread").click();
  await expect(page.locator(".thread-scenes .chip")).toHaveCount(1);

  await go(desk, "settings/project");
  await page.locator('[data-setting="language"] select').selectOption("fr");
  await go(desk, "manuscript");
  await button("Add to outline").first().click();
  const dialog = page.getByRole("dialog");
  await button("Chapter in Act {n}", { n: 1 }).click();
  await dialog.getByRole("textbox", { name: either("Title") }).fill("Harbour");
  await dialog.getByRole("button", { name: either("Move up") }).click();
  await dialog.getByRole("button", { name: either("Done") }).click();
  await button("Add to outline").first().click();
  await button("Act at the end").click();
  await dialog.getByRole("button", { name: either("Move to trash") }).click();
  await expect(dialog).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const [kind, title] of [
    ["Character", "Maria"],
    ["Dialogue", "At the pier"],
  ]) {
    await page.locator(".quick-add").click();
    await button(kind).click();
    await dialog.locator("input").fill(title);
    await dialog.locator("textarea").fill("Who is there?");
    await dialog.locator("button.primary").click();
    await expect(dialog).toBeHidden();
  }
  await expect(button("Saved")).toBeVisible();
}
/** A project without what differs each time: ids and moments. */
function plain(project: Project) {
  const ids = new Map<string, number>();
  return JSON.parse(
    JSON.stringify(project)
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
        if (!ids.has(id)) ids.set(id, ids.size);
        return "id " + ids.get(id);
      })
      .replace(/\b1\d{12}\b/g, "0")
      .replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, '"then"'),
  );
}
test("work in Greek saves the same project as in English", async ({ desk }) => {
  const given = [
    { title: "Arrival", html: true, body: "<p>Rain.</p>" },
    { title: "Search", html: true, body: "<p>Lamp.</p>" },
  ];
  const before = await desk.project();
  const results = [];
  for (const language of ["en", "el"]) {
    await desk.edit((p) => {
      for (const key of Object.keys(p)) delete (p as any)[key];
      Object.assign(p, structuredClone(before));
    });
    await desk.scenes(...given);
    await speak(desk, language);
    await work(desk);
    results.push(plain(await desk.project()));
  }
  expect(results[0].trash[0].kind).toBe("Act");
  expect(results[1]).toEqual(results[0]);
  expect(JSON.stringify(results[1])).not.toMatch(/\p{Script=Greek}/u);
});

test("search opens each setting in Greek", async ({ desk }) => {
  const { page } = desk;
  await speak(desk, "el");
  const missing: string[] = [];
  for (const { key, label } of settingsNavigation(true, false).items) {
    await page.keyboard.press("Control+k");
    const search = page.locator(".palette input");
    await search.fill(greek[label]);
    const option = page
      .getByRole("group", { name: "Ρυθμίσεις", exact: true })
      .getByRole("option")
      .filter({ hasText: greek[label] })
      .first();
    if (!(await option.isVisible())) {
      missing.push(key);
      await page.keyboard.press("Escape");
      continue;
    }
    await option.click();
    await expect(page.locator(`[data-setting="${key}"]`)).toBeInViewport();
  }
  expect(missing).toEqual([]);
});

/** What doesn't fit where it stands. */
const cut = (page: Page, where: string) =>
  page
    .locator(where)
    .evaluateAll((all) =>
      all
        .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1)
        .map((x) => x.textContent),
    );
test("Greek words fit on a phone, a tablet and a computer", async ({
  desk,
}) => {
  const { page } = desk;
  await speak(desk, "el");
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of [
      "board/threads",
      "review",
      "settings/account",
      "settings/appearance",
      "settings/project",
      "settings/ai",
      "settings/workspace",
    ]) {
      await go(desk, route);
      await expect(page.locator("main")).toBeVisible();
      await page.locator("main button").first().waitFor();
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      expect(wide, `${route} at ${width}`).toBeLessThanOrEqual(0);
    }
    if (width > 940) {
      expect(await cut(page, ".sidebar nav button span")).toEqual([]);
      expect(await cut(page, ".settings-page nav button")).toEqual([]);
    } else {
      expect(await cut(page, ".thumb-nav button *")).toEqual([]);
      // The tab of the open view is in sight, though the row can scroll.
      await go(desk, "board/threads");
      await expect(
        page.getByRole("button", { name: greek.Threads, exact: true }),
      ).toBeInViewport({ ratio: 1 });
    }
    await page.keyboard.press("Control+k");
    await page.locator(".palette input").fill(greek["Password and devices"]);
    await expect(page.locator(".palette [role=option]").first()).toBeVisible();
    expect(await cut(page, ".palette [role=option] span")).toEqual([]);
    expect(await cut(page, ".palette footer")).toEqual([]);
    await page.keyboard.press("Escape");
  }
});

test("the settings of the desktop app are Greek and fit", async ({ desk }) => {
  const { page } = desk;
  await page.setViewportSize({ width: 390, height: 844 });
  // What packaging/standalone/preload.cjs offers, as far as this page asks.
  await page.addInitScript(() => {
    const settings = {
      folder: "/home/me/backups",
      schedule: "daily",
      keep: 7,
      lock: true,
      system: true,
      startup: "last",
    };
    Object.assign(window, {
      orchard: {
        settings: async () => settings,
        location: async () => "/home/me/ScriptOrchard",
        updates: async () => ({
          current: "1.0.0",
          files: [],
          automatic: true,
          problem: "Download failed.",
        }),
        drafts: async () => [],
        visit: async () => [],
        importFile: async () => null,
        journal: async () => undefined,
        listen: () => () => {},
      },
    });
  });
  await speak(desk, "el");
  const heads = page.locator(".settings-head h3");
  for (const [section, title] of [
    ["account", "Desktop updates"],
    ["workspace", "Automatic backups"],
  ]) {
    await go(desk, "settings/" + section);
    await expect(heads.filter({ hasText: greek[title] })).toBeVisible();
    if (section === "account")
      await expect(page.getByRole("alert")).toHaveText("Η λήψη απέτυχε.");
    // Words stay whole beside a button.
    const broken = await heads.evaluateAll((all) =>
      (all as HTMLElement[])
        .filter((x) => {
          const { width } = x.getBoundingClientRect();
          x.style.flex = "0 0 min-content";
          x.style.overflowWrap = "normal";
          return x.getBoundingClientRect().width > width + 1;
        })
        .map((x) => x.textContent),
    );
    expect(broken).toEqual([]);
  }
});

test.describe("from right to left", () => {
  // The service worker would answer for the file that this test replaces.
  test.use({ serviceWorkers: "block" });
  test("the workspace turns around, and every name went through t()", async ({
    desk,
  }) => {
    const { page } = desk;
    await desk.scenes({ title: "Arrival" }, { title: "Search" });
    // No such language is translated yet. This one shows what went through t().
    await page.context().route(/\/assets\/el-[^/]*\.js/, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: "export default " + JSON.stringify(pseudo(greek)),
      }),
    );
    await page.addInitScript(() => {
      const turn = () => {
        if (document.documentElement && document.documentElement.dir !== "rtl")
          document.documentElement.dir = "rtl";
      };
      new MutationObserver(turn).observe(document, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    });
    await speak(desk, "el");
    const names = page.locator(
      ".sidebar nav button, .sidebar .settings button, header button.primary",
    );
    await expect(names.first()).toContainText("⟦");
    for (const name of await names.allTextContents())
      expect(name).toMatch(/⟦|^$/);
    const place = async (where: string) =>
      (await page.locator(where).first().boundingBox())!;
    expect((await place(".sidebar")).x).toBeGreaterThan(1000);

    // The cards keep their order and their places, and start where they are seen.
    await go(desk, "board/corkboard");
    const cards = page.locator(".cork section");
    await expect(cards.first()).toBeInViewport();
    const [first, second] = [
      await cards.nth(0).boundingBox(),
      await cards.nth(1).boundingBox(),
    ];
    expect(first!.x).toBeLessThan(second!.x);

    // Every dialog has a name in the language.
    await page.locator("button.project").click();
    await expect(page.getByRole("dialog").getByRole("heading")).toContainText(
      "⟦",
    );
  });
});
