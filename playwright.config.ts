import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 140000,
  outputDir: join(tmpdir(), "script-orchard-playwright"),
  use: {
    launchOptions: { executablePath: process.env.PW_BROWSER },
    viewport: { width: 1536, height: 1024 },
    actionTimeout: 7000,
  },
});
