import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import pkg from "../package.json" with { type: "json" };
import { schedule } from "./accounts.ts";
import { claimWorkspace, createApp, type DesktopService } from "./app.ts";
import { log, safeUrl } from "./log.ts";
import { mailSettings } from "./mail.ts";
import { closeIndex, useIndex } from "./memory.ts";
import { metricsToken } from "./metrics.ts";
import { allowedHosts } from "./network.ts";
import { projectSummary } from "./projects.ts";
import { graceful } from "./shutdown.ts";
import { openStore } from "./storage.ts";

// Desktop is started through private IPC. Never allow a network client to select this mode.
const windowKey = process.connected && process.env.ORCHARD_WINDOW_TOKEN;
if (windowKey) process.umask(0o077);
const local: DesktopService | undefined = windowKey
  ? await import(
      new URL("../packaging/standalone/service.mjs", import.meta.url).href
    )
  : undefined;
const dir = process.env.DATA_DIR || "data";
const password = process.env.WRITER_PASSWORD;
if (!password || password.length < 16)
  throw Error("Set WRITER_PASSWORD to at least 16 characters");
const backupDir = process.env.BACKUP_DIR || dir + "/backups";
const backupKeep = Number(process.env.BACKUP_KEEP || 14);
if (!Number.isInteger(backupKeep) || backupKeep < 1)
  throw Error("Set BACKUP_KEEP to a whole number of at least 1");
const backupSchedule = String(process.env.BACKUP_SCHEDULE || "daily");
if (
  !(local && backupSchedule === "hourly") &&
  !["daily", "on", "off"].includes(backupSchedule)
)
  throw Error("Set BACKUP_SCHEDULE to daily or off");
const bridgeToken = process.env.WRITER_BRIDGE_TOKEN;
if (bridgeToken && !/^[A-Za-z0-9._~-]{32,256}$/.test(bridgeToken))
  throw Error("Expected a 32–256 character WRITER_BRIDGE_TOKEN.");
const sessionIdleDays = Number(process.env.SESSION_IDLE_DAYS || 14);
if (!Number.isInteger(sessionIdleDays) || sessionIdleDays < 0)
  throw Error("Set SESSION_IDLE_DAYS to a whole number of days, or 0");
const port = Number(process.env.PORT || 3000),
  host = process.env.HOST || "127.0.0.1";

// Desktop keeps to itself.
const mail = local
  ? undefined
  : mailSettings(
      process.env.SMTP_URL,
      process.env.MAIL_FROM,
      process.env.PUBLIC_URL,
    );

mkdirSync(dir, { recursive: true });
const store = openStore(dir + "/writer.sqlite", process.env.SEED_PATH);
if (local) claimWorkspace(store.db, password);
useIndex(dir + "/memory.sqlite");
const { app, services, stop } = createApp({
  store,
  dir,
  backupDir,
  password,
  bridgeToken,
  desktopCompute: process.env.DESKTOP_COMPUTE === "1",
  trustProxy: process.env.TRUST_PROXY,
  hosts: allowedHosts(process.env.ALLOWED_HOSTS, process.env.PUBLIC_URL),
  publicUrl: process.env.PUBLIC_URL,
  mail,
  backupPlan: {
    schedule:
      backupSchedule === "off"
        ? "off"
        : backupSchedule === "hourly"
          ? "hourly"
          : "daily",
    keep: backupKeep,
  },
  sessionIdleDays,
  metricsToken: metricsToken(),
  window: windowKey ? { key: windowKey, host: windowHost } : undefined,
  local,
});
function windowHost() {
  const address = server.address();
  return address && typeof address !== "string"
    ? "127.0.0.1:" + address.port
    : "";
}

let backups: ReturnType<typeof schedule> | undefined;
process.on("uncaughtExceptionMonitor", (error, origin) =>
  log("error", "Uncaught exception", { origin, error }),
);
export const server = createServer(app);
server.once("error", (error: NodeJS.ErrnoException) => {
  if (local && error.code === "EADDRINUSE" && port) {
    server.listen(0, host);
    return;
  }
  log("error", "Server failed to start", { host, port, error });
  process.exit(1);
});
server.once("listening", () => {
  // Nothing is written to stdout before the server accepts connections.
  log("info", "Script Orchard ready on port " + port, {
    version: pkg.version,
    revision: process.env.WRITER_REVISION || "development",
    node: process.version,
    host,
    port,
    dataDir: dir,
    workspaceKey: services.workspaceKey,
    backups:
      backupSchedule === "off"
        ? { schedule: "off", dir: backupDir }
        : {
            schedule: backupSchedule === "hourly" ? "hourly" : "daily",
            dir: backupDir,
            keep: backupKeep,
          },
    secureSession: process.env.SECURE_COOKIE === "true",
    proxy: process.env.TRUST_PROXY || "none",
    desktopCompute: process.env.DESKTOP_COMPUTE === "1",
    bridgeOnly: !!bridgeToken,
    ollama: safeUrl(process.env.OLLAMA_URL || "http://127.0.0.1:11434"),
    email: mail ? "on" : "off",
    aiEndpoint: services.endpoint.summary() || "none",
    logLevel: process.env.LOG_LEVEL || "info",
  });
  if (backupSchedule !== "off")
    backups = schedule(
      store.db,
      backupDir,
      backupKeep,
      backupSchedule === "hourly",
      local ? local.backupStatus : services.backupDone,
    );
  if (local) {
    const address = server.address();
    if (address && typeof address !== "string")
      process.send?.({
        port: address.port,
        factor: !!services.factors.row("owner"),
        books: store.books().map((b) => b.id),
        untouched: store
          .books()
          .every((b) => projectSummary(store, b.id).untouched),
      });
  }
});
server.listen(port, host);
const lifecycle = graceful(server, {
  stop: () => Promise.all([stop(), backups?.stop()]),
  close: () => {
    // Fold the write-ahead log into the database before closing it.
    store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    local?.queue.close();
    closeIndex();
    store.close();
  },
});
if (local) {
  if (process.connected)
    process.once("disconnect", () => void lifecycle.shutdown("disconnect"));
  else void lifecycle.shutdown("disconnect");
}
