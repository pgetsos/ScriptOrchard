import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { build } from "vite";

// The list itself, without the application around it.
let script = "";
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: { input: "tests/virtual.page.tsx" },
    },
  });
  if (!("output" in result)) throw Error("The test page was not built");
  script = result.output[0].code;
});

const address = "http://virtual.test/";
/** Browsers differ in whether they hold a page still by themselves. */
const holding = [
  { native: true, name: "" },
  { native: false, name: ", without help from the browser" },
];
const withoutHelp = (page: Page) =>
  page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string]) =>
      args[0] !== "overflow-anchor" && supports(...args)) as any;
    addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.overflowAnchor = "none";
    });
  });
async function show(page: Page, query = "") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.route(address + "**", (route) =>
    route.request().url().endsWith("/page.js")
      ? route.fulfill({ contentType: "text/javascript", body: script })
      : route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en"><title>List</title><div id="app"></div><script type="module" src="/page.js"></script></html>',
        }),
  );
  await page.goto(address + "?" + query);
  await expect(page.getByRole("heading", { name: "Rows" })).toBeVisible();
  return errors;
}
const call = (page: Page, name: string, value: number) =>
  page.evaluate(([f, n]) => (window as any)[f](n), [name, value] as const);
const drawn = (page: Page) =>
  page
    .getByRole("listitem")
    .evaluateAll((rows) =>
      rows.map((r) => Number(r.getAttribute("aria-posinset"))),
    );
/** The rows that can be seen, with the empty stretches between them. */
const visible = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector("#scroller");
    const { top, bottom } = frame
      ? frame.getBoundingClientRect()
      : { top: 0, bottom: innerHeight };
    const inside = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.bottom > top + 1 && r.top < bottom - 1;
    };
    const parts = [...document.querySelector('[role="list"]')!.children];
    return {
      rows: parts
        .filter((el) => el.role === "listitem" && inside(el))
        .map((el) => ({
          n: Number(el.querySelector("h2")!.textContent!.slice(4)),
          top: el.getBoundingClientRect().top,
        })),
      gaps: parts.filter((el) => el.role !== "listitem" && inside(el)).length,
    };
  });
const frames = (page: Page, n = 3) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++)
      await new Promise((done) => requestAnimationFrame(done));
  }, n);

for (const [name, query] of [
  ["page", ""],
  ["panel", "inner"],
])
  test(`a long list in a scrolling ${name} draws what can be seen, in order`, async ({
    page,
  }) => {
    const errors = await show(page, query);
    const list = page.getByRole("list", { name: "Lines" });
    await expect(list).toBeVisible();
    const first = await drawn(page);
    expect(first.length).toBeLessThan(60);
    expect(first[0]).toBe(1);
    expect(first.at(-1)).toBe(5000);
    await expect(page.getByRole("listitem").first()).toHaveAttribute(
      "aria-setsize",
      "5000",
    );
    for (const part of [0.5, 0.93, 0.1, 1, 0]) {
      // Read in the first painted frame after the jump, without waiting.
      await page.evaluate((x) => {
        const el =
          document.querySelector("#scroller") ?? document.scrollingElement!;
        el.scrollTop = (el.scrollHeight - el.clientHeight) * x;
        return new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
      }, part);
      const { rows, gaps } = await visible(page);
      expect(gaps, "empty stretches at " + part).toBe(0);
      expect(rows.length).toBeGreaterThan(0);
      const at = rows[0].n / 5000;
      expect(Math.abs(at - part)).toBeLessThan(0.12);
      const order = await drawn(page);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(order.length).toBeLessThan(90);
    }
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
  });

test("Tab goes through every row in order, both ways", async ({ page }) => {
  const errors = await show(page);
  const focused = () =>
    page.evaluate(
      () =>
        document.activeElement!.getAttribute("aria-label") ??
        document.activeElement!.textContent,
    );
  // Even when the list was scrolled, the search field leads to the first row.
  await page.getByLabel("Search").focus();
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 60000);
  await frames(page);
  for (let n = 1; n <= 40; n++) {
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("Open " + n);
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("Text " + n);
  }
  await expect(page.getByLabel("Text 40", { exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "After the list" }).focus();
  for (let n = 5000; n > 4970; n--) {
    await page.keyboard.press("Shift+Tab");
    expect(await focused()).toBe("Text " + n);
    await page.keyboard.press("Shift+Tab");
    expect(await focused()).toBe("Open " + n);
  }
  expect(errors).toEqual([]);
});

test("a field keeps its focus and text while its row is far away", async ({
  page,
}) => {
  await show(page);
  const field = page.getByLabel("Text 5", { exact: true });
  await field.fill("Kept");
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 200000);
  await expect
    .poll(async () => (await visible(page)).rows[0].n)
    .toBeGreaterThan(500);
  await expect(field).toBeFocused();
  // Typing brings the reader back, as in any page.
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(field).toHaveValue("Kept!");
  await expect(field).toBeInViewport();
});

for (const { native, name } of holding)
  test(
    "jumps to any row, also one that was just added" + name,
    async ({ page }) => {
      if (!native) await withoutHelp(page);
      const errors = await show(page);
      for (const n of [3777, 12, 4999, 2500, 1]) {
        await call(page, "reveal", n);
        const field = page.getByLabel("Text " + n, { exact: true });
        await expect(field).toBeFocused();
        await expect(field).toBeInViewport({ ratio: 1 });
        await frames(page);
        const { rows, gaps } = await visible(page);
        expect(gaps).toBe(0);
        expect(rows.map((r) => r.n)).toContain(n);
        if (n > 20 && n < 4980) {
          const box = (await field.boundingBox())!;
          const middle = box.y + box.height / 2;
          const { height } = page.viewportSize()!;
          expect(Math.abs(middle - height / 2)).toBeLessThan(60);
        }
      }
      await call(page, "add", 6001);
      await expect(page.getByLabel("Text 6001")).toBeInViewport({ ratio: 1 });
      await call(page, "reveal", 100);
      await call(page, "revealThenAdd", 6002);
      await expect(page.getByLabel("Text 6002")).toBeInViewport({ ratio: 1 });
      // A row that never came must not cause a jump later on.
      await call(page, "reveal", 7000);
      await page.waitForTimeout(1200);
      await call(page, "reveal", 50);
      await expect(
        page.getByLabel("Text 50", { exact: true }),
      ).toBeInViewport();
      await page.evaluate(() => (window as any).remove(49));
      await expect(
        page.getByLabel("Text 50", { exact: true }),
      ).toBeInViewport();
      expect(errors).toEqual([]);
    },
  );

test("the search of the page finds any row", async ({ page }) => {
  await show(page);
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 100000);
  await page.getByLabel("Search").fill("4321 ");
  await expect(page.getByLabel("Text 4321")).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Search").fill("zzz");
  await expect(page.getByRole("list")).toHaveCount(0);
  await page.getByLabel("Search").fill("");
  await expect(page.getByRole("listitem").first()).toHaveAttribute(
    "aria-setsize",
    "5000",
  );
  expect((await visible(page)).gaps).toBe(0);
});

for (const { native, name } of holding)
  test("rows hold still when rows above change" + name, async ({ page }) => {
    if (!native) await withoutHelp(page);
    const errors = await show(page);
    await page.mouse.move(300, 300);
    // Jump past rows that were never measured, then go back up through them.
    await page.evaluate(() => scrollTo(0, 300000));
    await frames(page, 4);
    for (let i = 0; i < 25; i++) {
      const before = (await visible(page)).rows;
      const y = await page.evaluate(() => scrollY);
      await page.evaluate(() => scrollBy(0, -240));
      await frames(page, 4);
      const after = (await visible(page)).rows;
      const same = after.find((r) => before.some((b) => b.n === r.n))!;
      const was = before.find((b) => b.n === same.n)!;
      expect(y).toBeGreaterThan(1000);
      expect(Math.abs(same.top - was.top - 240)).toBeLessThan(3);
    }
    const [seen] = (await visible(page)).rows.slice(1);
    await call(page, "push", 400);
    await frames(page, 4);
    const now = (await visible(page)).rows.find((r) => r.n === seen.n)!;
    expect(Math.abs(now.top - seen.top)).toBeLessThan(3);
    expect(errors).toEqual([]);
  });

test("draws when its section is opened, and short lists whole", async ({
  page,
}) => {
  const errors = await show(page, "closed");
  await page.getByText("Show", { exact: true }).click();
  await expect(page.getByLabel("Text 1", { exact: true })).toBeInViewport();
  await frames(page);
  expect((await visible(page)).gaps).toBe(0);
  await show(page, "rows=60");
  await expect(page.getByRole("listitem")).toHaveCount(60);
  await expect(page.getByRole("listitem").first()).not.toHaveAttribute(
    "aria-posinset",
  );
  await call(page, "reveal", 55);
  await expect(page.getByLabel("Text 55")).toBeFocused();
  await expect(page.getByLabel("Text 55")).toBeInViewport({ ratio: 1 });
  expect(errors).toEqual([]);
});
