import { expect, test } from "@playwright/test";
import { hosted, inspect } from "./hosted";
import { s3Keys, s3Stub } from "./storage-stubs";

test("the owner sets up off-site backups, sends one and reads what failed", async ({
  page,
}) => {
  const bucket = await s3Stub(),
    s = await hosted();
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await s.signIn(page);
    await page.goto(s.url + "#/settings/server");
    const box = page.getByRole("region", { name: "Off-site backups" });
    const password = box.getByLabel(/^Your password/),
      saved = box.getByText("Saved. Test the storage before you rely on it.");
    await box.getByText("Set up storage").click();
    await box.getByLabel(/^Address of the service/).fill(bucket.url);
    await box.getByLabel("Region").fill(bucket.region);
    await box.getByLabel("Bucket", { exact: true }).fill(bucket.bucket);
    await box.getByLabel("Access key ID").fill(s3Keys.keyId);
    await box.getByLabel("Secret access key").fill("not this one");
    await btn("Suggest a passphrase").click();
    const passphrase = box.getByLabel(/^Passphrase for the encryption/);
    await expect(passphrase).toHaveValue(/^([a-z2-9]{5}-){5}[a-z2-9]{5}$/);
    const secret = await passphrase.inputValue();
    await password.fill("a wrong password");
    await inspect(page, "offsite-form");
    await btn("Save storage").click();
    await expect(box.getByRole("alert")).toHaveText(
      "Check the owner password.",
    );
    await password.fill(s.password);
    await btn("Save storage").click();
    // This server is on a private address, which has to be allowed first.
    await btn("Test the storage").click();
    await expect(box.getByRole("alert")).toContainText("private network");
    await box.getByText("Change the storage").click();
    await box
      .getByRole("checkbox", { name: "The storage is on my own network" })
      .check();
    await password.fill(s.password);
    await btn("Save storage").click();
    await expect(saved).toBeFocused();
    await expect(password).toBeHidden();
    await btn("Test the storage").click();
    await expect(box.getByRole("alert")).toContainText(
      "The storage refused the secret key.",
    );
    await btn("Send a copy now").click();
    await expect(
      box.getByText(/^No copy has reached the storage/),
    ).toBeVisible();
    await inspect(page, "offsite-failed");

    // Secrets that were saved never come back to the page.
    await box.getByText("Change the storage").click();
    await expect(box.getByLabel(/^Secret access key/)).toHaveValue("");
    await expect(passphrase).toHaveValue("");
    expect(await page.content()).not.toContain(secret);
    await box.getByLabel(/^Secret access key/).fill(s3Keys.secret);
    await password.fill(s.password);
    await password.press("Enter");
    await expect(saved).toBeFocused();
    await expect(password).toBeHidden();
    await btn("Test the storage").click();
    await expect(box.getByRole("status")).toContainText("The storage works.");
    await btn("Send a copy now").click();
    await expect(box.getByText("Copies there")).toBeVisible();
    await expect(box.getByRole("alert")).toHaveCount(0);
    expect(bucket.files.size).toBe(1);
    await inspect(page, "offsite");
  } finally {
    await s.stop();
    await bucket.close();
  }
});
