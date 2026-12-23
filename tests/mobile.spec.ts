import { freePorts } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [port] = await freePorts(1);
test.use({ hasTouch: true });
test("selection stays fixed and mobile writing works", async ({
  page,
  browserName,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-mobile-")),
    password = crypto.randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SEED_PATH: "",
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await once(server.stdout, "data");
    const url = `http://127.0.0.1:${port}/`;
    await page.goto(url);
    await expect(page).toHaveURL(url);
    await expect(page).toHaveTitle("Script Orchard");
    await page.getByLabel("Workspace password").fill(password);
    await b("Sign in").click();
    await chooseWritingAndGames(page);
    const editor = page.getByRole("textbox", { name: "Scene text" });
    await editor.fill("One quiet morning");
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      await editor.click();
      await editor.press("End");
      const y = () => editor.evaluate((e) => e.getBoundingClientRect().top);
      if (width > 1000 && process.env.QA_SHOTS)
        await page.screenshot({ path: join(process.env.QA_SHOTS, "wide.png") });
      const top = await y();
      await editor.press("Shift+ArrowLeft");
      await expect(b("Edit selection")).toBeVisible();
      expect(await y()).toBeCloseTo(top, 0);
      await editor.press("ArrowRight");
    }
    const snap = async (name: string) => {
      if (process.env.QA_SHOTS)
        await page.screenshot({
          path: join(process.env.QA_SHOTS, name + ".png"),
        });
    };
    await expect(b("Board")).toBeVisible();
    await snap("phone");
    await expect(page.locator(".thumb-nav")).toBeVisible();
    expect(
      (await page.locator(".thumb-nav").boundingBox())!.height,
    ).toBeLessThan(95);
    await b("Board").click();
    await b("Add summary").click();
    const summary = page.getByPlaceholder("Scene summary");
    await summary.fill("A letter is delivered on the last ferry. ".repeat(9));
    await summary.evaluate((el) => (el.style.height = "213px"));
    await b("Done").click();
    await expect(summary).toHaveCount(0);
    await b("Show more").click();
    await page.getByText("Scene details", { exact: true }).click();
    await expect(b("Saved")).toBeVisible();
    await page.reload();
    await b("Board").click();
    await expect(b("Show less")).toBeVisible();
    await expect(page.locator("details[data-remember]")).toHaveAttribute(
      "open",
      "",
    );
    await snap("board");
    await b("Edit summary").click();
    await expect(summary).toHaveCSS("height", "213px");
    await b("Done").click();
    await b("Show less").click();
    await b("Capture").click();
    await page
      .getByPlaceholder("Write it down…")
      .fill("The tide hides the key");
    await b("Save to Snippets").click();
    await expect(b("Saved")).toBeVisible();
    await b("More").click();
    await snap("more");
    await expect(b("Install Script Orchard")).toBeVisible();
    await b("Read manuscript").click();
    // Following the theme, the text stands on the colour of the window.
    await expect(page.locator(".reader")).toHaveCSS(
      "background-color",
      await page
        .getByRole("dialog")
        .evaluate((window) => getComputedStyle(window).backgroundColor),
    );
    await page.getByLabel("Reading background").selectOption("Paper");
    await b("Larger reading text").click();
    await snap("read");
    await page.getByTitle("Close", { exact: true }).click();
    await b("Write").click();
    await expect(editor).toContainText("One quiet morning");
    await expect(page.locator("vite-error-overlay")).toHaveCount(0);
    await b("Codex").click();
    for (const [name, category, aliases] of [
      ["Mira Vale", "Characters", "Scout, Captain"],
      ["Moon Cove", "Locations", "Harbour"],
    ]) {
      await b("New entry").click();
      await page.getByLabel("Name", { exact: true }).fill(name);
      await page.getByLabel("Category", { exact: true }).selectOption(category);
      await page.getByLabel("Aliases, comma separated").fill(aliases);
      await b("Create entry").click();
      await b("All entries").click();
    }
    await b("Write").click();
    const picker = page.getByRole("listbox", { name: "Codex suggestions" });
    await editor.click();
    await editor.press("End");
    await page.keyboard.insertText(" a@mir");
    await expect(picker).toHaveCount(0);
    await page.keyboard.insertText(" @");
    await expect(picker).toBeVisible();
    await editor.press("Escape");
    await expect(picker).toHaveCount(0);
    await page.keyboard.insertText(" ");
    await expect(picker).toHaveCount(0);
    await page.keyboard.type("@m");
    await expect(picker.getByRole("option")).toHaveCount(2);
    await snap("mentions");
    await editor.press("ArrowDown");
    await editor.press("Enter");
    await expect(editor.locator("[data-codex]")).toHaveText("Moon Cove");
    await editor.press("Control+z");
    await expect(editor).toContainText("@m");
    await editor.press("Control+y");
    await expect(editor.locator("[data-codex]")).toHaveText("Moon Cove");
    await page.keyboard.insertText(" and @sCo");
    await expect(picker).toContainText("Scout");
    await picker.getByRole("option").tap();
    await expect(picker).toHaveCount(0);
    await page.keyboard.insertText(" arrived.");
    await expect(editor).toHaveText(
      "One quiet morning a@mir @ Moon Cove and Mira Vale arrived.",
    );
    // A tap on a marked word offers corrections and keeps the keyboard open.
    await page.keyboard.insertText(" Teh ");
    await editor.locator(".proof-mark").tap();
    const corrections = page.getByRole("menu", { name: /^Corrections/ });
    await expect(corrections).toBeVisible();
    await expect(editor).toBeFocused();
    await corrections.getByRole("menuitem", { name: "The", exact: true }).tap();
    await expect(corrections).toHaveCount(0);
    await expect(editor).toContainText("arrived. The");
    await expect(editor).toBeFocused();
    await expect(editor.locator("[data-codex]")).toHaveText([
      "Moon Cove",
      "Mira Vale",
    ]);
    await expect(b("Saved")).toBeVisible();
    await page.reload();
    await expect(editor.locator("[data-codex]")).toHaveText([
      "Moon Cove",
      "Mira Vale",
    ]);
    await editor.locator("[data-codex]").last().click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
      "Mira Vale",
    );
    await b("Done").click();
    if (browserName === "chromium") {
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      // Closing a dialog on a phone goes one step back in the history. That
      // cancels a reload started before it finishes.
      await page.waitForFunction(() => history.state?.overlay === undefined);
      await page.reload();
      await expect(editor).toBeVisible();
      await page.evaluate(() => {
        const form = document.createElement("form");
        form.action = "/share";
        form.method = "post";
        form.enctype = "multipart/form-data";
        const text = document.createElement("input");
        text.name = "text";
        text.value = "A shared idea & an ending";
        form.append(text);
        document.body.append(form);
        form.submit();
      });
      await expect(page.getByPlaceholder("Write it down…")).toHaveValue(
        "A shared idea & an ending",
      );
      // The capture text leaves the address once the workspace reads it.
      await expect(page).not.toHaveURL(/capture/);
      await b("Character").click();
      await page.getByLabel("Character name").fill("Nell");
      await b("Save to Codex").click();
      await b("Codex").click();
      await expect(page.getByText("Nell", { exact: true })).toBeVisible();
      await b("More").click();
      await b("Game").click();
      await b("New dialogue").click();
      await b("Line details").click();
      const speaker = page.getByLabel("Speaker", { exact: true }),
        line = page.getByLabel("Spoken line", { exact: true });
      await speaker.fill("Ne");
      await page.getByRole("option", { name: "Nell", exact: true }).click();
      await expect(speaker).toHaveValue("Nell");
      await line.fill("Did you bring the key?");
      await b("Add next line").click();
      await speaker.fill("Ivo");
      await line.fill("Which one?");
      await b("Add next line").click();
      await expect(speaker).toHaveValue("Nell");
      await line.fill("The one from the harbour.");
      await snap("turns");
      await b("Close line details").click();
      await b("Play from start").click();
      await expect(
        page.getByText("Did you bring the key?", { exact: true }).first(),
      ).toBeVisible();
      await b("Continue").click();
      await expect(
        page.getByText("Which one?", { exact: true }).first(),
      ).toBeVisible();
      await b("Continue").click();
      await expect(
        page.getByText("The one from the harbour.", { exact: true }).first(),
      ).toBeVisible();
      await expect(page.getByText("End of dialogue").first()).toBeVisible();
    }
    expect(errors).toEqual([]);
  } finally {
    server.kill();
    await once(server, "exit");
    rmSync(dir, { recursive: true, force: true });
  }
});
