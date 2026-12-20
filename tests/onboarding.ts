import type { Page } from "@playwright/test";

export async function chooseWritingAndGames(page: Page) {
  await page.getByRole("button", { name: "Writing and games" }).click();
}
