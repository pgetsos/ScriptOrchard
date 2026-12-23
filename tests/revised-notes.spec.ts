import { expect } from "@playwright/test";
import { button, sceneText, stored, test } from "./ai-stub";

const note = (n: number, text: string) =>
  `<span data-footnote="note-000${n}">${text}</span>`;
const picture =
  '<figure data-width="60"><img src="/api/media/00000000-missing" alt="A map"><figcaption>The bay</figcaption></figure>';
const scene = [
  `<p>The lantern${note(1, "Lit by Anna.")} went out.</p>`,
  picture,
  `<p>Nobody${note(2, "Not even <em>Nell</em>.")} saw it.</p>`,
  "<p>Gulls cried.</p>",
  "<p>The tide came in.</p>",
];

test("a revision that forgets notes and pictures leaves them in the scene", async ({
  studio: { page, url },
  stub,
}) => {
  const { rev, project } = await (
    await page.request.get(url + "api/project")
  ).json();
  Object.assign(project.acts[0].chapters[0].scenes[0], {
    body: scene.join(""),
    html: true,
  });
  const saved = await page.request.put(url + "api/project", {
    headers: { "X-Writer": "1" },
    data: { rev, project, label: "Autosave" },
  });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await expect(sceneText(page)).toContainText("The tide came in.");
  await button(page, "Workshop").click();
  stub.say(
    "The lantern died.\n\nNobody at all saw it.\n\nGulls cried.\n\nThe tide came in slowly.",
  );
  await button(page, "Propose chapter edits").click();
  await page
    .locator("dialog.ask")
    .getByRole("button", { name: "Send" })
    .click();
  await button(page, "Accept revision").click();
  const review = page.getByRole("region", { name: "Review revision" });
  // The last passage stays as the writer wrote it.
  await review.getByRole("button", { name: /The tide came in/ }).click();
  await review.getByRole("button", { name: /^Apply selected changes/ }).click();
  await expect(review).toHaveCount(0);
  const now = async () =>
    (await stored(page, url)).acts[0].chapters[0].scenes[0];
  await expect.poll(async () => (await now()).body).not.toBe(scene.join(""));
  const { body, drafts } = await now();
  expect(body).toContain("The lantern died.");
  for (const kept of [
    note(1, "Lit by Anna."),
    note(2, "Not even <em>Nell</em>."),
    picture,
  ])
    expect(body.split(kept)).toHaveLength(2);
  expect(body).toContain("<p>The tide came in.</p>");
  // The way back.
  expect(drafts.at(-1)).toMatchObject({
    title: "Before AI revision",
    body: scene.join(""),
  });
});
