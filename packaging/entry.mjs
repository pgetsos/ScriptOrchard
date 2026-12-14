import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { slot } from "./updates.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
process.env.ORCHARD_HOME = root;
const marker = join(root, ".updates", "current.json");
const selection = existsSync(marker)
  ? JSON.parse(readFileSync(marker, "utf8"))
  : { active: "" };
const dir = slot(root, selection.active);
const args = process.argv.slice(2);
if (!args.length || ["--console", "--check-updates"].includes(args[0])) {
  const { manage } = await import(
    pathToFileURL(join(dir, "app/packaging/desktop.mjs"))
  );
  await manage(root, selection, args);
} else {
  const worker = spawn(
    join(dir, "runtime", process.platform === "win32" ? "node.exe" : "node"),
    [join(dir, "app/packaging/launcher.mjs"), ...args],
    { stdio: "inherit", windowsHide: true },
  );
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"])
    process.once(signal, () => worker.kill());
  worker.once("exit", (code) => (process.exitCode = code ?? 1));
}
