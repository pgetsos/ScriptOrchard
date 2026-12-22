import { expect, test, type Desk } from "./desk";

const entry = (id: string, title: string, more = {}) => ({
  id,
  title,
  category: "Characters",
  tags: [],
  aliases: [],
  body: "",
  always: false,
  manual: false,
  ...more,
});
const paragraphs = (n: number, text: string) =>
  Array.from({ length: n }, (_, i) => `<p>${text} ${i}.</p>`).join("");
const undo = (desk: Desk, notice: string | RegExp) =>
  desk.page
    .locator(".toast", { hasText: notice })
    .getByRole("button", { name: "Undo", exact: true })
    .click();
const review = async ({ page }: Desk, text: string) => {
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page.getByPlaceholder("Find text").fill(text);
};
/** Times in milliseconds during which the page did not react. */
const watch = ({ page }: Desk) =>
  page.evaluate(() => {
    const held: number[] = ((window as any).held = []);
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      held.push(now - last);
      last = now;
      setTimeout(tick);
    };
    tick();
  });
const longest = ({ page }: Desk) =>
  page.evaluate(() => Math.max(...(window as any).held.splice(0)));

test("renaming replaces every mention, however many, and one Undo restores them", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.edit((p) => {
    const [scene] = p.acts[0].chapters[0].scenes;
    p.acts[0].chapters[0].scenes = [1, 2].map((n) => ({
      ...scene,
      id: "scene-" + n,
      title: "Anna " + n,
      html: true,
      body: paragraphs(1500, "Anna met Annabel, and Anna left"),
    }));
    p.entries = [
      entry("e-anna", "Anna", { body: "Anna sails." }),
      entry("e-bo", "Bo", {
        body: "Knows Anna.",
        relations: [{ id: "r", other: "e-anna", description: "Anna’s friend" }],
      }),
    ];
    p.chats = [
      {
        id: "chat",
        title: "Anna",
        date: "2026-12-01",
        pinned: false,
        messages: [{ role: "user", content: "Who is Anna?" }],
      },
    ];
  });
  const before = await desk.project();
  await page.getByRole("button", { name: "Codex", exact: true }).click();
  await page
    .getByRole("listitem")
    .getByRole("button", { name: /^Anna/ })
    .click();
  const more = page.getByRole("button", { name: "More entry actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Rename everywhere…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename Anna everywhere" });
  // 2 × 3,000 in the text, two titles and three texts in the Codex.
  await expect(dialog.getByRole("status")).toContainText(
    "6,005 whole-word mentions of “Anna”",
  );
  await expect(dialog).toContainText("Not searched: 2 in Chats.");
  await dialog.getByLabel("New name").fill("Eleonora");
  // The keyboard goes back to where the dialog was opened.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Rename everywhere…" }).click();
  await dialog.getByLabel("New name").fill("Eleonora");
  await dialog
    .getByRole("button", { name: "Rename and replace 6,005 mentions" })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  await desk.saved();
  const after = await desk.project();
  const text = JSON.stringify(after.acts) + JSON.stringify(after.entries);
  expect(text.match(/\bAnna\b/g)).toBeNull();
  expect(text.match(/\bEleonora\b/g)).toHaveLength(6006);
  expect(text.match(/\bAnnabel\b/g)).toHaveLength(3000);
  expect(after.chats).toEqual(before.chats);
  expect(after.entries.map((e) => e.id)).toEqual(["e-anna", "e-bo"]);

  await undo(desk, "Renamed Anna to Eleonora · replaced 6,005 mentions");
  await desk.saved();
  await expect.poll(desk.project).toEqual(before);
});

test("only the matches people see selected are replaced", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ title: "", body: paragraphs(700, "The tide turned") });
  const body = async () =>
    (await desk.project()).acts[0].chapters[0].scenes[0].body;
  await review(desk, "tide");
  await page.getByPlaceholder("Replace with").fill("storm");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(button("Replace all (700)")).toBeEnabled();
  const all = page.getByRole("checkbox", { name: "Select all 700 matches" });
  await expect(all).toBeChecked();
  await expect(page.locator(".find-hit")).toHaveCount(300);

  // Without the check, nothing is selected, hidden matches included.
  await all.uncheck();
  await expect(button("Replace selected (0)")).toBeDisabled();
  await page.getByLabel("Include match 2 in").check();
  await expect(all).toHaveJSProperty("indeterminate", true);
  await button("Replace selected (1)").click();
  await expect(button("Replace all (699)")).toBeEnabled();
  await desk.saved();
  expect(await body()).toContain("tide turned 0.</p><p>The storm turned 1.");
  expect((await body()).match(/storm/g)).toHaveLength(1);

  await button("Select only the 300 shown").click();
  await button("Replace selected (300)").click();
  await expect(button("Replace all (399)")).toBeEnabled();
  await desk.saved();
  expect((await body()).match(/storm/g)).toHaveLength(301);
  expect(await body()).toContain(
    "storm turned 300.</p><p>The tide turned 301.",
  );

  // All but one, which is not among the first shown.
  await button("Show 99 more").click();
  await expect(page.locator(".find-hit")).toHaveCount(399);
  await page.getByLabel("Include match 399 in").uncheck();
  await button("Replace selected (398)").click();
  await expect(button("Replace all (1)")).toBeEnabled();
  await desk.saved();
  expect((await body()).match(/tide/g)).toHaveLength(1);
  expect(await body()).toMatch(/tide turned 699\.<\/p>$/);
});

test("search looks everywhere, says where else, and leaves IDs alone", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.edit((p) => {
    const [scene] = p.acts[0].chapters[0].scenes;
    Object.assign(scene, {
      id: "anna-1",
      html: true,
      body: "<p>Then Anna left the pier. Anna came back.</p>",
      comments: [
        {
          id: "c-anna",
          quote: "Anna came",
          from: 26,
          body: "Is Anna sure?",
          author: "Anna",
          resolved: false,
        },
      ],
      drafts: [{ id: "d", title: "Old", body: "Anna", html: false }],
    });
    p.game = {
      variables: [
        {
          id: "v",
          title: "Anna trusts you",
          key: "anna_trust",
          kind: "Friendship",
          initial: 0,
          character: "",
        },
      ],
      quests: [
        {
          id: "q",
          title: "Find Anna",
          objectives: "Ask Anna",
          requirements: "",
          rewards: "",
          dependencies: [],
          conditions: [],
          effects: [],
        },
      ],
      lines: [],
    };
  });
  const before = await desk.project();
  await review(desk, "anna");
  await page.getByPlaceholder("Replace with").fill("Eve");
  // Two in the scene, one comment, a variable and two in a quest.
  await expect(
    page.getByRole("button", { name: "Replace all (6)" }),
  ).toBeEnabled();
  await expect(page.locator(".find-replace")).toContainText(
    "Not searched: 1 in Drafts and 1 in Game code.",
  );
  await page.getByRole("button", { name: "Replace all (6)" }).click();
  await undo(desk, "Replaced 6 matches");
  await expect.poll(desk.project).toEqual(before);
  await page.getByRole("button", { name: "Replace all (6)" }).click();
  await expect(page.getByText("0 matches", { exact: true })).toBeVisible();
  await desk.saved();
  const now = await desk.project();
  const [scene] = now.acts[0].chapters[0].scenes;
  expect(scene.id).toBe("anna-1");
  expect(scene.comments).toEqual([
    {
      id: "c-anna",
      quote: "Eve came",
      from: 25,
      body: "Is Eve sure?",
      author: "Anna",
      resolved: false,
    },
  ]);
  expect(scene.drafts).toEqual(before.acts[0].chapters[0].scenes[0].drafts);
  expect(now.game!.variables[0]).toMatchObject({
    id: "v",
    title: "Eve trusts you",
    key: "anna_trust",
  });
  expect(now.game!.quests[0].objectives).toBe("Ask Eve");

  // Names the game looks for change when someone asks, if they are allowed.
  await page.getByLabel("Search scope").selectOption("Choose places…");
  const code = page.getByRole("checkbox", { name: /^Game code/ });
  await expect(code).toHaveAccessibleDescription(/change them there too/);
  await code.check();
  await page.getByRole("button", { name: "Replace all (1)" }).click();
  await expect(page.locator(".find-replace [role=alert]")).toContainText(
    "1 match stayed",
  );
  await page.getByPlaceholder("Replace with").fill("eve");
  await page.getByRole("button", { name: "Replace all (1)" }).click();
  await expect(page.getByText("0 matches", { exact: true })).toBeVisible();
  await desk.saved();
  expect((await desk.project()).game!.variables[0].key).toBe("eve_trust");

  // The comment still marks its passage.
  await page.getByRole("button", { name: "Manuscript", exact: true }).click();
  await expect(page.locator(".annotation")).toHaveText("Eve came");
});

test("a pattern that never ends is stopped, and the page keeps working", async ({
  desk,
  browserName,
}) => {
  // Safari gives such a pattern up by itself and finds nothing.
  const stopped =
    browserName === "webkit"
      ? /This pattern takes too long|No matches|0 matches/
      : "This pattern takes too long";
  const { page } = desk;
  await desk.scenes({
    title: "Long",
    body: "<p>" + "a".repeat(60) + "! by the sea</p>" + paragraphs(400, "tide"),
  });
  const start = desk.text.locator("p").first();
  await start.click({ position: { x: 1, y: 8 } });
  await page.keyboard.press("Control+f");
  const bar = page.getByRole("search", { name: "Find in scene" }),
    input = bar.getByRole("searchbox", { name: "Find in scene" }),
    status = bar.locator("output");
  await expect(input).toBeFocused();
  await bar.getByRole("button", { name: "Regular expression" }).click();
  await watch(desk);
  await input.fill("(a+)+$");
  await expect(status).toHaveText("Searching…");
  // Write in the scene while the pattern is still being tried.
  await start.click({ position: { x: 1, y: 8 } });
  await page.keyboard.type("Still writing. ");
  await expect(desk.text).toContainText("Still writing. aaa");
  expect(await longest(desk)).toBeLessThan(700);
  await expect(status).toContainText(stopped);
  await page.keyboard.type("And on. ");
  await expect(desk.text).toContainText("Still writing. And on. aaa");
  expect(await longest(desk)).toBeLessThan(700);

  // A better pattern works, also after the text changes.
  await input.fill("(t)ide (\\d+)");
  await expect(status).toHaveText("1 of 400");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+h");
  await bar.getByRole("textbox", { name: "Replace in scene" }).fill("$2 $1");
  await bar.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(desk.text).toContainText("0 t.");
  await expect(status).toHaveText("1 of 399");
  await desk.text.press("Control+End");
  await page.keyboard.type(" tide 7");
  await expect(status).toHaveText("1 of 400");
  await bar.getByRole("button", { name: "Replace all" }).click();
  await expect(status).toHaveText("No matches");
  await expect(desk.text).toContainText("399 t. 7 t");

  // The same in Review, for the whole project.
  await review(desk, "(a+)+$");
  await page.getByLabel("Regular expression").check();
  await expect(page.getByRole("status").first()).toBeVisible();
  await expect(page.locator(".find-replace")).toContainText(stopped);
  await page.getByPlaceholder("Find text").fill("a{60}");
  await expect(
    page.getByRole("button", { name: "Replace all (1)" }),
  ).toBeEnabled();
  expect(await longest(desk)).toBeLessThan(700);
});

test("closing Find goes back to where it was opened", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ title: "One", body: "<p>The tide turned.</p>" });
  const input = page.getByRole("searchbox", { name: "Find in scene" });
  // From the text, with the match still selected.
  await desk.text.click();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("tide");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(desk.text).toBeFocused();
  await page.keyboard.type("storm");
  await expect(desk.text).toHaveText("The storm turned.");
  // Asking again while it is open goes back to the box.
  await page.keyboard.press("Control+f");
  await desk.text.click();
  await page.keyboard.press("Control+f");
  await expect(input).toBeFocused();
  await page.getByRole("button", { name: "Close find" }).click();
  await expect(desk.text).toBeFocused();
  // From the menu, whose label names the shortcut.
  const more = page.getByRole("button", { name: "More writing tools" });
  await more.click();
  await page
    .getByRole("menuitem", { name: "Find and replace (Ctrl+H)" })
    .click();
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  // People who can only read find text too.
  await desk.saved();
  const view = await desk.join("reader", "viewer");
  const text = view.getByRole("textbox", { name: "Scene text", exact: true });
  await expect(text).toHaveAttribute("aria-readonly", "true");
  await view.keyboard.press("Control+f");
  const box = view.getByRole("searchbox", { name: "Find in scene" });
  await expect(box).toBeFocused();
  await box.fill("storm");
  await expect(view.locator(".find-current")).toHaveText("storm");
  await text.focus();
  await view.keyboard.press("Control+f");
  await expect(box).toBeFocused();
});
