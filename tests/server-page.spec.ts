import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import { hosted, inspect } from "./hosted";

/** Files that nothing uses, as left behind by deleted scenes. */
function leaveFiles(dir: string) {
  const db = new DatabaseSync(join(dir, "writer.sqlite"), { timeout: 5000 });
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );
  const add = db.prepare("INSERT INTO media VALUES('main',?,?,?,?)");
  add.run("one", "Old map", "image/png", pixel);
  add.run("two", "Rain on a roof", "audio/wav", randomBytes(300000));
  add.run("three", "Second map", "image/png", pixel);
  db.close();
}

test("the owner looks after storage, media and devices on the Server page", async ({
  page,
  browser,
}) => {
  const s = await hosted();
  const btn = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: true });
  const second = await browser.newContext();
  try {
    await s.signIn(page);
    leaveFiles(s.dir);
    const other = await second.newPage();
    await other.goto(s.url);
    await other.getByLabel("Workspace password").fill(s.password);
    await other.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(other.getByLabel("Scene text")).toBeVisible();

    await page.goto(s.url + "#/settings/server");
    const media = page.getByRole("region", { name: "Media library" });
    await expect(media.getByText(/^3 unused files, 293/)).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Storage by project" }),
    ).toContainText("293");
    await inspect(page, "server");

    // With the keyboard alone: choose a file, read what happens, remove it.
    await media.getByRole("checkbox", { name: "Rain on a roof" }).focus();
    await page.keyboard.press("Space");
    await btn(/^Remove selected \(293 kB\)…$/).focus();
    await page.keyboard.press("Enter");
    const question = page.getByRole("dialog", {
      name: "Remove Rain on a roof?",
    });
    await expect(question).toContainText("This frees 293 kB.");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(question).toBeVisible();
    // Cancel comes first.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const done = media.getByRole("status");
    await expect(done).toHaveText("Removed 1 file.");
    await expect(media.getByText(/^2 unused files/)).toBeVisible();
    // The button can't be used now, so the message has the focus.
    await expect(done).toBeFocused();

    const devices = page.getByRole("region", { name: "Signed-in devices" });
    await expect(devices).toContainText("2 devices, last used");
    await btn("Sign out your other devices").click();
    await btn("Sign out others").click();
    await expect(devices.getByRole("status")).toHaveText(
      "Signed out 1 device.",
    );
    await other.reload();
    await expect(other.getByLabel("Workspace password")).toBeVisible();

    const passkeys = page.getByRole("checkbox", { name: "Passkeys" });
    await expect(passkeys).not.toBeChecked();
    await passkeys.focus();
    await page.keyboard.press("Space");
    await expect(passkeys).toBeChecked();
    await expect(passkeys).toBeFocused();
    await expect(
      page.getByRole("checkbox", { name: /^Look for new releases/ }),
    ).not.toBeChecked();
  } finally {
    await second.close();
    await s.stop();
  }
});

test("a quick answer doesn't take the focus away from the keyboard", async ({
  page,
}) => {
  const s = await hosted();
  try {
    await s.signIn(page);
    leaveFiles(s.dir);
    // The answers arrive before the browser can draw the page again.
    await page.evaluate(() => {
      const usual = window.fetch;
      window.fetch = async (input, init) => {
        if (!/\/api\/media(-usage)?$/.test(String(input)))
          return usual(input, init);
        const now = new XMLHttpRequest();
        now.open(init?.method ?? "GET", String(input), false);
        new Headers(init?.headers).forEach((value, name) =>
          now.setRequestHeader(name, value),
        );
        now.send(init?.body as string | undefined);
        return new Response(now.responseText, { status: now.status });
      };
    });
    await page.goto(s.url + "#/settings/server");
    const media = page.getByRole("region", { name: "Media library" });
    await media.getByRole("checkbox", { name: "Rain on a roof" }).focus();
    await page.keyboard.press("Space");
    await media.getByRole("button", { name: /^Remove selected \(/ }).focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Remove Rain on a roof?" }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const done = media.getByRole("status");
    await expect(done).toHaveText("Removed 1 file.");
    await expect(done).toBeFocused();
  } finally {
    await s.stop();
  }
});
