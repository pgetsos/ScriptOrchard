import { freePort } from "./ports";
import { chooseWritingAndGames } from "./onboarding";
import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";

test("the owner manages devices, their password, AI access and setup notes", async ({
  page,
  browser,
}) => {
  const port = await freePort(),
    dir = mkdtempSync(join(tmpdir(), "nw-accounts-"));
  const password = randomUUID(),
    chosen = randomUUID(),
    url = `http://127.0.0.1:${port}/`;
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
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let warnings = "";
  server.stderr.on("data", (d) => (warnings += d));
  const btn = (on: Page, name: string) =>
    on.getByRole("button", { name, exact: true });
  const signIn = async (on: Page, secret: string) => {
    await on.goto(url);
    await on.getByLabel("Workspace password").fill(secret);
    await btn(on, "Sign in").click();
  };
  const shot = async (name: string) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: join(process.env.QA_SHOTS, name + ".png"),
      });
  };
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/.test(m.text())) blocked.push(m.text());
  });
  const second = await browser.newContext();
  try {
    await once(server.stdout, "data");
    await signIn(page, password);
    await chooseWritingAndGames(page);
    const other = await second.newPage();
    await signIn(other, password);
    await expect(other.getByLabel("Scene text")).toBeVisible();

    await page.goto(url + "#/settings/account");
    const devices = page.getByText("Password and devices");
    await devices.click();
    const list = page.getByRole("list").filter({ hasText: "this device" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText("used just now");
    await shot("devices");
    await list.getByRole("button", { name: /^Sign out / }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByText(/^Signed out .+ on /)).toBeVisible();
    await other.reload();
    await expect(btn(other, "Sign in")).toBeVisible();

    // The password chosen here replaces the one in the environment.
    await page.getByLabel("Current password").first().fill(password);
    await page.getByLabel(/^New password/).fill(chosen);
    await page.getByLabel("Repeat new password").fill(chosen + "x");
    await btn(page, "Change password").click();
    await expect(page.getByRole("alert")).toHaveText(
      "The new passwords do not match.",
    );
    await page.getByLabel("Repeat new password").fill(chosen);
    await btn(page, "Change password").click();
    await expect(page.getByText(/^Password changed\./)).toBeVisible();
    await signIn(other, password);
    await expect(other.getByRole("alert")).toHaveText(
      "Check your username and password.",
    );
    await other.getByLabel("Workspace password").fill(chosen);
    await btn(other, "Sign in").click();
    await expect(other.getByLabel("Scene text")).toBeVisible();

    await page.goto(url + "#/settings/ai");
    const access = page.getByRole("region", { name: "Who can use AI" });
    await expect(access.getByLabel("Editors can use AI")).toBeChecked();
    await expect(access).toContainText("Nobody has sent an AI request");
    await access.getByLabel(/^Requests per person and day/).fill("25");
    await btn(page, "Save AI access").click();
    await expect(access.getByRole("status")).toHaveText("Saved.");
    await access.getByLabel("Editors can use AI").uncheck();
    await btn(page, "Save AI access").click();
    await expect(access.getByRole("status")).toHaveText("Saved.");
    await page.reload();
    await expect(access.getByLabel("Editors can use AI")).not.toBeChecked();
    await expect(access.getByLabel(/^Requests per person/)).toHaveValue("25");
    await shot("ai-access");

    // Only shown once a request came through a proxy.
    await page.goto(url + "#/settings/workspace");
    const note = page.getByRole("region", { name: "Name your reverse proxy" });
    await expect(page.getByText("Writer accounts")).toBeVisible();
    await expect(note).toHaveCount(0);
    await page.request.get(url + "health", {
      headers: { "X-Forwarded-For": "203.0.113.9" },
    });
    await page.reload();
    await expect(note).toContainText("127.0.0.1");
    await shot("proxy");
    expect(blocked).toEqual([]);

    // A browser tells the server what the policy stopped.
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = "body{color:red}";
      document.head.append(style);
    });
    await expect.poll(() => warnings).toContain("style-src-elem");
  } finally {
    await second.close();
    server.kill();
    await once(server, "exit").catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
