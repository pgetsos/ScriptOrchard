import {
  Document,
  FootnoteReferenceRun,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import { expect, test } from "./desk";
import { png } from "./manuscripts.ts";

test("writing beside an imported footnote and picture keeps both", async ({
  desk,
}) => {
  const { page, text } = desk;
  const buffer = await Packer.toBuffer(
    new Document({
      footnotes: { 1: { children: [new Paragraph("A note.")] } },
      sections: [
        {
          children: [
            new Paragraph({
              children: [
                new TextRun("Rain"),
                new FootnoteReferenceRun(1),
                new TextRun(" fell."),
              ],
            }),
            new Paragraph({
              children: [
                new ImageRun({
                  type: "png",
                  data: png,
                  transformation: { width: 300, height: 300 },
                }),
              ],
            }),
            new Paragraph("End."),
          ],
        },
      ],
    }),
  );
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page
    .getByRole("dialog")
    .locator("input[type=file]")
    .setInputFiles({
      name: "Mill.docx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(buffer),
    });
  await page.getByRole("radio", { name: /^In place of/ }).check();
  await page
    .getByRole("button", { name: "Import project", exact: true })
    .click();
  const body = async () =>
    (await desk.project()).acts[0].chapters[0].scenes[0].body;
  await expect.poll(body).toContain("data-footnote=");
  const imported = await body();
  expect(imported).toContain("/api/media/");
  await desk.reload();
  await expect(page.locator(".tiptap figure img")).toBeVisible();

  // Right before the number, right behind it, and at the end of the scene.
  const beside = async (behind: boolean) => {
    const number = page.locator(".tiptap .footnote-number");
    await number.evaluate((el, behind) => {
      const { parentNode } = el,
        at = Array.prototype.indexOf.call(parentNode!.childNodes, el);
      el.closest<HTMLElement>(".tiptap")!.focus();
      getSelection()!.collapse(parentNode, at + Number(behind));
    }, behind);
    await page.waitForTimeout(200);
  };
  await beside(false);
  await page.keyboard.type("s");
  await page.waitForTimeout(200);
  await beside(true);
  await page.keyboard.type(" soon");
  await text.locator("p").last().click();
  await page.waitForTimeout(200);
  await page.keyboard.press("End");
  await page.waitForTimeout(200);
  await page.keyboard.type(" Night.");
  const changed = imported
    .replace("Rain<span", "Rains<span")
    .replace("</span> fell.", "</span> soon fell.")
    .replace("End.", "End. Night.");
  await expect.poll(body).toBe(changed);
  await desk.reload();
  await expect(page.locator(".tiptap figure img")).toBeVisible();
  expect(await body()).toBe(changed);
});
