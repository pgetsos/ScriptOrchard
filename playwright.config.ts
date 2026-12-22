import { defineConfig } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ci = !!process.env.CI;
/**
 * How much longer to wait than on an idle computer. Starting a program takes
 * about 50 ms there, and several times that on a busy or shared one.
 */
function measure() {
  const times = [0, 0, 0].map(() => {
    const start = performance.now();
    spawnSync(process.execPath, ["-e", "0"], { windowsHide: true });
    return performance.now() - start;
  });
  const [, median] = times.sort((a, b) => a - b);
  return Math.min(5, Math.max(ci ? 3 : 1, median! / 50));
}
// Workers load this file too. They use what the first process measured.
const pace = Number((process.env.PW_PACE ||= measure().toFixed(1)));

export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  // One at a time: some tests expect live updates within a few seconds. Every
  // test starts its own server, so CI can divide them between computers.
  workers: 1,
  fullyParallel: true,
  timeout: 140000 * Math.min(pace, 3),
  expect: { timeout: 5000 * pace },
  // A test that only passes on the retry is reported as flaky, with a trace.
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["github"]] : "list",
  outputDir: join(tmpdir(), "script-orchard-playwright"),
  use: {
    launchOptions: { executablePath: process.env.PW_BROWSER },
    viewport: { width: 1536, height: 1024 },
    actionTimeout: 7000 * pace,
    trace: "on-first-retry",
  },
});
