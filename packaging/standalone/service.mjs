// Use the bundled stock Node runtime for SQLite and TypeScript on both platforms.
import { once } from "node:events";

process.umask(0o077);
const workspace = process.argv[2] === "workspace";
const service = workspace
  ? await import("../../server/main.ts")
  : await import("../../bridge.mjs");
const listener = workspace ? service.server : service.listener;
if (!listener.listening) await once(listener, "listening");
async function stop() {
  if (workspace) process.emit("SIGTERM", "SIGTERM");
  else {
    await service.closeBridge();
    // Let pending network and IPC handles drain before Node exits on Windows.
    process.exitCode = 0;
  }
}
if (!process.connected) await stop();
else {
  process.once("disconnect", stop);
  process.send({ port: listener.address().port });
}
