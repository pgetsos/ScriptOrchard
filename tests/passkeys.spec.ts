import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";

test("a passkey is added, signs in alone and serves as the second step", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium has a virtual device");
  const port = await freePort(),
    dir = mkdtempSync(join(tmpdir(), "nw-passkeys-")),
    password = randomUUID();
  // Browsers accept passkeys for localhost, but not for 127.0.0.1.
  const url = `http://localhost:${port}/`;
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
    stdio: ["ignore", "pipe", "inherit"],
  });
  const btn = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const shot = async (name: string, on: Page = page) => {
    if (process.env.QA_SHOTS)
      await on.screenshot({ path: join(process.env.QA_SHOTS, name + ".png") });
  };
  try {
    await once(server.stdout, "data");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
        },
      },
    );
    await page.goto(url);
    await page.getByLabel("Workspace password").fill(password);
    // Nobody has a passkey yet, so the page doesn't offer one.
    await expect(btn("Sign in with a passkey")).toHaveCount(0);
    await btn("Sign in").click();
    await chooseWritingAndGames(page);
    await expect(page.getByLabel("Scene text")).toBeVisible();

    await page.goto(url + "#/settings/account");
    await page.getByText("Passkeys", { exact: true }).click();
    const panel = page.locator('[data-setting="passkeys"]');
    await btn("Turn on passkeys").click();
    await panel.getByLabel(/^Current password/).fill(password);
    await panel.getByLabel("Name of the new passkey").fill("Laptop");
    await btn("Add a passkey").click();
    await expect(panel.getByRole("status")).toHaveText(
      "Added Laptop. You can sign in with it.",
    );
    const keys = panel.getByRole("list", { name: "Your passkeys" });
    await expect(keys.getByRole("listitem")).toHaveCount(1);
    await expect(keys).toContainText("not used yet");
    // The device refuses to make a second one for the same account.
    await btn("Add a passkey").click();
    await expect(panel.getByRole("alert")).toHaveText(
      "This device already has a passkey for your account.",
    );
    await btn("Rename Laptop").click();
    await panel.getByLabel("New name for Laptop").fill("Work laptop");
    await panel.getByLabel("New name for Laptop").press("Enter");
    await expect(keys).toContainText("Work laptop");
    await shot("passkeys");

    const signOut = async () => {
      await page.goto(url + "#/settings/account");
      await btn("Sign out").click();
      await expect(btn("Sign in with a passkey")).toBeVisible();
    };
    await signOut();
    await shot("sign-in");
    await btn("Sign in with a passkey").press("Enter");
    await expect(btn("Sign out")).toBeVisible();

    // As the second step, with codes for a lost device.
    await page.getByText("Passkeys", { exact: true }).click();
    await expect(keys).toContainText(/ · used /);
    await panel.getByLabel(/^Current password/).fill(password);
    await btn("Ask for a passkey after the password").click();
    const codes = panel.getByRole("region", { name: "Recovery codes" });
    await expect(codes.locator("pre")).toHaveText(/^([0-9a-f]{16}\n?){8}$/);
    const [code] = (await codes.locator("pre").innerText()).split("\n");
    await shot("second-step");
    await btn("Remove Work laptop").click();
    await btn("Remove passkey").click();
    await expect(panel.getByRole("alert")).toContainText("Turn it off first");

    await signOut();
    await page.getByLabel("Workspace password").fill(password);
    await btn("Sign in").click();
    await expect(page.getByRole("alert")).toContainText("Use your passkey");
    await shot("asked");
    await btn("Continue with a passkey").click();
    await expect(btn("Sign out")).toBeVisible();

    // Without the device a recovery code opens the account.
    await signOut();
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    await page.getByLabel("Workspace password").fill(password);
    await btn("Sign in").click();
    await page.getByLabel("Authenticator or recovery code").fill(code);
    await btn("Sign in").click();
    await expect(btn("Sign out")).toBeVisible();

    // A number instead of a name can't have passkeys, and says why.
    await page.goto(url.replace("localhost", "127.0.0.1"));
    await page.getByLabel("Workspace password").fill(password);
    await expect(btn(/with a passkey$/)).toHaveCount(0);
  } finally {
    server.kill();
    await once(server, "exit").catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
