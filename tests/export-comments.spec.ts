import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "./desk.ts";

const named = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function download(page: Page, name: string) {
  const saved = page.waitForEvent("download");
  await named(page, "Download " + name).click();
  return readFileSync(await (await saved).path());
}
/** The text of all parts of a Word file. */
const parts = (file: Buffer) =>
  Object.values(unzipSync(file))
    .map((part) => strFromU8(part))
    .join("\n");

test("everyone who comments can export comments", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({
    id: "one",
    title: "One",
    body: "<p>The lantern went out.</p>",
  });
  const cleo = await desk.join("cleo", "commenter"),
    vera = await desk.join("vera", "viewer");
  await named(cleo, "Scene comments").click();
  await cleo.getByPlaceholder("Add a comment").fill("Which lantern?");
  await cleo.keyboard.press("Control+Enter");
  await expect(cleo.getByRole("article", { name: /Comment by/ })).toContainText(
    "Which lantern?",
  );

  for (const person of [page, cleo]) {
    await named(person, "Export").click();
    const dialog = person.getByRole("dialog");
    await dialog
      .getByRole("combobox", { name: "Format", exact: true })
      .selectOption("word");
    const plain = parts(await download(person, "Word"));
    expect(plain).not.toContain("Which lantern?");
    await dialog.getByLabel("Comments").check();
    const full = parts(await download(person, "Word"));
    expect(full).toContain("Which lantern?");
    expect(full).toContain("cleo");
  }
  await named(vera, "Export").click();
  await expect(vera.getByRole("dialog")).toBeVisible();
  await expect(vera.getByLabel("Comments")).toHaveCount(0);
});

test("a character that no PDF font has is named", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({
    id: "one",
    title: "One",
    body: "<p>A rune: \u{e000}.</p>",
  });
  await named(page, "Export").click();
  const dialog = page.getByRole("dialog");
  const format = dialog.getByRole("combobox", { name: "Format", exact: true });
  await format.selectOption("pdf");
  await download(page, "PDF");
  await expect(dialog).toContainText(
    "One character is not in the PDF fonts and shows as",
  );
  // It doesn't count for the next file.
  await format.selectOption("epub");
  await expect(dialog).not.toContainText("One character is not in");
  await download(page, "EPUB");
  await expect(dialog.getByText(/^Saved .*\.epub$/)).toBeVisible();
});
