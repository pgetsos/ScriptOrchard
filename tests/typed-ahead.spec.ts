import { expect, test } from "./desk";

// A service worker would answer from its copy, before a test can wait.
test.use({ serviceWorkers: "block" });

test("letters typed before the search opens are for the search", async ({
  desk,
}) => {
  const { page, text } = desk;
  await desk.scenes({ title: "One", body: "<p>It was late.</p>" });
  let release = () => {};
  const free = new Promise<void>((done) => (release = done));
  await page.route("**/assets/Palette-*.js", async (route) => {
    await free;
    await route.continue();
  });
  await desk.reload();
  await text.getByText("It was late.").click();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Boarx");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("d");
  // Someone who doesn't wait goes on writing after a click.
  await text.getByText("It was late.").click();
  await page.waitForTimeout(200);
  await page.keyboard.press("End");
  await page.keyboard.type(" And cold.");
  await expect(text).toHaveText("It was late. And cold.");
  release();
  const search = page.getByRole("dialog").getByRole("combobox");
  await expect(search).toHaveValue("Board");
  await expect(search).toBeFocused();
  await page.keyboard.type(" ›");
  await expect(search).toHaveValue("Board ›");
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await page.keyboard.type(" Done.");
  await expect(text).toHaveText("It was late. And cold. Done.");
});
