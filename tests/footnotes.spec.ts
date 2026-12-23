import type { CDPSession, Page } from "@playwright/test";
import { cleanHtml } from "../shared/clean";
import { noteParts } from "../shared/noteParts";
import { htmlNotes, htmlText } from "../shared/text";
import { expect, test, type Desk } from "./desk";
import { png } from "./figures-and-notes";

const note = (n: number, text: string) =>
  `<span data-footnote="note-000${n}">${text}</span>`;
const body = async (desk: Desk, scene = 0) =>
  (await desk.project()).acts[0].chapters[0].scenes[scene].body;
const notes = async (desk: Desk) => htmlNotes(await body(desk));
const words = async (desk: Desk) => htmlText(await body(desk)).trim();
const card = (page: Page, n = 1) =>
  page.getByRole("dialog", { name: "Footnote " + n, exact: true });
const number = (page: Page, n = 1) =>
  page.locator(".tiptap .footnote-number", { hasText: String(n) });
/** Presses keys like a person, who leaves the browser time to follow. */
async function press(page: Page, ...keys: string[]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
}
const times = (n: number, key: string) => Array.from({ length: n }, () => key);
async function endOf(page: Page, paragraph: number) {
  await page
    .locator(".tiptap > p")
    .nth(paragraph)
    .click({ position: { x: 2, y: 8 } });
  await page.waitForTimeout(120);
  await press(page, "End");
}

test("a footnote is written, edited and removed with the keyboard", async ({
  desk,
}) => {
  const { page, text } = desk;
  await desk.scenes({ body: "<p>The lantern went out.</p><p>Anna slept.</p>" });
  await endOf(page, 0);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(card(page)).toBeVisible();
  await page.keyboard.type('A "storm" lantern, ');
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.type("probably");
  await page.keyboard.press("Escape");
  await expect(card(page)).toBeHidden();
  // The caret is back in the text, behind the number.
  await page.keyboard.type(" She slept on.");
  await expect
    .poll(async () => (await body(desk)).replace(/="[^"]+"/, ""))
    .toBe(
      "<p>The lantern went out.<span data-footnote>A “storm” lantern, <em>probably</em></span> She slept on.</p><p>Anna slept.</p>",
    );
  expect(cleanHtml(await body(desk))).toBe(await body(desk));
  // An earlier note takes the first number.
  await text.press("ControlOrMeta+Home");
  await press(page, ...times(3, "ArrowRight"));
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.keyboard.type("First.");
  await page.keyboard.press("Escape");
  await expect(number(page, 2)).toHaveCount(1);
  expect(await words(desk)).toBe(
    "The lantern went out. She slept on.\n\nAnna slept.",
  );
  // From the number: Enter opens it, and the next one is a button away.
  await press(page, "ArrowLeft", "Enter");
  await expect(card(page, 1)).toBeVisible();
  await page.getByRole("button", { name: "Next footnote" }).click();
  await expect(card(page, 2)).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(card(page, 2)).toBeHidden();
  await expect.poll(async () => (await notes(desk)).length).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await notes(desk)).length).toBe(2);
  // A note without words is not kept.
  await endOf(page, 1);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(card(page, 3)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tiptap .footnote-number")).toHaveCount(2);
});

test("notes stay whole while the text around them changes", async ({
  desk,
}) => {
  const { page } = desk;
  const start = `<p>One lantern${note(1, "First note.")} and one door${note(2, "Second note.")} stood there.</p><p>End.</p>`;
  await desk.scenes({ body: start });
  const whole = async () => (await notes(desk)).map((x) => x.id + " " + x.text);
  const both = ["note-0001 First note.", "note-0002 Second note."];
  // Split right behind a note, and join again.
  await endOf(page, 0);
  await press(page, "Home", ...times(13, "ArrowRight"), "Enter");
  await expect(page.locator(".tiptap > p")).toHaveCount(3);
  await page.keyboard.type("Then");
  await expect
    .poll(() => body(desk))
    .toBe(
      `<p>One lantern${note(1, "First note.")}</p><p>Then and one door${note(2, "Second note.")} stood there.</p><p>End.</p>`,
    );
  await press(page, ...times(5, "Backspace"));
  await expect.poll(() => body(desk)).toBe(start);
  // The next Backspace only selects the note, and typing goes behind it.
  await page.keyboard.press("Backspace");
  await expect(
    page.locator(".footnote-number.ProseMirror-selectednode"),
  ).toHaveCount(1);
  await page.keyboard.type("!");
  await expect.poll(() => words(desk)).toContain("One lantern! and one door");
  expect(await whole()).toEqual(both);
  // Now it goes, and Undo brings it back as it was.
  await press(page, ...times(3, "Backspace"));
  await expect.poll(whole).toEqual([both[1]]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(whole).toEqual(both);
});

test("find, replace and proofreading reach into notes", async ({ desk }) => {
  const { page } = desk;
  const media = await page.request.post(desk.url + "api/media?title=x", {
    headers: {
      "X-Writer": "1",
      "Content-Type": "application/octet-stream",
    },
    data: png(20, 10),
  });
  const { id } = await media.json();
  await desk.scenes({
    body: `<p>The lan${note(1, "A brass lantern, <em>probabbly</em>.")}tern went out.</p><figure><img src="/api/media/${id}" alt="The lantern"></figure><p>End.</p>`,
  });
  await endOf(page, 1);
  await page.keyboard.press("ControlOrMeta+h");
  await page.getByRole("searchbox", { name: "Find in scene" }).fill("lantern");
  const bar = page.getByRole("search", { name: "Find in scene" });
  await expect(bar.locator("output")).toHaveText("1 of 3");
  // The first press shows the match that is marked, the next goes on.
  await press(page, "Enter", "Enter");
  await expect(bar).toContainText("In a footnote: A brass lantern, probabbly.");
  await page.keyboard.press("Enter");
  await expect(bar).toContainText(
    "In the description of a picture: The lantern",
  );
  await bar.getByRole("textbox", { name: "Replace in scene" }).fill("lamp");
  await bar.getByRole("button", { name: "Replace all" }).click();
  await expect
    .poll(() => body(desk))
    .toBe(
      `<p>The lamp${note(1, "A brass lamp, <em>probabbly</em>.")} went out.</p><figure><img src="/api/media/${id}" alt="The lamp"></figure><p>End.</p>`,
    );
  await page.keyboard.press("Escape");
  await page.keyboard.press("F7");
  const review = page.getByRole("region", { name: /Proofread/ });
  await expect(review).toContainText("In a footnote.");
  await review.getByRole("button", { name: "probably", exact: true }).click();
  await expect
    .poll(async () => (await notes(desk))[0].text)
    .toBe("A brass lamp, probably.");
  await page.keyboard.press("ControlOrMeta+z");
});

test("two writers share a paragraph with a note and a picture", async ({
  desk,
}) => {
  test.setTimeout(90_000);
  const { page } = desk;
  await desk.scenes({
    body: `<p>The lantern${note(1, "A note.")} went out.</p><p>End.</p>`,
  });
  const other = await desk.join("Bo", "editor");
  await expect(other.locator(".tiptap .footnote-number")).toHaveCount(1);
  // One writes in the note, the other around it.
  await number(page).click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.type(" Written by one.");
  await endOf(other, 0);
  await other.keyboard.type(" Written by two.");
  const both = `<p>The lantern${note(1, "A note. Written by one.")} went out. Written by two.</p><p>End.</p>`;
  await expect.poll(() => body(desk), { timeout: 20_000 }).toBe(both);
  await expect(card(page)).toBeVisible();
  await expect(desk.text).toContainText("Written by two.");
  // Notes that both add at once get numbers in the order of the text.
  await page.keyboard.press("Escape");
  await endOf(page, 1);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.keyboard.type("From one.");
  await other.keyboard.press("ControlOrMeta+Alt+n");
  await expect(card(other, 2)).toBeVisible();
  await other.keyboard.type("From two.");
  await expect
    .poll(async () => (await notes(desk)).map((x) => x.text), {
      timeout: 20_000,
    })
    .toEqual(["A note. Written by one.", "From two.", "From one."]);
  await expect(card(page, 3)).toBeVisible();
  const ids = (await notes(desk)).map((x) => x.id);
  expect(new Set(ids).size).toBe(3);
});

test("work without a connection is merged with its notes", async ({
  desk,
  context,
}) => {
  test.setTimeout(90_000);
  const { page } = desk;
  await desk.scenes({
    body: `<p>The lantern${note(1, "A note.")} went out.</p><p>Rain fell.</p>`,
  });
  const other = await desk.join("Bo", "editor");
  // The card is loaded when it is needed first, which takes a connection.
  await number(page).click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await context.setOffline(true);
  await endOf(page, 1);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(card(page, 2)).toBeVisible();
  await page.keyboard.type("Written offline.");
  await page.keyboard.press("Escape");
  await page.keyboard.type(" All night.");
  await number(other).click();
  await expect(card(other)).toBeVisible();
  await other.keyboard.type(" Changed meanwhile.");
  await expect
    .poll(async () => (await notes(desk))[0].text)
    .toBe("A note. Changed meanwhile.");
  await context.setOffline(false);
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () => (await notes(desk)).map((x) => x.text), {
      timeout: 30_000,
    })
    .toEqual(["A note. Changed meanwhile.", "Written offline."]);
  expect(await words(desk)).toBe(
    "The lantern went out.\n\nRain fell. All night.",
  );

  // Both change the same words of one note. As with any text, both versions
  // are kept, and the page asks which one to use.
  await expect(number(other, 2)).toHaveCount(1);
  await context.setOffline(true);
  await number(page).click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.type(" Mine is here.");
  await page.keyboard.press("Escape");
  await number(other).click();
  await expect(card(other)).toBeVisible();
  await other.keyboard.type(" Theirs is here.");
  await other.keyboard.press("Escape");
  await expect
    .poll(async () => (await notes(desk))[0].text)
    .toBe("A note. Changed meanwhile. Theirs is here.");
  await context.setOffline(false);
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("button", { name: "Compare versions" }).click();
  const question = page.getByRole("dialog");
  for (const own of ["Theirs", "Mine"])
    await expect(question).toContainText(
      `The lantern [A note. Changed meanwhile. ${own} is here.] went out.`,
    );
  // Written anew as plain text, the passage would lose its note.
  await expect(
    question.getByRole("button", { name: "Write it anew" }),
  ).toHaveCount(0);
  await question.getByRole("button", { name: "Keep both" }).click();
  await expect
    .poll(async () => (await notes(desk)).map((x) => x.text))
    .toEqual([
      "A note. Changed meanwhile. Theirs is here.",
      "A note. Changed meanwhile. Mine is here.",
      "Written offline.",
    ]);
  const ids = (await notes(desk)).map((x) => x.id);
  expect(new Set(ids).size).toBe(3);
});

test("opening a scene with notes and pictures changes nothing", async ({
  desk,
}) => {
  const { page, text } = desk;
  const id = "00000000-missing";
  const old = [
    // Written by hand or by an import, in ways the editor would not choose.
    `<p>a</p><figure data-align="center" data-width="100"><img alt="x" src="/api/media/${id}"></figure>`,
    `<p>b<span data-footnote="note-0001"></span></p><p></p>`,
    `<figure><img src="/api/media/${id}"><figcaption></figcaption></figure>`,
    `<p>c<span data-footnote="note-0002">x<br>y</span><strong><span data-footnote="note-0003">z</span></strong></p>`,
  ];
  await desk.scenes(...old.map((body, i) => ({ title: "Scene " + i, body })));
  const before = await desk.project();
  for (let i = old.length - 1; i >= 0; i--) {
    await page
      .getByRole("complementary", { name: "Workspace navigation" })
      .getByRole("button", { name: "Scene " + i, exact: true })
      .click();
    await expect(text).toContainText("abxc"[i] === "x" ? "" : "abxc"[i]);
    await text.click();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(500);
  }
  await expect(page.locator(".picture-gone:visible").first()).toContainText(
    "This picture is missing.",
  );
  await page.waitForTimeout(1000);
  expect((await desk.project()).acts).toEqual(before.acts);
  expect(old.map((_, i) => before.acts[0].chapters[0].scenes[i].body)).toEqual(
    old,
  );
});

test("writing elsewhere in a stored scene leaves its note and picture as they were", async ({
  desk,
}) => {
  const { page, text } = desk;
  const { id } = await (
    await page.request.post(desk.url + "api/media?title=Lantern", {
      headers: {
        "X-Writer": "1",
        "Content-Type": "application/octet-stream",
      },
      data: png(60, 30),
    })
  ).json();
  const kept = `<p>The lantern<span data-footnote="11111111-aaaa-bbbb">Lit by <em>Anna</em>.</span> went out.</p><figure data-width="60" data-align="center"><img src="/api/media/${id}" alt="A lantern" width="60" height="30"><figcaption>The <strong>harbour</strong></figcaption></figure>`;
  await desk.scenes({ body: `<p>Night.</p>${kept}<p>End.</p>` });
  await expect(page.locator(".tiptap figure img")).toBeVisible();
  await text.locator("p").first().click();
  await press(page, "End");
  await page.keyboard.type(" Rain.");
  await text.locator("p").last().click();
  await press(page, "End");
  await page.keyboard.type(" Really.");
  const all = `<p>Night. Rain.</p>${kept}<p>End. Really.</p>`;
  await expect.poll(() => body(desk)).toBe(all);
  await desk.reload();
  await expect(page.locator(".tiptap figure img")).toBeVisible();
  await expect(text).toContainText("End. Really.");
  await text.locator("p").first().click();
  await press(page, "End");
  await page.keyboard.type(" Wind.");
  await expect.poll(() => body(desk)).toBe(all.replace("Rain.", "Rain. Wind."));
});

test("an input method writes beside, over and in a note", async ({
  desk,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium plays an input method");
  const { page } = desk;
  await desk.scenes({
    body: `<p>灯火${note(1, "注")}消えた</p><p>終</p>`,
  });
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const compose = async (...steps: string[]) => {
    for (const text of steps) {
      await cdp.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
      await page.waitForTimeout(40);
    }
    await cdp.send("Input.insertText", { text: steps.at(-1)! });
  };
  await desk.text.press("ControlOrMeta+Home");
  await press(page, "ArrowRight", "ArrowRight");
  await compose("が", "が");
  // Selected, the note stays, and the word goes behind it.
  await press(page, "ArrowRight");
  await expect(
    page.locator(".footnote-number.ProseMirror-selectednode"),
  ).toHaveCount(1);
  await compose("に", "には");
  await expect
    .poll(() => body(desk))
    .toBe(`<p>灯火が${note(1, "注")}には消えた</p><p>終</p>`);
  await number(page).click();
  await page.keyboard.press("End");
  await compose("k", "か", "書く");
  await expect.poll(async () => (await notes(desk))[0].text).toBe("注書く");
});

test("right-to-left text has its notes and pictures in place", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.edit((p) => {
    p.language = "he";
    Object.assign(p.acts[0].chapters[0].scenes[0], {
      html: true,
      body: "<p>הפנס כבה.</p><p>סוף.</p>",
    });
  });
  await endOf(page, 0);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.keyboard.type("פנס ישן");
  await expect(page.locator(".footnote-text")).toHaveCSS("direction", "rtl");
  await page.keyboard.press("Escape");
  await page.keyboard.type(" שקט.");
  await expect.poll(() => words(desk)).toBe("הפנס כבה. שקט.\n\nסוף.");
  const box = await number(page).boundingBox(),
    line = await page.locator(".tiptap > p").first().boundingBox();
  // The number stands left of the words before it.
  expect(box!.x).toBeGreaterThan(line!.x + line!.width / 2);
});

test("readers open notes and see pictures, and change nothing", async ({
  desk,
}) => {
  const { page } = desk;
  const media = await page.request.post(desk.url + "api/media?title=x", {
    headers: {
      "X-Writer": "1",
      "Content-Type": "application/octet-stream",
    },
    data: png(20, 10),
  });
  const { id } = await media.json();
  await desk.scenes(
    { title: "One", body: `<p>First${note(1, "Note one.")} words.</p>` },
    {
      title: "Two",
      body: `<p>More${note(2, "Note <em>two</em>.")} words.</p><figure><img src="/api/media/${id}"><figcaption>Seen</figcaption></figure>`,
    },
  );
  const viewer = await desk.join("Vera", "viewer");
  await number(viewer).focus();
  await viewer.keyboard.press("Enter");
  await expect(card(viewer)).toContainText("Note one.");
  await viewer.keyboard.type("x");
  await expect(card(viewer)).toContainText("Note one.");
  await expect(
    card(viewer).getByRole("button", { name: "Remove", exact: true }),
  ).toHaveCount(0);
  await viewer.keyboard.press("Escape");
  await expect(
    viewer.getByRole("button", { name: "Describe this picture" }),
  ).toHaveCount(0);
  // The whole manuscript has them too, numbered through the chapter.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Read manuscript");
  // The search can take a moment to arrive.
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveValue(
    "Read manuscript",
  );
  await page.keyboard.press("Enter");
  const reader = page.locator(".reader");
  await reader.getByRole("button", { name: "Footnote 2", exact: true }).click();
  const second = reader
    .getByRole("list", { name: "Footnotes" })
    .getByRole("listitem")
    .nth(1);
  await expect(second).toBeFocused();
  await expect(second).toContainText("Note two.");
  await second.getByRole("button", { name: /Back to footnote 2/ }).click();
  await expect(
    reader.getByRole("button", { name: "Footnote 2", exact: true }),
  ).toBeFocused();
  await expect
    .poll(() =>
      reader
        .locator("img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(20);
  expect(noteParts(await body(desk))).toHaveLength(1);
});

test("a shared draft keeps notes, pictures and spaces until it is published", async ({
  desk,
}) => {
  const { page } = desk;
  const id = "00000000-missing";
  const figure = (alt: string) =>
    `<figure data-width="40"><img src="/api/media/${id}"${alt} width="9" height="9"><figcaption>Seen</figcaption></figure>`;
  const start = `<p>The lantern${note(1, "A <em>note</em>.")} went  out.</p>${figure("")}${figure(' alt=""')}<p>End.</p>`;
  await desk.scenes({ body: start });
  await page.getByRole("button", { name: "Co-write", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Co-write/ });
  await expect(dialog.getByText("In sync")).toBeVisible();
  const shared = dialog.getByRole("textbox", { name: "Shared scene" });
  await shared.locator("p").last().click();
  await press(page, "End");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(card(page, 2)).toBeVisible();
  await page.keyboard.type("Shared.");
  await page.keyboard.press("Escape");
  await page.keyboard.type(" Really.");
  await expect(dialog.getByText("In sync")).toBeVisible();
  await dialog.getByRole("button", { name: "Publish draft" }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () =>
      (await body(desk)).replace(/data-footnote="[^n"][^"]*"/, "new"),
    )
    .toBe(start.replace("End.", "End.<span new>Shared.</span> Really."));
});

test("a picture is described while somebody else writes above it", async ({
  desk,
}) => {
  const { page } = desk;
  const figure =
    '<figure><img src="/api/media/00000000-missing"><figcaption></figcaption></figure>';
  await desk.scenes({ body: `<p>Above.</p><p>More.</p>${figure}<p>End.</p>` });
  const ann = await desk.join("ann", "editor");
  const open = async (page: Page) => {
    await page.getByRole("button", { name: "Co-write", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Co-write/ });
    await expect(dialog.getByText("In sync")).toBeVisible();
    return dialog.getByRole("textbox", { name: "Shared scene" });
  };
  const mine = await open(page),
    hers = await open(ann);
  await mine.getByRole("button", { name: "Describe this picture" }).click();
  const dialog = page.getByRole("dialog", { name: "Picture", exact: true });
  await dialog.getByRole("textbox", { name: "Description" }).fill("A lantern");
  await hers.getByText("Above.").click();
  await ann.keyboard.press("End");
  await ann.keyboard.type(" She wrote a lot.");
  await expect(mine).toContainText("She wrote a lot.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(hers.locator("figure img")).toHaveAttribute("alt", "A lantern");
});
