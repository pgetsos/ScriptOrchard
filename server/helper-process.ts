import { writeFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type { News, Order } from "./helper.ts";

// The process that helper.ts starts. It only passes messages on, so it still
// notices when the server is gone while its worker is busy.

let sending = 0,
  over = false;
/** Ends the process once everything it said is on its way. */
const end = () => {
  if (over && !sending && process.connected) process.disconnect!();
};
const tell = (news: News) => {
  sending++;
  process.send!(news, () => {
    sending--;
    end();
  });
};
process.on("disconnect", () => process.exit());
// Ctrl+C reaches every process of a terminal. The server decides when to stop.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {});
if (process.platform === "linux")
  for (const [name, value] of [
    // When memory runs out, the system ends this process before the server.
    ["oom_score_adj", "1000"],
    // A crash must not leave a copy of the manuscript on the disk.
    ["coredump_filter", "0"],
  ])
    try {
      writeFileSync("/proc/self/" + name, value);
    } catch {
      // Some containers don't allow it.
    }

/** The memory of large files in a message, which can move without a copy. */
function memory(value: unknown, found = new Set<ArrayBuffer>()) {
  if (value instanceof Uint8Array) {
    if (value.buffer instanceof ArrayBuffer && value.buffer.byteLength > 1e6)
      found.add(value.buffer);
  } else if (value instanceof Map) value.forEach((x) => memory(x, found));
  else if (value && typeof value === "object")
    for (const x of Object.values(value)) memory(x, found);
  return found;
}

process.once("message", ({ file, workerData, resourceLimits }: Order) => {
  const worker = new Worker(new URL(file), {
    workerData,
    resourceLimits,
    transferList: [...memory(workerData)],
  });
  worker.on("message", (message) => tell({ message }));
  worker.on("error", (error: Error & { code?: string }) =>
    tell({
      error:
        error instanceof Error
          ? { name: error.name, message: error.message, code: error.code }
          : { name: "Error", message: "What was thrown is not an error" },
    }),
  );
  worker.on("exit", () => {
    over = true;
    end();
  });
  process.on("message", ({ message }: { message: unknown }) =>
    worker.postMessage(message, [...memory(message)]),
  );
});
