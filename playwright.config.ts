import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Shared CI machines can take several times longer than a developer's.
const ci = !!process.env.CI;
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: ci ? 280000 : 140000,
  expect: { timeout: ci ? 15000 : 5000 },
  // A test that only passes on the retry is reported as flaky, with a trace.
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["github"]] : "list",
  outputDir: join(tmpdir(), "script-orchard-playwright"),
  use: {
    launchOptions: { executablePath: process.env.PW_BROWSER },
    viewport: { width: 1536, height: 1024 },
    actionTimeout: ci ? 20000 : 7000,
    trace: "on-first-retry",
  },
});
