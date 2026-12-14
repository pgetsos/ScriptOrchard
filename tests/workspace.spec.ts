import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";

test("private workspace with autosave, backup, restore, library and optional local AI", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "nw-test-"));
  const password = randomUUID();
  const server = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: "31892",
      SEED_PATH: "",
      HOST: "127.0.0.1",
      WRITER_PASSWORD: password,
      DATA_DIR: dir,
      SECURE_COOKIE: "false",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await once(server.stdout, "data");
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type()))
        errors.push(m.text() + " " + JSON.stringify(m.location()));
    });
    await page.addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        console.error(
          e.violatedDirective,
          e.sourceFile,
          e.lineNumber,
          e.columnNumber,
        ),
      ),
    );
    const btn = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const title = (name: string) => page.getByTitle(name, { exact: true });
    const shot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      if (process.env.QA_SHOTS)
        await page.screenshot({
          path: join(process.env.QA_SHOTS, name + ".png"),
        });
    };
    const url = "http://127.0.0.1:31892/";
    await page.goto(url);
    expect((await page.request.get(url + "api/backup")).status()).toBe(401);
    expect((await page.request.get(url + "private/project.zip")).status()).toBe(
      404,
    );
    expect(
      (
        await page.request.post(url + "api/login", { data: { password } })
      ).status(),
    ).toBe(403);
    await expect(page).toHaveURL(url);
    await expect(page).toHaveTitle("Script Orchard");
    await page.getByLabel("Workspace password").fill(password);
    await btn("Sign in").click();
    const editor = page.getByRole("textbox", { name: "Scene text" });
    await expect(editor).toBeVisible();
    await expect(page.locator("vite-error-overlay")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        page
          .locator(".paper .toolbar")
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      )
      .toBeLessThanOrEqual(1);
    await shot("desktop");
    await btn("Game").click();
    await page.locator(".tabs").getByText("Export", { exact: true }).click();
    await expect(btn("Sync to Godot")).toHaveCount(0);
    await expect(btn("Game JSON")).toBeDisabled();
    await expect(btn("Download add-on (.zip)")).toBeEnabled();
    await btn("Manuscript").click();
    await expect(editor).toHaveText("");
    await btn("Codex").click();
    await btn("New entry").click();
    await page.getByLabel("Name", { exact: true }).fill("Mira");
    await page.getByLabel("Description").fill("Mira is a baker.");
    await btn("Save").click();
    await page.getByPlaceholder("Search codex").fill("Mira");
    await expect(page.locator(".result").first()).toContainText("Mira");
    await btn("Snippets").click();
    await btn("New snippet").click();
    await page.getByLabel("Title", { exact: true }).fill("Alternate");
    await page.getByLabel("Text", { exact: true }).fill("A different line");
    await btn("Save").click();
    await expect(page.getByText("A different line")).toBeVisible();
    await btn("Manuscript").click();
    await title("Add to outline").click();
    await page.getByText("Scene after the current scene").click();
    await page.getByLabel("Title", { exact: true }).fill("Scene test");
    await btn("Save").click();
    await editor.fill("Mira stepped into the bakery.");
    await editor.press("Control+a");
    await title("Bold").click();
    await expect(editor.locator("strong")).toHaveText(
      "Mira stepped into the bakery.",
    );
    await expect(btn("Saved")).toBeVisible();
    await page.reload();
    await expect(editor.locator("strong")).toContainText("Mira");
    await btn("Settings").click();
    await page.getByLabel("Highlight Codex references in scenes").check();
    await title("Close").click();
    await editor.getByText("Mira", { exact: true }).click();
    await expect(page.getByLabel("Description")).toHaveValue(
      "Mira is a baker.",
    );
    await btn("Cancel").click();
    await btn("Export").click();
    const markdown = page.waitForEvent("download");
    await btn("Manuscript (.md)").click();
    expect(readFileSync(await (await markdown).path(), "utf8")).toContain(
      "**Mira stepped into the bakery.**",
    );
    const downloaded = page.waitForEvent("download");
    await btn("Project data (.json)").click();
    const file = await (await downloaded).path();
    const backup = JSON.parse(readFileSync(file, "utf8"));
    expect(backup.entries.some((e: any) => e.title === "Mira")).toBe(true);
    await page.locator("input[type=file]").setInputFiles(file);
    await btn("Import project").click();
    await expect(btn("Saved")).toBeVisible();
    if (!(await btn("Scene test").isVisible()))
      await page
        .getByRole("button", { name: /^Chapter 1/ })
        .first()
        .click();
    await btn("Scene test").click();
    await expect(editor).toContainText("Mira");
    await btn("Assistant").click();
    await page
      .getByLabel("Message", { exact: true })
      .fill("Manual feedback request");
    await btn("Use Codex or Claude manually").click();
    const preview = page.getByLabel("Prepared prompt");
    await expect(preview).toHaveValue(/Mira is a baker/);
    await expect(preview).toHaveValue(/Manual feedback request/);
    await page.getByLabel("Reply from").selectOption("Claude");
    await page.getByLabel("Paste reply").fill("A manual test reply");
    await btn("Save reply to chat").click();
    await expect(page.locator(".message").last()).toContainText(
      "A manual test reply",
    );
    await expect(page.locator(".message").last()).toContainText("Claude");
    await title("New conversation").click();
    await title("Close assistant").click();
    if (process.env.TEST_MODEL) {
      await btn("Assistant").click();
      await page
        .getByLabel("Assistant model")
        .selectOption(process.env.TEST_MODEL);
      await page
        .getByLabel("Message", { exact: true })
        .fill("Give Mira a five-word greeting. Reply with the greeting only.");
      await title("Send").click();
      await expect(page.locator(".message p").last()).toHaveText(/.+/, {
        timeout: 90000,
      });
      await expect(page.getByRole("status")).toContainText("Mira");
      await shot("assistant");
      await title("Save as snippet").click();
      await expect(page.getByRole("status")).toContainText("Saved to Snippets");
      await title("Close assistant").click();
      await expect(btn("Saved")).toBeVisible();
      await page.reload();
      await btn("Chats").click();
      await page.getByText(/Give Mira a five-word/).click();
      await expect(page.locator(".message")).toHaveCount(2);
      await title("Close assistant").click();
      await btn("Manuscript").click();
    }
    await title("Revision history").click();
    await page.getByText(/^#1 ·/).click();
    await btn("Restore project").click();
    await expect(btn("Saved")).toBeVisible();
    const original = await (await page.request.get(url + "api/backup")).json();
    expect(original.entries.some((e: any) => e.title === "Mira")).toBe(false);
    {
      await btn("Export").click();
      await page
        .locator("input[type=file]")
        .setInputFiles({
          name: "example.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(original)),
        });
      await expect(btn("Import project")).toBeVisible();
      await btn("Back").click();
      await title("Close").click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(editor).toBeVisible();

    await shot("mobile");
    expect(
      await page
        .locator(".toolbar")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await title("Toggle sidebar").click();
    await btn("Codex").click();
    await expect(btn("New entry")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    if (server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
