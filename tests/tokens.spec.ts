import { expect, test } from "@playwright/test";
import { hosted, inspect } from "./hosted";

test("a token is made with the keyboard, shown once and removed", async ({
  page,
}) => {
  const s = await hosted();
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await s.signIn(page);
    await page.goto(s.url + "#/settings/account");
    await page.getByText("Access tokens", { exact: true }).click();
    const panel = page.locator('[data-setting="tokens"]');
    await btn("Turn on access tokens").press("Enter");
    const form = panel.getByRole("form", { name: "New access token" });
    await form.getByLabel("Name of the token").fill("Word count widget");
    await form.getByRole("checkbox", { name: "Export" }).press("Space");
    await form.getByLabel("Ends after").selectOption("30 days");
    await form.getByLabel("Your password").fill("not my password");
    await form.getByLabel("Your password").press("Enter");
    await expect(form.getByRole("alert")).toHaveText("Check your password.");
    await form.getByLabel("Your password").fill(s.password);
    await form.getByLabel("Your password").press("Enter");
    const shown = panel.getByRole("region", { name: "New token" });
    await expect(shown).toBeFocused();
    const token = await shown.locator("code").innerText();
    expect(token).toMatch(/^sorch_[\w-]{43}$/);
    const list = panel.getByRole("list", { name: "Your tokens" });
    await expect(list).toContainText("reads, exports · ends");
    await expect(list).toContainText("not used yet");
    await inspect(page, "tokens");

    const ask = async () =>
      (
        await fetch(s.url + "api/v1/projects", {
          headers: { Authorization: "Bearer " + token },
        })
      ).status;
    expect(await ask()).toBe(200);
    await page.reload();
    await page.getByText("Access tokens", { exact: true }).click();
    await expect(list).toContainText("last used");
    expect(await page.content()).not.toContain(token);
    await btn("Remove token Word count widget").click();
    await page
      .getByRole("dialog", { name: "Remove Word count widget?" })
      .getByRole("button", { name: "Remove token" })
      .click();
    await expect(panel.getByRole("status")).toHaveText(
      "Removed Word count widget.",
    );
    await expect(list).toHaveCount(0);
    expect(await ask()).toBe(401);
  } finally {
    await s.stop();
  }
});
