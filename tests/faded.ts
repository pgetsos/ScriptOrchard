import { expect, type Page } from "@playwright/test";

/**
 * Waits until colours stopped fading, for example into another theme. What
 * turns for as long as something is loading doesn't count.
 */
export const faded = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === "running" &&
                a.effect?.getComputedTiming().endTime !== Infinity,
            ).length,
      ),
    )
    .toBe(0);
