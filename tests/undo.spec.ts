import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import {
  button,
  change,
  outlineOf,
  stored,
  test,
  text,
  url,
  password,
} from "./writer";

/** In the notice. The editor has an Undo button too. */
const undo = (page: Page) => page.locator(".toast-undo").last();
const start = "Dusk,Dawn / Noon | Night";

// WebKit doesn't show requests to page.route once a service worker answers.
test.use({ serviceWorkers: "block" });

test("moves in the outline and on the board can be undone", async ({
  writer: page,
}) => {
  const outline = page.locator("#outline-pane");
  const row = (name: string) =>
    outline.getByRole("button", { name, exact: true });
  // A scene goes to the chapter it is dropped on.
  await row("Dusk").dragTo(row("Chapter 2: The Quay"));
  await expect(page.locator(".toast")).toContainText(
    "Moved “Dusk” to Chapter 2",
  );
  await expect.poll(() => outlineOf(page)).toBe("Dawn / Noon,Dusk | Night");
  await undo(page).click();
  await expect.poll(() => outlineOf(page)).toBe(start);

  // A chapter goes to another act.
  await row("Chapter 2: The Quay").dragTo(row("Act 2 — Back"));
  await expect.poll(() => outlineOf(page)).toBe("Dusk,Dawn | Night / Noon");
  await undo(page).click();
  await expect.poll(() => outlineOf(page)).toBe(start);

  await button(page, "Board").click();
  const card = page.locator(".column section").filter({ hasText: "1.1 Dusk" });
  await card.getByText("Scene details").click();
  await card
    .getByLabel("Move to chapter")
    .selectOption({ label: "3 The Bell" });
  await expect.poll(() => outlineOf(page)).toBe("Dawn / Noon | Night,Dusk");
  await undo(page).click();
  await expect.poll(() => outlineOf(page)).toBe(start);
});

test("moves in the hierarchy can be undone and say why they fail", async ({
  writer: page,
}) => {
  const parent = async (id: string) =>
    (await stored(page)).project.entries.find((e) => e.id === id)?.parent;
  await button(page, "World").click();
  await button(page, "Relationships").click();
  await button(page, "Hierarchy").click();
  const quay = page.getByLabel("Place North Quay inside");
  await quay.selectOption({ label: "Inside Harbour Town" });
  await expect.poll(() => parent("quay")).toBe("town");
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Moved “North Quay” inside “Harbour Town”");
  // A town can't be inside its own quay.
  await page
    .locator(".hier-row")
    .filter({ has: page.getByLabel("Place Harbour Town inside") })
    .dragTo(
      page
        .locator(".hier-row")
        .filter({ has: page.getByLabel("Place North Quay inside") }),
    );
  await expect(toast.last()).toContainText("is inside “Harbour Town”");
  await undo(page).click();
  await expect.poll(() => parent("quay")).toBe(undefined);
});

test("a message waits while someone reads it and stays within reach", async ({
  writer: page,
}) => {
  await page.clock.install();
  await button(page, "Board").click();
  const card = page.locator(".column section").filter({ hasText: "1.1 Dusk" });
  await card.getByText("Scene details").click();
  const move = (label: string) =>
    page
      .locator(".column section")
      .filter({ hasText: "Dusk" })
      .getByLabel("Move to chapter")
      .selectOption({ label });
  const toast = page.locator(".toast");
  await move("2 The Quay");
  await expect(toast).toHaveCount(1);
  await page.clock.runFor(9000);
  await expect(toast).toHaveCount(1);
  await toast.hover();
  await page.clock.runFor(60000);
  await expect(toast).toHaveCount(1);
  await page.mouse.move(5, 5);
  await undo(page).focus();
  await page.clock.runFor(60000);
  await expect(toast).toHaveCount(1);
  await page.locator("#work-area").focus();
  await page.clock.runFor(12000);
  await expect(toast).toHaveCount(0);

  // The change can still be taken back, from the keyboard alone.
  await page.keyboard.press("F8");
  const list = page.getByRole("dialog", { name: "Recent messages" });
  await expect(list).toContainText("Moved “Dusk” to Chapter 2");
  expect(
    (await new AxeBuilder({ page }).include("dialog.ask").analyze()).violations,
  ).toEqual([]);
  await expect(
    list.getByRole("button", { name: "Undo: Moved “Dusk” to Chapter 2" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(page.locator("#work-area")).toBeFocused();
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return outlineOf(page);
    })
    .toBe(start);
  await page.keyboard.press("F8");
  await expect(list).toContainText("Moved “Dusk”");
  await expect(list.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
});

test("Undo returns the focus to the text", async ({ writer: page }) => {
  await page
    .locator("#outline-pane")
    .getByRole("button", { name: "Dawn", exact: true })
    .dragTo(
      page
        .locator("#outline-pane")
        .getByRole("button", { name: "Dusk", exact: true }),
    );
  await text(page).click();
  await undo(page).click();
  await expect(text(page)).toBeFocused();
});

test("questions about losing something start on Cancel", async ({
  writer: page,
}) => {
  await button(page, "Codex").click();
  await button(page, "New entry").click();
  await page.getByLabel("Name", { exact: true }).fill("Esther");
  await button(page, "Board").click();
  const ask = page.locator("dialog.ask");
  await expect(ask).toContainText("Discard this draft?");
  await expect(ask.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Esther");
});

test("a name that is taken is reported, not refused", async ({
  writer: page,
}) => {
  await button(page, "Codex").click();
  await button(page, "New entry").click();
  await page.getByLabel("Name", { exact: true }).fill("mara vale");
  await expect(
    page.getByText("There is already an entry named “Mara Vale”"),
  ).toBeVisible();
  await button(page, "Create entry").click();
  await expect(
    page.getByRole("article", { name: "Codex entry mara vale" }),
  ).toContainText("There is already an entry named “Mara Vale”");
});

test("events follow a changed date after others were moved by hand", async ({
  writer: page,
}) => {
  await change(page, (p) => {
    p.events = ["Storm", "Calm", "Fog"].map((title, i) => ({
      id: title,
      title,
      when: "Day " + (i + 1),
      scene: "",
      body: "",
      order: [1, 0, 2][i],
    }));
  });
  await page.reload();
  await button(page, "World").click();
  const lanes = page.locator(".lane-event");
  await expect(lanes).toHaveText(["Calm", "Storm", "Fog"]);
  await lanes.first().click();
  await page.getByLabel("Story date or day").fill("Day 9");
  await expect(lanes).toHaveText(["Storm", "Fog", "Calm"]);
  await button(page, "Move earlier").click();
  await expect(lanes).toHaveText(["Storm", "Calm", "Fog"]);
  await button(page, "Sort by date").click();
  await expect(lanes).toHaveText(["Storm", "Fog", "Calm"]);
  await expect(button(page, "Sort by date")).toHaveCount(0);
  await undo(page).click();
  await expect(lanes).toHaveText(["Storm", "Calm", "Fog"]);
});

test("a failed sign-out and a refused account say so", async ({
  writer: page,
}) => {
  await button(page, "Settings").click();
  await page.route("**/api/logout*", (r) =>
    r.fulfill({ status: 500, json: { error: "The disk is full." } }),
  );
  await button(page, "Sign out").click();
  await expect(page.getByRole("alert")).toHaveText(
    "Couldn’t sign out. The disk is full.",
  );
  await expect(button(page, "Sign out")).toBeEnabled();

  await button(page, "Team").click();
  await page.getByText("Add an account yourself", { exact: true }).click();
  const form = page
    .locator("details", { hasText: "Add an account yourself" })
    .locator("form");
  await page.route("**/api/accounts*", (r) =>
    r.request().method() === "POST"
      ? r.fulfill({ status: 409, json: { error: "That name is taken." } })
      : r.continue(),
  );
  await form.getByLabel("Username").fill("esther");
  await form.getByLabel(/^Password/).fill("a long enough password");
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("That name is taken.")).toBeVisible();
  await expect(form.getByLabel("Username")).toHaveValue("esther");
  await page.unroute("**/api/accounts*");
  await form.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByLabel(/^esther · /).first()).toBeVisible();
  await expect(form.getByLabel("Username")).toHaveValue("");
});

test("offline set-up shows the real reason and can be tried again", async ({
  browser,
  server: _,
}) => {
  const context = await browser.newContext({ serviceWorkers: "allow" });
  const page = await context.newPage();
  await page.addInitScript(() => {
    if (!navigator.serviceWorker) return;
    const register = navigator.serviceWorker.register.bind(
      navigator.serviceWorker,
    );
    navigator.serviceWorker.register = (path, options) =>
      localStorage.getItem("sw-works")
        ? register(path, options)
        : Promise.reject(Error("The certificate is not trusted."));
  });
  await page.goto(url);
  await page.getByLabel("Workspace password").fill(password);
  await button(page, "Sign in").click();
  await button(page, "Writing and games", false).click();
  await expect(text(page)).toBeVisible();
  await button(page, "Settings").click();
  await button(page, "Project").click();
  await page.getByText("Offline writing", { exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The certificate is not trusted.");
  await page.evaluate(() => localStorage.setItem("sw-works", "1"));
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toHaveCount(0);
  await page.getByLabel("Offline passphrase").fill("a long passphrase");
  await button(page, "Enable offline writing").click();
  await expect(page.getByText(/enabled in this tab/)).toBeVisible();
  await context.close();
});
