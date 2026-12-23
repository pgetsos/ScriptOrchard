import type { Page } from "@playwright/test";
import { pictureParts } from "../shared/noteParts.ts";
import { expect, test } from "./desk";
import { png } from "./manuscripts.ts";

/** The pictures this browser keeps, as "project:file:size". */
const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((done, fail) => {
        const req = indexedDB.open("scriptorchard-pictures", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("pictures");
        req.onerror = () => fail(req.error);
        req.onsuccess = () => {
          const keys = req.result
            .transaction("pictures")
            .objectStore("pictures")
            .getAllKeys();
          keys.onsuccess = () => {
            req.result.close();
            done(keys.result.map(String));
          };
        };
      }),
  );

test("an offline copy keeps the pictures of the text and only those", async ({
  desk,
  context,
}) => {
  test.setTimeout(90_000);
  const { page } = desk;
  const upload = async (title: string) => {
    const reply = await page.request.post(
      desk.url + "api/media?title=" + title,
      {
        headers: {
          "X-Writer": "1",
          "X-Project": "main",
          "Content-Type": "application/octet-stream",
        },
        data: png,
      },
    );
    return (await reply.json()).id as string;
  };
  const first = await upload("first"),
    second = await upload("second");
  const figure = (id: string) =>
    `<figure><img src="/api/media/${id}" alt="A lamp"></figure>`;
  await desk.scenes({
    body: "<p>Rain.</p>" + figure(first) + figure(second) + "<p>Night.</p>",
  });
  await page.goto(desk.url + "#/settings/project");
  await page.getByText("Offline writing", { exact: true }).click();
  const phrase = crypto.randomUUID();
  await page.getByLabel("Offline passphrase").fill(phrase);
  await page.getByRole("button", { name: "Enable offline writing" }).click();
  await expect(page.getByText(/enabled in this tab/)).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Manuscript", exact: true }).click();
  await expect(page.locator(".tiptap figure img")).toHaveCount(2);
  const names = () => kept(page).then((x) => x.toSorted());
  const key = (id: string) => `main:${id}:${png.length}`;
  await expect.poll(names).toEqual([key(first), key(second)].toSorted());

  // Without a connection the page shows them from this device.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await context.setOffline(true);
  await page.reload();
  await page.getByText("Open an offline copy").click();
  await page.getByLabel("Unlock offline passphrase").fill(phrase);
  await page.getByLabel("Unlock offline passphrase").press("Enter");
  const pictures = page.locator(".tiptap figure img");
  await expect(pictures).toHaveCount(2);
  for (const picture of await pictures.all())
    await expect
      .poll(() => picture.evaluate((x: HTMLImageElement) => x.naturalWidth))
      .toBeGreaterThan(0);
  await context.setOffline(false);

  // One that leaves the text leaves the device as well.
  await pictures.first().click();
  await page.keyboard.press("Delete");
  await expect(pictures).toHaveCount(1);
  await expect
    .poll(async () => {
      const { body } = (await desk.project()).acts[0].chapters[0].scenes[0];
      return pictureParts(body).map((x) => x.id);
    })
    .toEqual([second]);
  await expect.poll(names, { timeout: 15_000 }).toEqual([key(second)]);
});
