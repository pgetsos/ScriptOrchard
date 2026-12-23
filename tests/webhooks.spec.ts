import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { hosted, inspect } from "./hosted";

test("the owner adds a webhook, tests it and reads what failed", async ({
  page,
}) => {
  let status = 500;
  const types: string[] = [];
  const listener = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    types.push(JSON.parse(text).type);
    res.writeHead(status).end();
  }).listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  const s = await hosted();
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await s.signIn(page);
    await page.goto(s.url + "#/settings/server");
    const box = page.getByRole("region", { name: "Webhooks" });
    await box.getByText("Add a webhook").click();
    const form = box.getByRole("form", { name: "Add a webhook" });
    await form.getByLabel("Name").fill("Writing chat");
    await form.getByLabel("Address").fill(address + "/hidden-part");
    await expect(btn("Add webhook")).toBeDisabled();
    await form.getByRole("checkbox", { name: "A comment was added" }).check();
    await form.getByRole("checkbox", { name: "A backup failed" }).check();
    await form.getByLabel("Your password").fill("not my password");
    await form.getByLabel("Your password").press("Enter");
    await expect(form.getByRole("alert")).toHaveText(
      "Check the owner password.",
    );
    await form.getByLabel("Your password").fill(s.password);
    await inspect(page, "webhooks-form");
    await form.getByLabel("Your password").press("Enter");
    const secret = box.getByRole("region", { name: "Signing secret" });
    await expect(secret).toBeFocused();
    await expect(secret.locator("code")).toHaveText(/^whsec_/);
    await inspect(page, "webhooks-secret");
    await btn("Hide secret").click();

    // This one is on a private address, which has to be allowed first.
    const item = box.getByRole("listitem");
    await btn("Test Writing chat").press("Enter");
    await expect(item.getByRole("alert")).toContainText("private network");
    await expect(btn("Test Writing chat")).toBeFocused();
    await item.getByText("Change Writing chat").click();
    const change = item.getByRole("form", { name: "Change Writing chat" });
    await change
      .getByRole("checkbox", { name: "The program is on my own network" })
      .check();
    await change.getByLabel("Your password").fill(s.password);
    await btn("Save webhook").click();
    await expect(item.getByText("Saved.", { exact: true })).toBeFocused();
    await expect(change).toBeHidden();
    await btn("Test Writing chat").click();
    await expect(item.getByRole("alert")).toContainText("status 500");
    status = 204;
    await btn("Test Writing chat").click();
    await expect(item.getByRole("status")).toHaveText(
      "The test message was delivered.",
    );
    expect(types).toEqual(["test", "test"]);
    await item.getByText("Last messages").click();
    await expect(item.getByRole("row")).toHaveCount(4);
    await expect(item.getByRole("row").nth(1)).toContainText("Delivered");
    await inspect(page, "webhooks");
    expect(await page.content()).not.toContain("hidden-part");

    await item.getByText("Change Writing chat").click();
    await btn("Remove webhook…").click();
    await page
      .getByRole("dialog", { name: "Remove Writing chat?" })
      .getByRole("button", { name: "Remove webhook" })
      .click();
    await expect(item).toHaveCount(0);
  } finally {
    await s.stop();
    listener.closeAllConnections();
    listener.close();
  }
});
