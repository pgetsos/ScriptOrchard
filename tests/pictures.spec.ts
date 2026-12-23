import type { Page } from "@playwright/test";
import { cleanHtml } from "../shared/clean";
import { noteParts, pictureParts } from "../shared/noteParts";
import { expect, test, type Desk } from "./desk";
import { png } from "./figures-and-notes";
import { photo, samples } from "./picture-samples";

type Sent = { name: string; type: string; bytes: number[] };
const file = (name: string, bytes: Buffer, type = "image/png"): Sent => ({
  name,
  type,
  bytes: [...bytes],
});
/** Pastes or drops files the way a browser hands them over. */
const hand = (
  page: Page,
  how: "paste" | "drop",
  files: Sent[],
  html = "",
  paragraph = 0,
) =>
  page.evaluate(
    ([how, files, html, paragraph]) => {
      const data = new DataTransfer();
      for (const { name, type, bytes } of files)
        data.items.add(new File([new Uint8Array(bytes)], name, { type }));
      if (html) data.setData("text/html", html);
      const editor = document.querySelector(".tiptap")!;
      const init = { bubbles: true, cancelable: true };
      if (how === "paste") {
        const event = new ClipboardEvent("paste", init);
        Object.defineProperty(event, "clipboardData", { value: data });
        return void editor.dispatchEvent(event);
      }
      const line = editor.querySelectorAll("p")[paragraph],
        box = line.getBoundingClientRect();
      line.dispatchEvent(
        new DragEvent("drop", {
          ...init,
          dataTransfer: data,
          clientX: box.left + 60,
          clientY: box.top + box.height / 2,
        }),
      );
    },
    [how, files, html, paragraph] as const,
  );
const body = async (desk: Desk, scene = 0) =>
  (await desk.project()).acts[0].chapters[0].scenes[scene].body;
const stored = async (desk: Desk) =>
  (await (await desk.page.request.get(desk.url + "api/media")).json()) as {
    id: string;
  }[];
/** Puts the caret at the end of a paragraph. */
async function endOf(page: Page, paragraph: number) {
  await page
    .locator(".tiptap > p")
    .nth(paragraph)
    .click({ position: { x: 2, y: 8 } });
  await page.keyboard.press("End");
  // The browser tells the editor about the caret a moment later.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
  );
}
const picture = (page: Page) => page.getByRole("dialog", { name: "Picture" });
const two = "<p>The tide turned.</p><p>Anna slept.</p>";

test("a picture from a file is described, captioned, undone and redone", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ body: two });
  await endOf(page, 0);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "More writing tools" }).click();
  await page.getByRole("menuitem", { name: /Insert picture/ }).click();
  await (
    await chooser
  ).setFiles({
    name: "lantern.png",
    mimeType: "image/png",
    buffer: png(60, 30),
  });
  await expect(picture(page)).toBeVisible();
  // The dialog can be filled in with the keyboard alone.
  await page
    .getByRole("textbox", { name: "Description" })
    .fill("A lantern on a wall");
  await page.getByRole("slider", { name: /Width/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("radio", { name: "Left" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.keyboard.type("The harbour lantern");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Below.");
  const [{ id }] = await stored(desk);
  const all = `<p>The tide turned.</p><figure data-width="90" data-align="left"><img src="/api/media/${id}" alt="A lantern on a wall" width="60" height="30"><figcaption>The harbour lantern</figcaption></figure><p>Below.</p><p>Anna slept.</p>`;
  await expect.poll(() => body(desk)).toBe(all);
  // Undo takes all of it back in steps, redo brings it again.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".tiptap figure")).toHaveCount(0, {
      timeout: 200,
    });
  }).toPass();
  await expect.poll(() => body(desk)).toBe(two);
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(desk.text).toContainText("Below.", { timeout: 200 });
  }).toPass();
  await expect.poll(() => body(desk)).toBe(all);
  // A click selects the picture, and letters then go to its caption.
  await page.locator(".tiptap figure img").click();
  await expect(
    page.locator(".tiptap figure.ProseMirror-selectednode"),
  ).toHaveCount(1);
  await page.keyboard.type("!");
  await expect
    .poll(() => body(desk))
    .toBe(all.replace("lantern</fig", "lantern!</fig"));
  await page.keyboard.press("Backspace");
  await expect.poll(() => body(desk)).toBe(all);
  // A decoration says so, which is not the same as having no description.
  await page.locator(".tiptap figure img").dblclick();
  await page.getByRole("checkbox", { name: /Only decoration/ }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => body(desk))
    .toBe(all.replace("A lantern on a wall", ""));
  // Backspace selects a picture before it removes it.
  await page
    .locator(".tiptap > p")
    .nth(1)
    .click({ position: { x: 1, y: 8 } });
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await expect(page.locator(".tiptap figure")).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(page.locator(".tiptap figure")).toHaveCount(0);
});

test("pasted and dropped files land where they belong", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: two + "<p>Rain fell.</p>" });
  await endOf(page, 1);
  await hand(page, "paste", [file("one.png", png(20, 10))]);
  await expect(picture(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await hand(page, "drop", [
    file("two.jpg", photo(), "image/jpeg"),
    // Without a type the content decides.
    file("three", png(30, 10), ""),
  ]);
  await expect(page.locator(".tiptap figure")).toHaveCount(3);
  await expect.poll(async () => pictureParts(await body(desk)).length).toBe(3);
  const html = await body(desk);
  expect(html).toMatch(
    /^<p>The tide turned\.<\/p>(<figure>.*?<\/figure>){2}<p>Anna slept\.<\/p><figure>.*?<\/figure><p>Rain fell\.<\/p>$/,
  );
  // The photo was held upright: 4 by 2 pixels are shown 2 by 4.
  expect(html).toContain('width="2" height="4"');
  // Nobody has described them, and the text says nothing else.
  expect(html).not.toMatch(/alt=|data:|blob:/);
  await expect(
    page.getByRole("button", { name: "Describe this picture" }),
  ).toHaveCount(3);
  // A table from an office program comes with a picture of itself.
  await endOf(page, 2);
  await hand(
    page,
    "paste",
    [file("image.png", png(9, 9))],
    "<table><tr><td>Copied words</td></tr></table>",
  );
  await expect(desk.text).toContainText("Copied words");
  await expect(page.locator(".tiptap figure")).toHaveCount(3);
});

test("a file that can't be used leaves nothing in the text", async ({
  desk,
  browserName,
}) => {
  const { page } = desk;
  await desk.scenes({ body: two });
  await endOf(page, 0);
  const refused = async (sent: Sent, message: RegExp) => {
    await hand(page, "paste", [sent]);
    await expect(page.getByText(message).last()).toBeVisible();
    await expect(page.locator(".picture-upload")).toHaveCount(0);
  };
  await refused(
    file("photo.heic", Buffer.from("\0\0\0\x18ftypheic\0\0\0\0"), "image/heic"),
    /HEIC photos don’t work/,
  );
  await refused(
    file(
      "drawing.svg",
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      "image/svg+xml",
    ),
    /SVG drawings can contain programs/,
  );
  // Named like a picture, but a page.
  await refused(
    file("trick.png", Buffer.from("<html><script>1</script></html>")),
    /not a picture/,
  );
  expect(await body(desk)).toBe(two);
  // A test can't get between WebKit and its service worker.
  if (browserName === "webkit") return;
  await page.route("**/api/media?*", (route) =>
    route.fulfill({
      status: 413,
      json: { error: "This project has reached its limit of 1 MB." },
    }),
  );
  await refused(file("full.png", png(8, 8)), /reached its limit of 1 MB/);
  // One that hangs can be cancelled.
  await page.unroute("**/api/media?*");
  await page.route("**/api/media?*", () => {});
  await hand(page, "paste", [file("slow.png", png(8, 8))]);
  await page.keyboard.type(" Slowly.");
  await page.getByRole("button", { name: "Cancel upload of slow.png" }).click();
  await expect(page.locator(".picture-upload")).toHaveCount(0);
  const after = "<p>The tide turned. Slowly.</p><p>Anna slept.</p>";
  await expect.poll(() => body(desk)).toBe(after);
  expect(await stored(desk)).toEqual([]);
  // The scene can be left while a file is on its way.
  await hand(page, "paste", [file("late.png", png(8, 8))]);
  await expect(page.locator(".picture-upload")).toHaveCount(1);
  expect(await body(desk)).toBe(after);
});

test("a large photo is made smaller before it is sent", async ({ desk }) => {
  const { page } = desk;
  await desk.scenes({ body: two });
  await endOf(page, 0);
  const sent = page.waitForRequest((x) => x.url().includes("/api/media?"));
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 5000;
    canvas.height = 2500;
    const context = canvas.getContext("2d")!;
    for (let i = 0; i < 400; i++) {
      context.fillStyle = `hsl(${i * 37} 80% ${20 + (i % 60)}%)`;
      context.fillRect((i * 911) % 5000, (i * 577) % 2500, 700, 300);
    }
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.95),
    );
    const data = new DataTransfer();
    data.items.add(new File([blob!], "wide.jpg", { type: "image/jpeg" }));
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.querySelector(".tiptap")!.dispatchEvent(event);
  });
  await sent;
  await expect(page.locator(".tiptap figure")).toHaveCount(1);
  await expect.poll(() => body(desk)).toContain('width="2400" height="1200"');
});

test("pictures are stored in a kind that every export can show", async ({
  desk,
}) => {
  const { page } = desk;
  await desk.scenes({ body: two });
  await endOf(page, 0);
  await hand(page, "paste", [
    file("still.webp", samples.webp, "image/webp"),
    file("moving.gif", samples.gif, "image/gif"),
    file("plain.png", png(8, 8)),
  ]);
  await expect(page.locator(".tiptap figure")).toHaveCount(3);
  await expect(page.getByText(/moving.gif” moves on screen/)).toBeVisible();
  await expect.poll(async () => pictureParts(await body(desk)).length).toBe(3);
  const kinds = [];
  for (const { id } of pictureParts(await body(desk))) {
    const reply = await page.request.get(desk.url + "api/media/" + id);
    kinds.push(reply.headers()["content-type"]);
  }
  expect(kinds[0]).toMatch(/^image\/(png|jpeg)$/);
  expect(kinds.slice(1)).toEqual(["image/gif", "image/png"]);
});

test("a picture waits for the connection, and the text goes on", async ({
  desk,
  context,
}) => {
  const { page } = desk;
  await desk.scenes({ body: two });
  // The tools are loaded on demand, which needs a connection once.
  await endOf(page, 0);
  await hand(page, "paste", [file("a.png", Buffer.from("no picture"))]);
  await expect(page.getByText(/“a.png” was not added/).last()).toBeVisible();
  await expect(page.locator(".picture-upload")).toHaveCount(0);
  await context.setOffline(true);
  await hand(page, "paste", [file("later.png", png(12, 6))]);
  await expect(page.locator(".picture-upload")).toContainText(
    "“later.png” is added when you are online again.",
  );
  await endOf(page, 0);
  await page.keyboard.type(" Then it rained.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Hard.");
  await context.setOffline(false);
  await expect(page.locator(".tiptap figure")).toHaveCount(1);
  await expect
    .poll(async () => (await body(desk)).replace(/<img[^>]*>/, "<img>"))
    .toBe(
      "<p>The tide turned. Then it rained.</p><p>Hard.</p><figure><img></figure><p>Anna slept.</p>",
    );
});

test("pictures and notes move between scenes and projects", async ({
  desk,
}) => {
  test.setTimeout(90_000);
  const { page } = desk;
  const add = async (project = "main") =>
    (
      await (
        await page.request.post(desk.url + "api/media?title=x", {
          headers: {
            "X-Writer": "1",
            "X-Project": project,
            "Content-Type": "application/octet-stream",
          },
          data: png(40, 20),
        })
      ).json()
    ).id as string;
  const id = await add();
  const full =
    `<p>The lantern<span data-footnote="note-0001">A <em>storm</em> lantern.</span> went out.</p>` +
    `<figure data-width="50"><img src="/api/media/${id}" alt="A lantern" width="40" height="20"><figcaption>Lit</figcaption></figure><p>End.</p>`;
  await desk.scenes({ title: "One", body: full }, { title: "Two", body: two });
  const { text } = desk;
  const all = async (key: string) => {
    await text.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+" + key);
  };
  const open = (title: string) =>
    page
      .getByRole("complementary", { name: "Workspace navigation" })
      .getByRole("button", { name: title, exact: true })
      .click();
  const same = (html: string) =>
    html.replace(/data-footnote="[^"]+"/g, "data-footnote");
  await all("c");
  await open("Two");
  await expect(text).toContainText("Anna slept.");
  await all("v");
  await expect.poll(async () => same(await body(desk, 1))).toBe(same(full));
  const ids = async () =>
    [...noteParts(await body(desk)), ...noteParts(await body(desk, 1))].map(
      (x) => x.id,
    );
  expect(new Set(await ids()).size).toBe(2);
  // Cut and put back, twice: three notes, and no two alike.
  await all("x");
  await expect(text).toHaveText("");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await ids()).length).toBe(3);
  expect(new Set(await ids()).size).toBe(3);
  expect(cleanHtml(await body(desk, 1))).toBe(await body(desk, 1));

  // Another project gets a copy of the picture.
  await all("c");
  const made = await page.request.post(desk.url + "api/projects", {
    headers: { "X-Writer": "1" },
    data: { title: "Elsewhere" },
  });
  const other = (await made.json()).id as string;
  const there = await page.context().newPage();
  await there.goto(desk.url + "?book=" + other);
  const target = there.getByRole("textbox", {
    name: "Scene text",
    exact: true,
  });
  await target.click();
  await there.keyboard.press("ControlOrMeta+v");
  await expect(target.locator("figure")).toHaveCount(2);
  await expect
    .poll(() =>
      target
        .locator("figure img")
        .first()
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(40);
  const list = await page.request.get(desk.url + "api/media", {
    headers: { "X-Project": other },
  });
  expect((await list.json()).map((x: { id: string }) => x.id)).toEqual([id]);

  // Without a connection, the ones that are here already stay.
  await there.context().setOffline(true);
  await there.keyboard.press("ControlOrMeta+v");
  await there.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  await expect(target.locator("figure")).toHaveCount(4);
  await there.context().setOffline(false);

  // One that is gone there is left out, with a message.
  const lost = await there.evaluate(() => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      `<p>Words</p><figure><img src="${location.origin}/api/media/00000000-gone?book=main"></figure>`,
    );
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.querySelector(".tiptap")!.dispatchEvent(event);
    return true;
  });
  expect(lost).toBe(true);
  await expect(there.getByText(/A picture was left out/).last()).toBeVisible();
  await expect(target).toContainText("Words");
  await expect(target.locator("figure")).toHaveCount(4);
  // So are pictures of other sites.
  await there.evaluate(() => {
    const data = new DataTransfer();
    data.setData(
      "text/html",
      '<p>From the web <img src="https://example.org/a.png"><img src="data:image/png;base64,AAAA"></p>',
    );
    const event = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.querySelector(".tiptap")!.dispatchEvent(event);
  });
  await expect(
    there.getByText(/2 pictures were left out/).last(),
  ).toBeVisible();
  await expect(target).toContainText("From the web");
  await expect(target.locator("figure")).toHaveCount(4);
});
