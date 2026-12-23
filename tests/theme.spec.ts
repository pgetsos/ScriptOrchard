import { expect } from "@playwright/test";
import { test, url } from "./writer";

test.use({ serviceWorkers: "block" });
test("a page starts in the theme it was left in", async ({ page, server }) => {
  expect(server).toBeTruthy();
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  await expect(page.getByLabel("Workspace password")).toBeVisible();
  // The rules for scripts let this one through.
  expect(errors.filter((e) => /Content.Security/i.test(e))).toEqual([]);
  // Without the application's own script only the first look is left.
  await page.route("**/assets/*.js", (route) => route.abort());
  const ground = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).background);
  const look = async (theme: string) => {
    await page.evaluate(
      (t) => localStorage.setItem("desk-v1", JSON.stringify({ theme: t })),
      theme,
    );
    await page.reload();
    expect(
      await page.evaluate(() => getComputedStyle(document.body).background),
      "nothing covers it",
    ).toMatch(/rgba\(0, 0, 0, 0\)|transparent|^none$/);
    return ground();
  };
  expect(await look("Paper")).toContain("rgb(251, 248, 242)");
  expect(await look("Forest")).toContain("rgb(22, 35, 31)");
  expect(await look("Midnight")).toContain("rgb(25, 26, 30)");
  await page.emulateMedia({ colorScheme: "light" });
  expect(await look("System")).toContain("rgb(251, 248, 242)");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await look("System")).toContain("rgb(25, 26, 30)");
  // Something that isn't settings at all must not stop the page.
  await page.evaluate(() => localStorage.setItem("desk-v1", "{broken"));
  await page.reload();
  expect(await ground()).toContain("rgb(25, 26, 30)");
});
