import { expect, test } from "./desk";

test("the language of a manuscript is set in the project settings", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ title: "One", body: "<p>Anna.</p>" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const settings = async () => {
    await button("Settings").first().click();
    await button("Project").click();
  };
  await settings();
  const group = page.getByRole("region", { name: "Manuscript language" });
  const language = group.getByRole("combobox", {
    name: "Language",
    exact: true,
  });
  await expect(language).toHaveValue("");
  await language.selectOption({ label: "French" });
  await expect.poll(async () => (await desk.project()).language).toBe("fr");

  // Too little text to recognise is checked in the language of the project.
  await button("Manuscript").first().click();
  await expect(page.locator(".prose")).toHaveAttribute("lang", "fr");
  await desk.text.click();
  await page.keyboard.press("F7");
  const card = page.getByRole("region", { name: "Proofreading" });
  await expect(card).toContainText("Checked in French.");
  await page.keyboard.press("Escape");

  // Any other language has a code. The keyboard is enough.
  await settings();
  await language.focus();
  await language.selectOption({ label: "Another language…" });
  const code = group.getByLabel("Language code");
  await expect(code).toBeFocused();
  await page.keyboard.type("Yiddish!");
  await page.keyboard.press("Enter");
  await expect(group.getByRole("alert")).toContainText("not a language code");
  await expect(code).toHaveAttribute("aria-invalid", "true");
  expect((await desk.project()).language).toBe("fr");
  await code.fill("YI");
  await page.keyboard.press("Enter");
  await expect(language).toHaveValue("yi");
  await expect(language.locator("option:checked")).toHaveText("Yiddish");
  await expect(language).toBeFocused();
  await expect.poll(async () => (await desk.project()).language).toBe("yi");
  await button("Manuscript").first().click();
  await expect(page.locator(".prose")).toHaveCSS("direction", "rtl");

  // Fields of other pages know it, and read in the direction of their text.
  await button("Codex").first().click();
  await button("New entry").first().click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toHaveAttribute("lang", "yi");
  await name.fill("חנה");
  await expect(name).toHaveCSS("direction", "rtl");
  await name.fill("Hanna");
  await expect(name).toHaveCSS("direction", "ltr");
  await name.fill("");
  await page.keyboard.press("Escape");

  await settings();
  await language.selectOption({ label: "Automatic" });
  await expect
    .poll(async () => (await desk.project()).language)
    .toBeUndefined();
});

test.describe("late in the evening", () => {
  test.use({ timezoneId: "Pacific/Kiritimati" });
  test("a download is named after the writer's own day", async ({ desk }) => {
    const { page } = desk;
    // Still 1 March in Greenwich.
    await page.clock.setFixedTime(new Date("2026-03-01T12:00:00Z"));
    await page
      .getByRole("button", { name: "Settings", exact: true })
      .first()
      .click();
    await page.getByRole("button", { name: "Project", exact: true }).click();
    await page.getByRole("button", { name: "Import or export" }).click();
    const file = page.waitForEvent("download");
    await page.getByRole("button", { name: /portable project/i }).click();
    expect((await file).suggestedFilename()).toBe(
      "ScriptOrchard-2026-03-02.scriptorchard",
    );
  });
});
