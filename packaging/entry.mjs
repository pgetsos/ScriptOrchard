import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { selected, slot } from "./updates.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
process.env.ORCHARD_HOME = root;
const selection = selected(root);
const dir = slot(root, selection.active);
const args = process.argv.slice(2);
if (!args.length || ["--console", "--check-updates"].includes(args[0])) {
  try {
    const { manage } = await import(
      pathToFileURL(join(dir, "app/packaging/desktop.mjs"))
    );
    await manage(root, selection, args);
  } catch (error) {
    // Started from a menu, nobody sees the console. Windows shows the text in
    // a message box instead.
    if (!args.length && process.platform === "linux" && !process.stderr.isTTY)
      spawnSync("notify-send", ["Script Orchard", error.message], {
        timeout: 5000,
      });
    process.stderr.write(error.message + "\n", () => process.exit(1));
  }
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
