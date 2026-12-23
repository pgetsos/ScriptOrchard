import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, test, type Desk } from "./desk";

// The scene editor with input methods, other writers and other directions.

/** Writes the way an input method does. Only Chromium can be told to. */
async function inputMethod(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  return {
    async compose(...steps: string[]) {
      for (const text of steps) {
        const { length } = text;
        await cdp.send("Input.imeSetComposition", {
          text,
          selectionStart: length,
          selectionEnd: length,
        });
        await page.waitForTimeout(30);
      }
    },
    choose: (text: string) => cdp.send("Input.insertText", { text }),
  };
}
/** Puts the caret at the end of a paragraph. */
async function caretAfter(page: Page, paragraph: number) {
  const p = page
    .getByRole("textbox", { name: "Scene text", exact: true })
    .locator("p")
    .nth(paragraph);
  await p.click({ position: { x: 1, y: 8 } });
  await page.waitForTimeout(100);
  await page.keyboard.press("End");
  await page.waitForTimeout(100);
}
const body = async (desk: Desk) =>
  (await desk.project()).acts[0].chapters[0].scenes[0].body;
/** A key that an input method uses. Safari sends the last one as `late`. */
const imeKey = (page: Page, key: string, late = false) =>
  page.evaluate(
    ([key, late]) => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...(late ? { keyCode: 229 } : { isComposing: true }),
        }),
      );
    },
    [key, late] as const,
  );

test.describe("input methods", () => {
  test.skip(({ browserName }) => browserName !== "chromium");

  test("a word being composed survives what happens around it", async ({
    desk,
  }) => {
    const { page } = desk;
    await page.evaluate(() =>
      localStorage.setItem(
        "desk-v1",
        JSON.stringify({ highlight: "Sentence" }),
      ),
    );
    await desk.scenes({
      title: "One",
      body: "<p>The tide turned.</p><p>Anna slept.</p>",
    });
    const other = await desk.join("friend", "editor");
    const theirs = other.getByRole("textbox", {
      name: "Scene text",
      exact: true,
    });
    await expect(theirs).toContainText("Anna slept.");
    await caretAfter(page, 0);
    await page.evaluate(() => {
      const events: string[] = ((window as any).composed = []);
      const text = document.querySelector(".tiptap")!;
      for (const type of ["compositionstart", "compositionend"])
        text.addEventListener(type, () => events.push(type));
    });
    const ime = await inputMethod(page);
    await ime.compose("に", "にh", "にほ");
    await caretAfter(other, 1);
    await other.keyboard.type(" Bo did not.");
    // Also in the very paragraph that has the unfinished word.
    await other.keyboard.press("Control+Home");
    await page.waitForTimeout(100);
    // In one go: half a word next to "The" would be a change of that sentence,
    // which both changed then, and somebody would have to choose.
    await other.keyboard.insertText("Rain fell. ");
    await expect
      .poll(() => body(desk), { timeout: 15000 })
      .toMatch(/^<p>Rain fell\. .*Bo did not\./);
    // Long enough for this page to hear about it.
    await page.waitForTimeout(1500);
    await ime.compose("にほん", "日本");
    await expect(desk.text).toContainText("The tide turned.日本");
    expect(await page.evaluate(() => (window as any).composed)).toEqual([
      "compositionstart",
    ]);
    await ime.choose("日本");
    await expect(desk.text).toContainText("Bo did not.");
    await page.keyboard.type("!");
    const both =
      "<p>Rain fell. The tide turned.日本!</p><p>Anna slept. Bo did not.</p>";
    await expect.poll(() => body(desk), { timeout: 15000 }).toBe(both);
    await expect(theirs).toContainText("日本!");
    expect(await body(desk)).toBe(both);
    expect(
      (await desk.project()).acts[0].chapters[0].scenes[0].drafts ?? [],
    ).toEqual([]);
  });

  test("keys of an input method don't choose or close anything", async ({
    desk,
  }) => {
    const { page } = desk;
    await desk.edit((p) => {
      Object.assign(p.acts[0].chapters[0].scenes[0], {
        html: true,
        body: "<p>Tide and tide.</p>",
      });
      p.entries = ["日本", "Nihal"].map((title, i) => ({
        id: "e" + i,
        title,
        category: "Characters",
        tags: [],
        aliases: ["にほん"],
        body: "",
        always: false,
        manual: false,
      }));
    });
    // Typography waits for the finished word, and still works after it.
    await caretAfter(page, 0);
    const ime = await inputMethod(page);
    await ime.compose("え", "絵");
    await ime.choose("絵");
    await page.keyboard.type(" -- ...");
    await expect(desk.text).toHaveText("Tide and tide.絵 — …");

    // The list of names shows what fits, and leaves Enter to the word.
    await page.keyboard.type(" @");
    await ime.compose("に", "にほ");
    const names = page.getByRole("listbox", { name: "Codex suggestions" });
    await expect(names.getByRole("option")).toHaveCount(2);
    for (const key of ["Enter", "ArrowDown", "Escape"]) await imeKey(page, key);
    await expect(names.getByRole("option").first()).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(desk.text.locator("[data-codex]")).toHaveCount(0);
    await ime.choose("にほ");
    await page.keyboard.press("Enter");
    await expect(desk.text.locator("[data-codex]")).toHaveCount(1);

    // Find in the scene.
    await page.keyboard.press("Control+f");
    await page.keyboard.type("tide");
    const bar = page.getByRole("search", { name: "Find in scene" });
    await expect(bar.locator("output")).toHaveText("1 of 2");
    for (const late of [false, true]) {
      await imeKey(page, "Enter", late);
      await imeKey(page, "Escape", late);
    }
    await expect(bar.locator("output")).toHaveText("1 of 2");
    // The first Enter goes to the match that is shown, the second one on.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(bar.locator("output")).toHaveText("2 of 2");
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);

    // Search and jump.
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("combobox", { name: /^Search/ });
    await palette.fill("Board");
    await imeKey(page, "Enter");
    await imeKey(page, "Enter", true);
    await expect(palette).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main", { name: "Board" })).toBeVisible();
  });
});

test("the caret stays at its words when somebody else writes", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({
    title: "One",
    body: "<p>The tide turned.</p><p>Anna slept.</p>",
  });
  const other = await desk.join("friend", "editor");
  await caretAfter(page, 1);
  await page.keyboard.type(" Bo");
  await desk.saved();
  await expect(other.locator(".tiptap")).toContainText("Anna slept. Bo");
  await caretAfter(other, 0);
  await other.keyboard.type(" Rain fell for days.");
  await expect(desk.text).toContainText("Rain fell for days.", {
    timeout: 15000,
  });
  await page.keyboard.type(" woke.");
  const both =
    "<p>The tide turned. Rain fell for days.</p><p>Anna slept. Bo woke.</p>";
  await expect.poll(() => body(desk), { timeout: 15000 }).toBe(both);
  // Undo takes back what was written here, not what the other one wrote.
  for (let i = 0; i < 6; i++) await page.keyboard.press("Control+z");
  await expect(desk.text.locator("p").last()).toHaveText("Anna slept.");
  await expect(desk.text).toContainText("Rain fell for days.");
});

test.describe("before a cursor is known", () => {
  // It would answer these requests itself.
  test.use({ serviceWorkers: "block" });

  test("undo leaves what somebody else wrote", async ({ desk }) => {
    const { page } = desk;
    await desk.scenes({
      title: "One",
      body: "<p>The tide turned.</p><p>Anna slept.</p>",
    });
    await page.route("**/api/live?*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), names: [], cursors: [] },
      });
    });
    const other = await desk.join("friend", "editor");
    await caretAfter(page, 1);
    await page.keyboard.type(" Bo woke.");
    await desk.saved();
    await expect(other.locator(".tiptap")).toContainText("Bo woke.");
    await caretAfter(other, 0);
    await other.keyboard.insertText(" Rain fell.");
    await expect(desk.text).toContainText("Rain fell.");
    await page.keyboard.press("Control+z");
    await expect(desk.text.locator("p").last()).toHaveText("Anna slept.");
    await page.keyboard.press("Control+z");
    await expect(desk.text).toContainText("Rain fell.");
    const left = "<p>The tide turned. Rain fell.</p><p>Anna slept.</p>";
    await expect.poll(() => body(desk)).toBe(left);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test("Redo with nothing left to redo changes nothing", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ title: "One", body: "<p>Rain.</p>" });
  // A small "z" is what browsers send on a Mac, and with Caps Lock.
  const redoTooOften = async (text: Locator) => {
    await text.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" More.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(text).toHaveText("Rain.");
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await expect(text).toHaveText("Rain. More.");
    }
    await page.keyboard.press("ControlOrMeta+z");
    await expect(text).toHaveText("Rain.");
  };
  await redoTooOften(desk.text);
  await page.getByRole("button", { name: "Co-write", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("In sync")).toBeVisible();
  await redoTooOften(dialog.locator(".tiptap"));
});

test.describe("while a shared draft opens", () => {
  // A service worker would answer some requests itself.
  test.use({ serviceWorkers: "block" });
  test("a click is enough to write in it", async ({ desk }) => {
    const { page } = desk;
    await desk.scenes({ title: "One", body: "<p>Rain.</p><p>Snow.</p>" });
    // The first draft is there, so the text is on the screen while this waits.
    let open = () => {};
    const held = new Promise<void>((done) => (open = done));
    await page.route("**/api/room/**", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await page.getByRole("button", { name: "Co-write", exact: true }).click();
    const dialog = page.getByRole("dialog"),
      text = dialog.locator(".tiptap");
    await text.getByText("Snow.").click();
    await expect(text).toHaveAttribute("aria-readonly", "true");
    open();
    await expect(dialog.getByText("In sync")).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.type(" More.");
    await expect(text.locator("p").last()).toHaveText("Snow. More.");
  });
});

test("every paragraph has its own direction", async ({ desk }) => {
  const { page } = desk;
  const html =
    "<p>The door said:</p><p>ברוכים הבאים</p><p>* * *</p>" +
    "<ul><li><p>אחת</p></li><li><p>two</p></li></ul>" +
    "<blockquote><p>مرحبا</p></blockquote><p>End.</p>";
  await desk.scenes({ title: "שלום", body: html });
  const directions = () =>
    desk.text
      .locator("p, ul, blockquote")
      .evaluateAll((all) =>
        all.map((x) => x.textContent + ":" + getComputedStyle(x).direction),
      );
  const own = [
    "The door said::ltr",
    "ברוכים הבאים:rtl",
    "* * *:ltr",
    "אחתtwo:rtl",
    "אחת:rtl",
    "two:ltr",
    "مرحبا:rtl",
    "مرحبا:rtl",
    "End.:ltr",
  ];
  expect(await directions()).toEqual(own);
  // Hebrew starts at the right edge of the text.
  expect(
    await desk.text
      .locator("p")
      .nth(1)
      .evaluate((p) => {
        const range = document.createRange();
        range.selectNodeContents(p);
        const right = Math.max(
          ...[...range.getClientRects()].map((r) => r.right),
        );
        return Math.round(p.getBoundingClientRect().right - right);
      }),
  ).toBeLessThan(3);
  // In a Hebrew project, text without letters starts on the right as well.
  await desk.edit((p) => {
    p.language = "he";
  });
  own[2] = "* * *:rtl";
  await expect.poll(directions).toEqual(own);
  await expect(page.locator(".prose")).toHaveAttribute("lang", "he");
  // A new paragraph follows as soon as it has a letter.
  await caretAfter(page, 0);
  await page.keyboard.press("Enter");
  const fresh = desk.text.locator("p").nth(1);
  await expect(fresh).toHaveCSS("direction", "rtl");
  await page.keyboard.type("«W");
  await expect(fresh).toHaveCSS("direction", "ltr");
  await page.keyboard.type("elcome»");
  await desk.saved();
  // Nothing of it is stored, so exports and other writers see plain text.
  expect(await body(desk)).toBe(
    html.replace("said:</p>", "said:</p><p>«Welcome»</p>"),
  );
});

test("opening a scene changes nothing", async ({ desk }) => {
  const { page } = desk;
  const list = "<p>List:</p><ul><li><p>One</p></li></ul>";
  await desk.scenes(
    { title: "One", body: list },
    { title: "Two", body: "<p>Anna slept.</p>" },
  );
  await desk.text.click();
  await page.keyboard.press("ArrowUp");
  // Longer than it takes to save by itself.
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Next Scene" }).click();
  await expect(desk.text).toHaveText("Anna slept.");
  await desk.saved();
  expect(await body(desk)).toBe(list);
  await page.getByRole("button", { name: "Previous Scene" }).click();
  await expect(desk.text).toContainText("List:");
  await desk.text.locator("li").click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(() => body(desk)).toContain("<p>One!</p>");
});

test("opening a scene from a wrapped file changes nothing", async ({
  desk,
}) => {
  const { page } = desk;
  const file = "<p>The  tide\nturned. </p>\n<ul>\n  <li><p>One</p></li>\n</ul>";
  await desk.scenes(
    { title: "One", body: file },
    { title: "Two", body: "<p>Anna slept.</p>" },
  );
  const stored = await body(desk);
  await desk.text.click();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Next Scene" }).click();
  await expect(desk.text).toHaveText("Anna slept.");
  await desk.saved();
  expect(await body(desk)).toBe(stored);
});

test("spaces stay as somebody typed them", async ({ desk }) => {
  const { page } = desk;
  // The second paragraph comes from a file that was wrapped.
  const wrapped = "<p>One\n  line.\n</p>\n<ul>\n  <li><p>Item</p></li>\n</ul>";
  await desk.scenes({ title: "One", body: "<p>Anna</p>" + wrapped });
  await expect(
    desk.text.locator("br:not(.ProseMirror-trailingBreak)"),
  ).toHaveCount(0);
  const paragraph = desk.text.locator("p").first();
  await caretAfter(page, 0);
  await page.keyboard.type(" said  hello ");
  await desk.saved();
  // Somebody else writes in the pause after a word.
  const other = await desk.join("friend", "editor");
  await other
    .getByRole("textbox", { name: "Scene text", exact: true })
    .locator("li")
    .click();
  await other.keyboard.press("End");
  await other.keyboard.type(" two");
  await expect(desk.text.locator("li")).toHaveText("Item two");
  await page.keyboard.type("again");
  await desk.saved();
  const text = () => paragraph.evaluate((p) => p.textContent);
  expect(await text()).toBe("Anna said  hello again");
  const stored = await body(desk);
  expect(stored).toContain("<p>Anna said  hello again</p><p>One line.</p>");
  await page.reload();
  await expect(paragraph).toContainText("again");
  expect(await text()).toBe("Anna said  hello again");
  await desk.text.locator("li").click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect.poll(() => body(desk)).toBe(stored.replace("two", "two!"));
});

test("readers see the tools they can use", async ({ desk }) => {
  await desk.scenes({
    title: "One",
    body: "<p>The tide turned.</p>",
    comments: [
      {
        id: "c",
        quote: "tide",
        from: 5,
        body: "Which one?",
        author: "Anna",
        resolved: false,
      },
    ],
  });
  const view = await desk.join("reader", "viewer");
  const button = (name: string) =>
    view.getByRole("button", { name, exact: true });
  await expect(button("Focus mode")).toBeVisible();
  // The server keeps comments, drafts and history from readers, and nothing
  // here may offer them.
  for (const name of [
    "Undo",
    "Bold",
    "Quote",
    "Co-write this scene",
    "Writing assistant",
    "Scene comments",
    "Scene comments, 1 open",
    "Revision history",
  ])
    await expect(button(name)).toHaveCount(0);
  await button("More writing tools").click();
  await expect(view.getByRole("menuitem")).toHaveText([
    /^Find and replace/,
    /^Read aloud/,
  ]);
  await view.keyboard.press("Escape");
  await expect(view.getByText("Which one?")).toHaveCount(0);
});

test("every button on the page has a name", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes(
    { title: "One", body: "<p>The tide turned.</p>" },
    { title: "Two", body: "<p>Anna slept.</p>" },
  );
  await page.getByRole("button", { name: "Split editor" }).click();
  await desk.text.click();
  await page.keyboard.press("Control+h");
  await page.keyboard.type("tide");
  await desk.text.press("Control+a");
  await expect(page.locator(".selection-bar").first()).toBeVisible();
  const nameless = await page
    .locator("button, a[href], input, select, textarea, [role=separator]")
    .evaluateAll((all) =>
      all
        .filter((x) => x.checkVisibility())
        .filter(
          (x) =>
            !(
              x.getAttribute("aria-label") ||
              x.getAttribute("title") ||
              x.getAttribute("placeholder") ||
              x.getAttribute("aria-labelledby") ||
              (x as HTMLInputElement).labels?.length ||
              x.textContent!.trim()
            ),
        )
        .map((x) => x.outerHTML.slice(0, 160)),
    );
  expect(nameless).toEqual([]);
});
