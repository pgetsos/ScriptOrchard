import { expect, test } from "./desk";

const before =
  "<h2>The harbour</h2><p>Anna walked to the <em>old</em> harbour. The bells were quiet.</p><p>She waited until dusk.</p><p>Nobody came.</p>";
const after =
  "<h3>The harbour</h3><p>Anna ran to the <strong>old</strong> harbour.</p><p>The bells were quiet.</p><p>She waited until dusk. Nobody came.</p>";
const tracking = { author: "owner", date: "2026-12-20", html: true };

test("tracked changes are decided one by one from the keyboard, and undone", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({
    title: "Harbour",
    body: after,
    tracking: { ...tracking, body: before },
  });
  const scene = async () =>
    (await desk.project()).acts[0].chapters[0].scenes[0];
  await page.getByRole("button", { name: "Review edits" }).click();
  const changes = page.locator(".tracked-changes > li");
  await expect(changes.locator("label")).toHaveText([
    "Heading 2 → heading 3",
    "Text changed",
    "Bold added; italics removed",
    "Paragraph split",
    "Paragraphs joined",
  ]);

  // The keyboard goes on with the change that follows.
  const accept = page.getByRole("button", { name: "Accept edit" });
  await accept.first().focus();
  await page.keyboard.press("Enter");
  await expect(changes).toHaveCount(4);
  await expect(accept.first()).toBeFocused();
  await expect(accept.first()).toHaveAccessibleDescription(/^Text changed/);
  await desk.saved();
  expect((await scene()).body).toBe(after);
  expect((await scene()).tracking?.body).toContain("<h3>The harbour</h3>");

  // Rejecting the split keeps the other edits of the paragraph.
  await changes
    .filter({ hasText: "Paragraph split" })
    .getByRole("button", { name: "Reject edit" })
    .click();
  await expect(changes).toHaveCount(3);
  await desk.saved();
  expect((await scene()).body).toBe(
    "<h3>The harbour</h3><p>Anna ran to the <strong>old</strong> harbour. The bells were quiet.</p><p>She waited until dusk. Nobody came.</p>",
  );
  await page
    .locator(".toast", { hasText: "Change rejected" })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(changes).toHaveCount(4);
  await desk.saved();
  expect((await scene()).body).toBe(after);

  // A selection, then all that is left.
  const all = page.getByRole("checkbox", { name: /^Select all/ });
  await changes.first().getByRole("checkbox").check();
  await expect(all).toHaveJSProperty("indeterminate", true);
  await page.getByRole("button", { name: "Accept selected (1)" }).click();
  await expect(changes).toHaveCount(3);
  await all.check();
  await page.getByRole("button", { name: "Reject selected (3)" }).click();
  await expect(page.getByText("No changes to review.")).toBeFocused();
  await desk.saved();
  expect((await scene()).body).toBe(
    "<h3>The harbour</h3><p>Anna ran to the <em>old</em> harbour. The bells were quiet.</p><p>She waited until dusk.</p><p>Nobody came.</p>",
  );
});

test("every tracked change of a long scene can be reached", async ({
  desk,
}) => {
  const { page } = desk;
  const paragraphs = (word: string) =>
    Array.from(
      { length: 130 },
      (_, i) => `<p>Line ${i} of the ${word} by the sea.</p>`,
    ).join("");
  await desk.scenes({
    title: "Long",
    body: paragraphs("letter"),
    tracking: { ...tracking, body: paragraphs("story") },
  });
  await page.getByRole("button", { name: "Review edits" }).click();
  const changes = page.locator(".tracked-changes > li");
  await expect(changes).toHaveCount(100);
  await page.getByRole("button", { name: "Show more changes (30" }).click();
  await expect(changes).toHaveCount(130);
  await page.getByRole("checkbox", { name: "Select all 130 changes" }).check();
  await page.getByRole("button", { name: "Reject selected (130)" }).click();
  await expect(page.getByText("No changes to review.")).toBeVisible();
  await desk.saved();
  expect((await desk.project()).acts[0].chapters[0].scenes[0].body).toBe(
    paragraphs("story"),
  );
});

test("shortcuts can be changed, work by letter and never collide", async ({
  desk,
}) => {
  const { page } = desk;
  const open = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await page.getByText("Layout, theme and shortcuts").click();
  };
  await open();
  const codex = page.getByRole("button", { name: /^Codex shortcut/ });
  await expect(codex).toHaveText("Ctrl+Alt+C");
  // Taken, reserved and unsuitable keys say why.
  await codex.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Alt+m");
  const alert = page.locator(".shortcuts").getByRole("alert");
  await expect(alert).toHaveText(
    "Ctrl+Alt+M is already used for “Manuscript”.",
  );
  await page.keyboard.press("Control+b");
  await expect(alert).toContainText("makes text bold");
  await page.keyboard.press("Control+t");
  await expect(alert).toContainText("belongs to the browser");
  await page.keyboard.press("j");
  await expect(alert).toContainText("Use Ctrl with a letter");
  await page.keyboard.press("Control+Alt+j");
  await expect(codex).toHaveText("Ctrl+Alt+J");
  await expect(codex).toBeFocused();
  await expect(alert).toHaveCount(0);

  // "Reset layout" leaves shortcuts alone.
  await page.getByRole("button", { name: "Reset layout" }).click();
  await expect(codex).toHaveText("Ctrl+Alt+J");

  // The new keys work, also after a reload and on a Greek keyboard.
  await page.goto(desk.url);
  await expect(desk.text).toBeVisible();
  await desk.reload();
  await page.keyboard.press("Control+Alt+j");
  await expect(page.getByRole("main", { name: "Codex" })).toBeVisible();
  const press = (key: string, code: string, alt = true) =>
    page.evaluate(
      ([key, code, alt]) => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: key as string,
            code: code as string,
            ctrlKey: true,
            altKey: alt as boolean,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      [key, code, alt] as const,
    );
  await press("μ", "KeyM");
  await expect(desk.text).toBeVisible();
  await press("κ", "KeyK", false);
  await expect(page.locator("dialog.palette input")).toBeVisible();
  // Page shortcuts rest while a dialog is open.
  await page.keyboard.press("Control+Alt+j");
  await expect(page.locator("dialog.palette input")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(desk.text).toBeVisible();

  await open();
  await codex.click();
  await page.keyboard.press("Backspace");
  await expect(codex).toHaveText("None");
  await page.getByRole("button", { name: "Reset shortcuts" }).click();
  await expect(codex).toHaveText("Ctrl+Alt+C");
});

test("panels and the split editor are resized from the keyboard", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ title: "One" }, { title: "Two" });
  await page.getByTitle("Split editor").click();
  const outline = page.getByRole("separator", { name: "Resize outline" }),
    split = page.getByRole("separator", { name: "Resize split" });
  const pane = page.locator("#outline-pane"),
    paper = page.locator(".papers > .paper").first();
  const width = async (of: typeof pane) =>
    Math.round((await of.boundingBox())!.width);
  const value = (bar: typeof outline, n: number) =>
    expect(bar).toHaveAttribute("aria-valuenow", String(n));

  const started = await width(pane);
  await outline.focus();
  await page.keyboard.press("ArrowRight");
  await value(outline, 326);
  expect(await width(pane)).toBe(started + 16);
  await page.keyboard.press("Home");
  await value(outline, 230);
  await outline.dblclick();
  await value(outline, 310);

  await value(split, 50);
  const half = await width(paper);
  await split.focus();
  await page.keyboard.press("End");
  await value(split, 72);
  expect(await width(paper)).toBeGreaterThan(half * 1.4);
  await page.keyboard.press("Enter");
  await value(split, 50);
  // Dragging starts from where the bar was taken.
  const box = (await split.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 104, box.y + 300, { steps: 4 });
  await page.mouse.up();
  await value(split, 40);
  await desk.reload();
  await value(split, 40);

  // Stacked editors have a bar that moves up and down.
  await page.setViewportSize({ width: 800, height: 1000 });
  await expect(split).toHaveAttribute("aria-orientation", "horizontal");
  await split.focus();
  await page.keyboard.press("ArrowDown");
  await value(split, 42);
});

test("damaged browser storage never keeps the workspace shut", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ title: "One" }, { title: "Two" });
  const key = await page.evaluate(() =>
    Object.keys(localStorage).find((k) => k.startsWith("tabs:"))!,
  );
  for (const broken of ["{oops", '"text"', '{"a":1}', "[1,null,{}]"]) {
    await page.evaluate(
      ([key, broken]) => {
        localStorage.setItem(key, broken);
        localStorage.setItem("desk-v1", broken);
        localStorage.setItem("split-size:" + key.slice(5), broken);
      },
      [key, broken],
    );
    await desk.reload();
    await expect(page.locator(".docstrip [data-current=true]")).toHaveText(
      "1.1 One",
    );
  }
});
