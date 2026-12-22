// The parts of staging that need no Electron download, so tests can run them.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { flipFuses, FuseV1Options, FuseVersion } from "@electron/fuses";
import { desktopApp } from "../contents.mjs";
import policy from "./policy.json" with { type: "json" };

/** Copies the window code to resources/app, with its folders. */
export function bundleApp(resources) {
  const app = join(resources, "app");
  for (const name of desktopApp().files) {
    mkdirSync(dirname(join(app, name)), { recursive: true });
    cpSync(name, join(app, name));
  }
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({
      name: "script-orchard-desktop",
      productName: "Script Orchard Desktop",
      version: policy.desktopVersion,
      main: "packaging/standalone/main.cjs",
    }),
  );
  // Electron's own start page can open any other folder as a program.
  rmSync(join(resources, "default_app.asar"), { force: true });
  return app;
}
/**
 * Electron can also act as a plain Node.js or wait for a debugger. Another
 * program could use that to act as Script Orchard, so both are switched off
 * for good. The workspace runs in its own Node.js and needs neither.
 */
export const harden = (program) =>
  flipFuses(program, {
    version: FuseVersion.V1,
    // Apple's chips run only signed programs, so sign the changed one again.
    resetAdHocDarwinSignature: process.platform === "darwin",
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
  });
