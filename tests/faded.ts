import { expect, type Page } from "@playwright/test";

/** Waits until colours stopped fading, for example into another theme. */
export const faded = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.getAnimations().length))
    .toBe(0);
