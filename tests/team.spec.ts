import type { Page } from "@playwright/test";
import { expect, test } from "./desk.ts";
import { chooseWritingAndGames } from "./onboarding";

const named = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const part = (page: Page, name: string) => page.getByRole("region", { name });
const linkIn = (page: Page, name: string) =>
  part(page, name).getByLabel("Link", { exact: true }).inputValue();

test("the owner invites somebody, who chooses a name and joins", async ({
  desk,
  browser,
}) => {
  const { page, url } = desk;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + "#/settings/team");
  const invitations = part(page, "Invitations");
  await named(page, "Invite somebody").click();
  await expect(invitations).toContainText("SMTP_URL");
  await page.getByLabel("Your name in the invitation").fill("Mara Vale");
  await invitations.getByRole("combobox").first().selectOption("Editor");
  await named(page, "Create link").click();
  await expect(invitations.getByRole("status").first()).toContainText(
    "The invitation is ready.",
  );
  const link = await linkIn(page, "Invitations");
  expect(link).toMatch(/\/join#[\w-]{43}$/);
  // The keyboard goes on where it was.
  await named(page, "Done").press("Enter");
  await expect(named(page, "Invite somebody")).toBeFocused();

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const ben = await context.newPage();
  await ben.goto(link);
  await expect(
    ben.getByRole("heading", { name: "Mara Vale invites you" }),
  ).toBeVisible();
  expect(ben.url()).toBe(url + "join");
  // Loading the page again keeps the invitation.
  await ben.reload();
  await ben.getByLabel("Username").fill("owner");
  await ben.getByLabel("Password", { exact: true }).fill("four words in a row");
  await named(ben, "Create account").click();
  await expect(ben.getByRole("alert")).toContainText("is taken");
  await ben.getByLabel("Username").fill("Ben");
  await named(ben, "Create account").click();
  await chooseWritingAndGames(ben);
  await expect(
    ben.getByRole("textbox", { name: "Scene text", exact: true }),
  ).toHaveAttribute("contenteditable", "true");
  await ben.goto(link);
  await expect(ben.getByRole("alert")).toContainText("has been used");

  // The owner sees who joined and changes the role.
  await page.reload();
  await expect(invitations.getByText("Earlier invitations")).toBeVisible();
  const role = part(page, "People").getByRole("combobox", { name: /^ben · / });
  await expect(role).toHaveValue("editor");
  await role.selectOption("Viewer");
  await expect(role).toHaveValue("viewer");
  await page.reload();
  await expect(role).toHaveValue("viewer");
  expect(
    await page
      .locator(".settings-page")
      .evaluate((x) => x.scrollWidth - x.clientWidth),
  ).toBeLessThanOrEqual(0);
  await context.close();
});

test("a co-owner makes a reader link once the owner allows it", async ({
  desk,
  browser,
}) => {
  const { page, url } = desk;
  const cora = await desk.join("cora", "co-owner");
  await cora.goto(url + "#/settings/account");
  await expect(named(cora, "Appearance")).toBeVisible();
  await expect(named(cora, "Team")).toHaveCount(0);
  await page.goto(url + "#/settings/team");
  await page.getByLabel("Co-owners can manage people").check();
  await cora.reload();
  await named(cora, "Team").click();
  await expect(part(cora, "Co-owners")).toHaveCount(0);
  await expect(part(cora, "People")).toContainText("cora (you)");
  await expect(part(cora, "People").getByRole("combobox")).toHaveCount(0);
  await named(cora, "New reader link").click();
  await cora.getByLabel("Name of the reader").fill("Rita");
  await cora.getByLabel("They can").selectOption("Read");
  await named(cora, "Create link").click();
  const rita = await (await browser.newContext()).newPage();
  await rita.goto(await linkIn(cora, "Reader links"));
  await expect(rita.getByRole("heading", { level: 1 })).toBeVisible();

  // The owner sees it was used, and ends it.
  await page.reload();
  const links = part(page, "Reader links");
  await expect(links.getByRole("listitem")).toContainText(["Last used"]);
  await named(page, "End link").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "End link" })
    .click();
  await expect(links.getByText("Links that ended")).toBeVisible();
  await expect(
    rita.getByRole("heading", { name: "This link has ended" }),
  ).toBeVisible();
  await rita.context().close();
});
