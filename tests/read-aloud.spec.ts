import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./desk";
import { faded } from "./faded";

type Voice = { name: string; lang: string; localService: boolean };
const english: Voice = { name: "Ada", lang: "en-GB", localService: true };

/** A voice that says what it is told when the test lets it finish. */
async function speech(page: Page, voices: Voice[]) {
  await page.addInitScript((voices) => {
    type Said = SpeechSynthesisUtterance & { text: string };
    const heard: { text: string; rate: number; voice: string }[] = [];
    let now: Said | undefined;
    const list = voices.map((v) => ({
      ...v,
      voiceURI: v.name,
      default: false,
    }));
    class Utterance {
      rate = 1;
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    }
    const synth = {
      get speaking() {
        return !!now;
      },
      pending: false,
      getVoices: () => list,
      addEventListener() {},
      removeEventListener() {},
      cancel() {
        const was = now;
        now = undefined;
        // Browsers tell about it a moment later.
        if (was)
          setTimeout(() =>
            was.onerror?.({ error: "canceled" } as SpeechSynthesisErrorEvent),
          );
      },
      speak(x: Said) {
        now = x;
        heard.push({ text: x.text, rate: x.rate, voice: x.voice!.name });
        x.onstart?.({} as SpeechSynthesisEvent);
      },
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: Utterance,
    });
    Object.assign(window, {
      heard,
      speaking: () => now?.text ?? "",
      finish() {
        const was = now;
        now = undefined;
        was?.onend?.({} as SpeechSynthesisEvent);
      },
    });
  }, voices);
  await page.reload();
  await expect(page.locator(".tiptap").first()).toBeVisible();
}
type Fake = {
  heard: { text: string; rate: number; voice: string }[];
  speaking: () => string;
  finish: () => void;
};
const speaking = (page: Page) =>
  page.evaluate(() => (window as unknown as Fake).speaking());
const finish = (page: Page) =>
  page.evaluate(() => (window as unknown as Fake).finish());
const bar = (page: Page) => page.getByRole("group", { name: "Read aloud" });
const marked = (page: Page) => page.locator(".tiptap .read-now");
/** Puts the caret at the start of a paragraph. */
async function caret(page: Page, words: string) {
  const line = page.locator(".tiptap p", { hasText: words });
  await line.click({ position: { x: 1, y: 10 } });
  await page.waitForTimeout(200);
}

test("a chapter is read aloud from the cursor to its end", async ({ desk }) => {
  const { page } = desk;
  const body =
    '<p>First one. Second<span data-footnote="note-0001">A note.</span> one.</p><p>Third one.</p>';
  await desk.scenes({ body }, { body: "<p>Next scene.</p>" });
  await speech(page, [english]);
  await caret(page, "First one");
  await page.keyboard.press("ControlOrMeta+Alt+a");
  await expect.poll(() => speaking(page)).toBe("First one.");
  await expect(marked(page)).toHaveText("First one.");
  await expect(bar(page)).toBeFocused();
  await finish(page);
  // A footnote is not read, and doesn't cut its sentence.
  await expect.poll(() => speaking(page)).toBe("Second one.");

  // Pausing keeps the place. The shortcut does the same as the button.
  await bar(page).getByRole("button", { name: "Pause" }).click();
  expect(await speaking(page)).toBe("");
  await expect(marked(page).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Alt+a");
  await expect.poll(() => speaking(page)).toBe("Second one.");
  await bar(page).getByRole("button", { name: "Next sentence" }).click();
  await expect.poll(() => speaking(page)).toBe("Third one.");
  await bar(page).getByRole("button", { name: "Previous sentence" }).click();
  await expect.poll(() => speaking(page)).toBe("Second one.");
  await page.getByLabel("Speed").selectOption("1.5");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Fake).heard.at(-1)))
    .toEqual({ text: "Second one.", rate: 1.5, voice: "Ada" });
  await finish(page);
  await expect.poll(() => speaking(page)).toBe("Third one.");

  // On into the next scene, with the focus still in the bar.
  await finish(page);
  await expect.poll(() => speaking(page)).toBe("Next scene.");
  await expect(page.locator(".tiptap")).toHaveText("Next scene.");
  await expect(bar(page)).toBeFocused();
  await finish(page);
  await expect(bar(page).getByRole("status")).toHaveText(
    "That was the end of the chapter.",
  );
  await expect(marked(page)).toHaveCount(0);
  await bar(page).getByTitle("From the start of the chapter").click();
  await expect.poll(() => speaking(page)).toBe("First one.");

  // Closing the bar or leaving the scene ends the voice.
  await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
  expect(await speaking(page)).toBe("");
  await page.keyboard.press("ControlOrMeta+Alt+a");
  await expect.poll(() => speaking(page)).toBe("First one.");
  await page.keyboard.press("ControlOrMeta+Alt+b");
  await expect(page.locator(".tiptap")).toHaveCount(0);
  await expect.poll(() => speaking(page)).toBe("");
  const scene = (await desk.project()).acts[0].chapters[0].scenes[0];
  expect(scene.body).toBe(body);
});

test("a selection is read, and the text can change meanwhile", async ({
  desk,
}) => {
  const { page, text } = desk;
  await desk.scenes({ body: "<p>One two three. Four five six. Seven.</p>" });
  await speech(page, [english]);
  await caret(page, "One two");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 20; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.getByRole("button", { name: "More writing tools" }).click();
  await page.getByRole("menuitem", { name: /^Read aloud/ }).click();
  await expect.poll(() => speaking(page)).toBe("two three.");
  await finish(page);
  await expect.poll(() => speaking(page)).toBe("Four five");
  // Words written before the sentence move its mark along.
  await caret(page, "One two");
  await page.keyboard.type("Now ");
  await expect(text).toHaveText("Now One two three. Four five six. Seven.");
  await expect(marked(page)).toHaveText("Four five");
  await finish(page);
  await expect(bar(page).getByRole("status")).toHaveText(
    "That was the selection.",
  );
});

test("reading aloud explains what is missing", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>Ο λύχνος έσβησε.</p>" });
  await desk.edit((p) => (p.language = "el"));
  await speech(page, [
    english,
    { name: "Cloud", lang: "el-GR", localService: false },
  ]);
  await caret(page, "λύχνος");
  await page.keyboard.press("ControlOrMeta+Alt+a");
  // An online voice gets the text only when someone chooses it.
  await expect(bar(page).getByRole("status")).toContainText(
    "The voices for Greek are online and get the text that they read.",
  );
  expect(await speaking(page)).toBe("");
  await page.getByLabel("Voice").selectOption("Cloud");
  await expect.poll(() => speaking(page)).toBe("Ο λύχνος έσβησε.");
  await expect(bar(page).getByRole("status")).toContainText("online");
});

test("reading aloud fits a phone and every theme", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>She walked home. It rained.</p>".repeat(30) });
  await speech(page, [english, { ...english, name: "Bo", lang: "de-DE" }]);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator(".tiptap p").first().click();
  await page.keyboard.press("ControlOrMeta+Alt+a");
  await expect(marked(page)).toBeVisible();
  for (let i = 0; i < 40; i++) await finish(page);
  await expect(marked(page)).toBeInViewport();
  for (const theme of ["", "Paper", "Forest"]) {
    await page.evaluate((name) => {
      document.documentElement.dataset.theme = name;
    }, theme);
    await faded(page);
    const { violations } = await new AxeBuilder({ page })
      .include(".read-aloud")
      .include(".tiptap")
      .analyze();
    expect(violations).toEqual([]);
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: `${process.env.QA_SHOTS}/ra-${theme || "Midnight"}.png`,
      });
  }
  const box = (await bar(page).boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(390);
  expect(
    await bar(page).evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("a browser without a voice says so", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>She walked home.</p>" });
  await speech(page, []);
  await page.getByRole("button", { name: "More writing tools" }).click();
  await page.getByRole("menuitem", { name: /^Read aloud/ }).click();
  await expect(bar(page).getByRole("status")).toContainText(
    "This browser has no voice.",
  );
  await expect(bar(page).getByTitle("Read", { exact: true })).toBeDisabled();
});

test("a shared draft is read aloud, and stays shared", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: "<p>First one. Second one.</p>" });
  const ann = await desk.join("ann", "editor");
  await speech(page, [english]);
  const open = async (page: Page) => {
    await page.getByRole("button", { name: "Co-write", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Co-write/ });
    await expect(dialog.getByText("In sync")).toBeVisible();
    return dialog;
  };
  const dialog = await open(page),
    shared = dialog.getByRole("textbox", { name: "Shared scene" });
  const hers = (await open(ann)).getByRole("textbox", { name: "Shared scene" });
  const now = dialog.locator(".read-now");
  await dialog.getByRole("button", { name: "Read aloud", exact: true }).click();
  await expect.poll(() => speaking(page)).toBe("First one.");
  await expect(now).toHaveText("First one.");
  // Somebody else writes meanwhile.
  await hers.click();
  await ann.keyboard.press("ControlOrMeta+End");
  await ann.keyboard.type(" Third one.");
  await expect(shared).toContainText("Third one.");
  await finish(page);
  await expect.poll(() => speaking(page)).toBe("Second one.");
  await finish(page);
  await expect.poll(() => speaking(page)).toBe("Third one.");
  await finish(page);
  await expect(bar(page).getByRole("status")).toContainText(
    "That was the end of the scene.",
  );
  // Escape ends the reading, and the dialog stays.
  await bar(page).getByTitle("Next sentence").focus();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
  await expect(shared).toBeFocused();
  // The shortcut is about the draft, and not about the scene behind it.
  await page.keyboard.press("ControlOrMeta+Alt+a");
  await expect(dialog.getByRole("group", { name: "Read aloud" })).toBeVisible();
  await expect(bar(page)).toHaveCount(1);
  await bar(page).getByTitle("Stop reading aloud").click();
  // What people write still reaches everybody afterwards.
  await page.waitForTimeout(200);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Fourth.");
  await expect(hers).toContainText("Third one. Fourth.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(hers).not.toContainText("Fourth.");
  await expect(hers).toContainText("Third one.");
});
