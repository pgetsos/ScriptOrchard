import type { Browser, Page } from "@playwright/test";
import { expect, test, type Desk } from "./desk";
import { figure, pictures } from "./illustrated";

// WebKit lets a service worker answer before a test can.
test.use({ serviceWorkers: "block" });

const named = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const scene = async (desk: Desk) =>
  (await desk.project()).acts[0].chapters[0].scenes[0];
const note = (n: number, text: string) =>
  `<span data-footnote="footnote-${n}">${text}</span>`;
/** Selects from one word to another, in the editor or on the reading page. */
async function select(page: Page, root: string, from: string, to: string) {
  await page.evaluate(
    ([root, from, to]) => {
      const box = document.querySelector<HTMLElement>(root)!;
      const find = (word: string) => {
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let x = walker.nextNode(); x; x = walker.nextNode()) {
          const at = x.textContent!.indexOf(word);
          if (at >= 0) return [x, at] as const;
        }
        throw Error("No " + word);
      };
      const [first, start] = find(from),
        [last, end] = find(to);
      box.focus();
      getSelection()!.setBaseAndExtent(first, start, last, end + to.length);
    },
    [root, from, to],
  );
  await page.waitForTimeout(200);
}
async function reader(desk: Desk, browser: Browser) {
  const made = await desk.page.request.post(desk.url + "api/links", {
    headers: { "X-Writer": "1" },
    data: { role: "commenter", name: "Rita" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const page = await (await browser.newContext()).newPage();
  await page.goto(desk.url + "read#" + (await made.json()).token);
  await expect(page.locator("[data-scene]").first()).toBeVisible();
  return page;
}
async function comment(page: Page, words: string) {
  const field = page.getByPlaceholder("Add a comment");
  await field.fill(words);
  await page.keyboard.press("ControlOrMeta+Enter");
  // It is empty once the server has answered.
  await expect(field).toHaveValue("");
  await expect(
    page.getByRole("article", { name: /Comment by/ }).filter({
      hasText: words,
    }),
  ).toBeVisible();
}
/** The words that a comment is drawn on, without the number of a footnote. */
const drawn = (page: Page) =>
  page.locator(".tiptap .annotation").evaluateAll((marks) =>
    marks
      .map((x) => {
        const copy = x.cloneNode(true) as Element;
        for (const n of copy.querySelectorAll(".footnote-number")) n.remove();
        return copy.matches(".footnote-number") ? "" : copy.textContent;
      })
      .join(""),
  );

test("a comment on a passage with a footnote stays on it for everybody", async ({
  desk,
  browser,
}) => {
  const { page } = desk;
  const body =
    `<p>First line.</p><p>The lantern${note(1, "An <em>oil</em> lamp.")} went out.</p>` +
    `<p>Nobody${note(2, "Not even Anna.")} lit it again.</p>`;
  await desk.scenes({ body });
  await select(page, ".tiptap", "lantern", "went");
  await named(page, "Comment").click();
  await comment(page, "Which one?");
  await expect.poll(() => drawn(page)).toBe("lantern went");
  const [first] = (await scene(desk)).comments!;
  expect(first.quote.replace(/\s+/g, " ")).toBe("lantern went");
  // Commenting left the text alone.
  expect((await scene(desk)).body).toBe(body);

  // The reader sees it, and comments over two paragraphs and a footnote.
  const rita = await reader(desk, browser);
  await named(rita, /^Comments/).click();
  await expect(rita.getByText("Which one?")).toBeVisible();
  await select(rita, "[data-scene]", "out.", "lit");
  await named(rita, "Comment on this passage").click();
  await comment(rita, "Too dark.");
  const quote = (await scene(desk)).comments!.at(-1)!;
  expect(quote.quote).toBe("out. Nobody lit");
  await expect.poll(() => drawn(page)).toBe("lantern wentout.Nobody lit");

  // Both stay where they are while somebody writes and adds a note above.
  await page.locator(".tiptap > p").first().click();
  await page.waitForTimeout(200);
  await page.keyboard.press("End");
  await page.keyboard.type(" It was late, and it rained.");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(page.getByRole("dialog", { name: "Footnote 1" })).toBeVisible();
  await page.keyboard.type("Before.");
  await page.keyboard.press("Escape");
  await desk.saved();
  await expect.poll(() => drawn(page)).toBe("lantern wentout.Nobody lit");
  await expect(
    page.locator(".tiptap > p").nth(1).locator(".annotation").first(),
  ).toContainText("lantern");
  // Readers get the new text, and the comments with their passages.
  await rita.reload();
  await expect(rita.getByText("It was late")).toBeVisible();
  await named(rita, /^Comments/).click();
  await expect(rita.getByText("Too dark.")).toBeVisible();
  await expect(rita.locator("[data-note]")).toHaveText(["1", "2", "3"]);
  await rita.context().close();
});

test("a comment on a caption is found in the editor", async ({
  desk,
  browser,
}) => {
  const { page, url } = desk;
  const upload = await page.request.post(url + "api/media?title=House", {
    headers: { "X-Writer": "1", "Content-Type": "application/octet-stream" },
    data: pictures.jpeg,
  });
  const { id } = await upload.json();
  await desk.scenes({
    body:
      figure(id, { alt: "A house" }) +
      figure(id, { alt: "A house", caption: "Before the storm" }) +
      "<p>The storm.</p><p>The storm.</p>",
  });
  const rita = await reader(desk, browser);
  await select(rita, "[data-scene] p:last-of-type", "The", "storm");
  await named(rita, "Comment on this passage").click();
  await comment(rita, "Again?");
  await select(rita, "[data-scene]", "Before", "the");
  await named(rita, "Comment on this passage").click();
  await comment(rita, "When?");
  await expect(page.locator(".tiptap figcaption .annotation")).toHaveText(
    "Before the",
  );
  // Of two passages that are alike, the one that was meant is marked.
  await expect(page.locator(".tiptap > p .annotation")).toHaveCount(1);
  await expect(page.locator(".tiptap > p").last()).toContainText("The storm");
  await expect(
    page.locator(".tiptap > p").last().locator(".annotation"),
  ).toHaveCount(1);
  await rita.context().close();
});

test("footnotes work in a text from right to left", async ({
  desk,
  browser,
}) => {
  const { page } = desk;
  await desk.scenes({
    body: `<p>انطفأ المصباح${note(1, "مصباح زيت.")} في الليل.</p>`,
  });
  await desk.edit((p) => (p.language = "ar"));
  await expect(page.locator(".tiptap > p")).toHaveCSS("direction", "rtl");
  await page.locator(".tiptap .footnote-number").click();
  const card = page.getByRole("dialog", { name: "Footnote 1" }),
    text = card.getByRole("textbox", { name: "Footnote 1 text" });
  await expect(text).toHaveAttribute("lang", "ar");
  await expect(text).toHaveCSS("direction", "rtl");
  await expect(card.getByRole("button", { name: "Remove" })).toHaveCSS(
    "direction",
    "ltr",
  );
  await text.press("End");
  await page.keyboard.type(" قديم");
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await scene(desk)).body)
    .toBe(`<p>انطفأ المصباح${note(1, "مصباح زيت. قديم")} في الليل.</p>`);

  // The number stands behind its word: to the left of it.
  const rita = await reader(desk, browser);
  for (const [where, root, number] of [
    [page, ".tiptap", ".footnote-number"],
    [rita, "[data-scene]", "[data-note]"],
  ] as const)
    expect(
      await where.evaluate(
        ([root, number]) => {
          const mark = document.querySelector(root + " " + number)!,
            range = document.createRange();
          range.selectNodeContents(
            document.querySelector(root + " p")!.firstChild!,
          );
          return (
            mark.getBoundingClientRect().right <=
            range.getBoundingClientRect().left + 3
          );
        },
        [root, number],
      ),
      root,
    ).toBe(true);
  const notes = rita.getByRole("list", { name: "Footnotes" });
  await expect(notes.getByRole("listitem")).toHaveCSS("direction", "rtl");
  await rita.context().close();
});
