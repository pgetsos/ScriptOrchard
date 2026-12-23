import type { Browser, Page } from "@playwright/test";
import { expect, test, type Desk } from "./desk.ts";
import { figure, pictures } from "./illustrated.ts";

const named = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const thread = (page: Page, author: string) =>
  page.getByRole("article", { name: new RegExp("Comment by " + author) });
const chapter = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 1, name });

/** Two chapters, the first with two scenes. */
const write = (desk: Desk) =>
  desk.edit((p) => {
    p.title = "The lamp";
    const [first] = p.acts[0].chapters;
    const scene = (id: string, body: string) => ({
      ...structuredClone(first.scenes[0]),
      id,
      title: "Working title of " + id,
      html: true,
      body,
    });
    const long = "<p>The tide went out and came back in.</p>".repeat(40);
    p.acts[0].chapters = [
      {
        ...first,
        id: "c1",
        title: "Low water",
        scenes: [
          scene("one", "<p>The lantern went out.</p>" + long),
          scene("two", "<p>Nobody lit it again.</p>"),
        ],
      },
      {
        ...first,
        id: "c2",
        title: "High water",
        scenes: [scene("three", "<p>The pier was gone.</p>" + long)],
      },
    ];
  });
async function link(desk: Desk, choices: object) {
  const made = await desk.page.request.post(desk.url + "api/links", {
    headers: { "X-Writer": "1" },
    data: choices,
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id, token } = await made.json();
  return { id, token, url: desk.url + "read#" + token };
}
const guest = async (browser: Browser, options = {}) =>
  (await browser.newContext(options)).newPage();

test("the owner, an editor and a commenter with a link work at the same time", async ({
  desk,
  browser,
}) => {
  const { page } = desk;
  await write(desk);
  const { url } = await link(desk, { role: "commenter" });
  const ann = await desk.join("ann", "editor");
  const zoe = await guest(browser);
  await zoe.goto(url);
  expect(zoe.url()).toBe(desk.url + "read");
  await zoe.getByLabel("Your name").fill("Zoe");
  await named(zoe, "Start reading").click();
  await expect(chapter(zoe, /Low water/)).toBeVisible();
  // The token is not in the address, and what is there works again.
  expect(zoe.url()).toMatch(/\/read\?link=[a-f0-9]{16}#1$/);
  await expect(zoe).toHaveTitle("The lamp");
  await expect(zoe.locator("body")).not.toContainText("Working title");

  // The editor types without a pause while the reader comments.
  const text = ann.getByRole("textbox", { name: "Scene text", exact: true });
  await text.getByText("The lantern").click();
  await ann.keyboard.press("End");
  const typed = " It had burnt for eleven years, and she knew what it meant.";
  const typing = ann.keyboard.type(typed, { delay: 90 });
  await zoe
    .getByText("The lantern went out.")
    .first()
    .dblclick({
      position: { x: 60, y: 14 },
    });
  await named(zoe, "Comment on this passage").click();
  await zoe.getByPlaceholder("Add a comment").fill("Which one?");
  await zoe.keyboard.press("Control+Enter");
  await expect(thread(zoe, "Zoe")).toContainText("Which one?");
  // The owner answers and settles another one in the middle of it.
  await expect(async () => {
    await named(page, /^Scene comments/).click({ timeout: 1000 });
    await expect(thread(page, "Zoe")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(thread(page, "Zoe")).toContainText("Zoe (guest)");
  await thread(page, "Zoe").getByRole("button", { name: "Reply" }).click();
  await page.keyboard.type("The one on the pier.");
  await thread(page, "Zoe").getByRole("button", { name: "Reply" }).click();
  await expect(thread(zoe, "Zoe")).toContainText("The one on the pier.");
  await zoe.getByPlaceholder("Add a comment").fill("I like this part.");
  await named(zoe, "Post").click();
  await expect(thread(zoe, "Zoe")).toHaveCount(2);
  await thread(page, "Zoe")
    .filter({ hasText: "I like this part." })
    .getByRole("button", { name: "Resolve" })
    .click();
  await expect(thread(zoe, "Zoe")).toHaveCount(1);
  await typing;
  await expect(zoe.locator("[data-scene=one]")).toContainText(typed.trim());

  // Nothing is lost on any side.
  await expect
    .poll(async () => {
      const [one] = (await desk.project()).acts[0].chapters[0].scenes;
      return {
        text: one.body.includes(typed),
        comments: one.comments?.map((c) => [
          c.quote,
          c.body,
          c.resolved,
          c.replies?.length ?? 0,
        ]),
      };
    })
    .toEqual({
      text: true,
      comments: [
        ["lantern", "Which one?", false, 1],
        ["", "I like this part.", true, 0],
      ],
    });
  await zoe.context().close();
});

test("the reading page remembers the place, the size and the colours", async ({
  desk,
  browser,
}) => {
  await write(desk);
  const { url, id } = await link(desk, { role: "viewer", name: "Mara" });
  const mara = await guest(browser, { viewport: { width: 390, height: 844 } });
  await mara.goto(url);
  await expect(chapter(mara, /Low water/)).toBeVisible();
  await expect(named(mara, /Comments/)).toHaveCount(0);
  // The way to the next chapter is one line, as wide as the text.
  const next = (await mara.locator(".book-turn a").boundingBox())!;
  expect(next.width).toBeGreaterThan(300);
  expect(next.height).toBeLessThan(90);

  // By keyboard only.
  await named(mara, "Chapters").focus();
  await mara.keyboard.press("Enter");
  await expect(
    mara.getByRole("navigation", { name: "Chapters" }),
  ).toContainText("You are reading as Mara.");
  await mara
    .getByRole("link", { name: /High water/ })
    .first()
    .focus();
  await mara.keyboard.press("Enter");
  await expect(chapter(mara, /High water/)).toBeFocused();
  await expect(mara.getByRole("link", { name: /High water/ })).toHaveCount(0);
  await named(mara, "Text size and colours").focus();
  await mara.keyboard.press("Enter");
  await expect(named(mara, "Smaller text")).toBeFocused();
  await named(mara, "Larger text").click();
  await mara.getByRole("radio", { name: "Forest" }).check();
  await mara.keyboard.press("Escape");
  await expect(named(mara, "Text size and colours")).toBeFocused();
  await expect(mara.getByRole("radio")).toHaveCount(0);

  // Twenty paragraphs further.
  const line = mara.locator("[data-scene=three] p").nth(20);
  await line.evaluate((p) => p.scrollIntoView({ block: "start" }));
  await expect
    .poll(() =>
      mara.evaluate(
        () =>
          Object.values(
            JSON.parse(localStorage.getItem("reading-places") ?? "{}"),
          )[0],
      ),
    )
    .toMatchObject({ chapter: "c2", scene: "three", paragraph: 20 });
  const wide = () =>
    mara.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  for (const address of [mara.url(), desk.url + "read?link=" + id]) {
    await mara.goto("about:blank");
    await mara.goto(address);
    await expect(chapter(mara, /High water/)).toBeAttached();
    await expect(line).toBeInViewport();
    await expect
      .poll(async () => Math.round((await line.boundingBox())!.y))
      .toBeLessThan(90);
  }
  await expect(mara.locator("html")).toHaveAttribute("data-theme", "Forest");
  await expect(mara.locator("main")).toHaveCSS("font-size", "20px");
  await mara.goBack();
  await mara.context().close();
});

test("a link ends while somebody reads, and a sign-in stays", async ({
  desk,
}) => {
  const { page } = desk;
  await write(desk);
  const { id, url } = await link(desk, {
    role: "viewer",
    name: "Mara",
    chapters: ["c2"],
  });
  // The same browser, in which the owner is signed in.
  const reader = await page.context().newPage();
  await reader.goto(url);
  await expect(chapter(reader, /Chapter 2\s*High water/)).toBeVisible();
  await expect(reader.locator("body")).not.toContainText("Low water");
  await page.request.delete(desk.url + "api/links/" + id, {
    headers: { "X-Writer": "1" },
  });
  await expect(
    reader.getByRole("heading", { name: "This link has ended" }),
  ).toBeVisible();
  await reader.goto(url);
  await expect(reader.getByRole("alert")).toContainText("its sender ended it");
  await reader.goto(desk.url + "read");
  await expect(reader.getByRole("alert")).toContainText("needs a link");
  await reader.close();
  await desk.reload();
  await desk.text.click();
  await page.keyboard.type("Still signed in. ");
  await desk.saved();
});

test("a chapter has its pictures and numbered footnotes", async ({
  desk,
  browser,
}) => {
  const { page, url } = desk;
  await write(desk);
  const upload = await page.request.post(url + "api/media?title=House", {
    headers: { "X-Writer": "1", "Content-Type": "application/octet-stream" },
    data: pictures.jpeg,
  });
  const { id } = await upload.json();
  const note = (n: number, text: string) =>
    `<span data-footnote="footnote-${n}">${text}</span>`;
  await desk.edit((p) => {
    const [one, two] = p.acts[0].chapters[0].scenes;
    one.body =
      `<p>The lantern${note(1, "An <em>oil</em> lamp.")} went out.</p>` +
      figure(id, { alt: "A house", caption: "Before the storm", width: 50 });
    two.body = `<p>Nobody lit it${note(2, "Not that night.")} again.</p>`;
  });
  const { url: address } = await link(desk, {
    role: "commenter",
    name: "Rita",
    chapters: ["c1"],
  });
  const rita = await guest(browser, { viewport: { width: 390, height: 844 } });
  const problems: string[] = [];
  rita.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await rita.goto(address);
  const picture = rita.getByRole("img", { name: "A house" });
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      picture.evaluate(
        (x) => (x as unknown as { naturalWidth: number }).naturalWidth,
      ),
    )
    .toBe(60);
  await expect(rita.getByText("Before the storm")).toBeVisible();

  // Numbers go on through the chapter, lead to the notes and back.
  const notes = rita.getByRole("list", { name: "Footnotes" });
  await expect(notes.getByRole("listitem")).toHaveText([
    /An oil lamp\./,
    /Not that night\./,
  ]);
  await expect(notes.getByRole("listitem").first()).toHaveCSS(
    "text-align",
    // Some browsers give the side that "start" stands for.
    /^(start|left)$/,
  );
  await named(rita, "Footnote 2").press("Enter");
  await expect(notes.getByRole("listitem").nth(1)).toBeFocused();
  await named(rita, "Back to footnote 2 in the text").click();
  await expect(named(rita, "Footnote 2")).toBeFocused();

  // A passage around a number is quoted without it.
  await rita.evaluate(() => {
    const [paragraph] = document.querySelectorAll("[data-scene] p");
    getSelection()!.selectAllChildren(paragraph);
  });
  await named(rita, "Comment on this passage").click();
  await rita.getByPlaceholder("Add a comment").fill("Who put it out?");
  await rita.keyboard.press("Control+Enter");
  await expect(thread(rita, "Rita")).toContainText("Who put it out?");
  const saved = await desk.project();
  expect(saved.acts[0].chapters[0].scenes[0].comments![0].quote).toBe(
    "The lantern went out.",
  );
  expect(problems).toEqual([]);
  expect(
    await rita.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await rita.context().close();
});
