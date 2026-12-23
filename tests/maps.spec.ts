import { expect, type Page } from "@playwright/test";
import { button, change, stored, test } from "./writer";

const pins = async (page: Page) =>
  (await stored(page)).project.maps![0]!.pins.map((p) => [p.place, p.x, p.y]);

test("a pin is placed and moved without a mouse", async ({ writer: page }) => {
  await change(page, (p) => {
    p.maps = [{ id: "bay", title: "The bay", image: "", pins: [] }];
  });
  await page.reload();
  await button(page, "World").click();
  await button(page, "Maps").click();
  const add = page.getByLabel("Add a pin");
  await add.focus();
  await add.selectOption("quay");
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "Place in the middle" }).focus();
  await page.keyboard.press("Enter");
  const pin = page.getByRole("button", { name: "North Quay" }).first();
  await expect(pin).toBeFocused();
  await expect.poll(() => pins(page)).toEqual([["quay", 50, 50]]);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(page.getByText("51% across, 45% down")).toBeAttached();
  await expect.poll(() => pins(page)).toEqual([["quay", 50.5, 45]]);
});

test("a drag that the system ends leaves the pin where it was", async ({
  writer: page,
}) => {
  await change(page, (p) => {
    p.maps = [
      {
        id: "bay",
        title: "The bay",
        image: "",
        pins: [{ id: "pin", place: "quay", x: 40, y: 40 }],
      },
    ];
  });
  await page.reload();
  await button(page, "World").click();
  await button(page, "Maps").click();
  const pin = page.getByRole("button", { name: "North Quay" }).first();
  const grab = async () => {
    const box = (await pin.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    return (dx: number, dy: number) =>
      page.mouse.move(x + dx, y + dy, { steps: 4 });
  };
  const left = () => pin.evaluate((e) => parseFloat(e.style.left));
  // A hand that shakes a little still selects.
  let drag = await grab();
  await drag(2, 1);
  await page.mouse.up();
  await expect(pin).toHaveAttribute("aria-pressed", "true");
  expect(await left()).toBe(40);

  drag = await grab();
  await drag(120, 40);
  await page.mouse.up();
  await expect.poll(async () => (await pins(page))[0]![1]).toBeGreaterThan(42);
  const kept = await pins(page),
    before = await left();

  drag = await grab();
  await drag(120, 40);
  expect(await left()).toBeGreaterThan(before + 2);
  await pin.dispatchEvent("pointercancel", { pointerId: 1 });
  await drag(200, 90);
  expect(await left()).toBe(before);
  await page.mouse.up();
  await page.waitForTimeout(900);
  expect(await pins(page)).toEqual(kept);
});
