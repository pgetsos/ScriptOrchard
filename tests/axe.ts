import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { faded } from "./faded";

/** Looks for accessibility problems once the colours have settled. */
export default class SettledAxe extends AxeBuilder {
  private readonly at: Page;
  constructor({ page }: { page: Page }) {
    super({ page });
    this.at = page;
  }
  override async analyze() {
    await faded(this.at);
    return super.analyze();
  }
}
