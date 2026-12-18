import type { Server } from "node:http";
import { log } from "./log.ts";
type Options = {
  // Ends streams and background work. Runs after the listener stops.
  stop: () => unknown;
  // Closes storage once open requests have finished or the drain period ends.
  close: () => unknown;
  timeout?: number;
  drain?: number;
  exit?: (code: number) => void;
};
// Stops accepting connections, finishes or aborts open work, closes storage
// and exits. A second signal or the timeout forces the process to exit.
export function graceful(server: Server, options: Options) {
  const {
    stop,
    close,
    timeout = 10000,
    drain = 5000,
    exit = (code: number) => process.exit(code),
  } = options;
  let stopping = false;
  async function shutdown(signal: string) {
    if (stopping) {
      log("warn", "Second signal received, exiting now", { signal });
      return exit(1);
    }
    stopping = true;
    const started = Date.now();
    log("info", "Shutting down", { signal });
    const force = setTimeout(() => {
      log("error", "Shutdown timed out, forcing exit", { timeoutMs: timeout });
      exit(1);
    }, timeout);
    force.unref();
    let failed = false;
    const step = async (name: string, run: () => unknown) => {
      try {
        await run();
      } catch (error) {
        failed = true;
        log("error", "Shutdown step failed", { step: name, error });
      }
    };
    const closed = new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    server.closeIdleConnections();
    await step("stop", stop);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      closed,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, drain);
        timer.unref();
      }),
    ]);
    clearTimeout(timer);
    server.closeAllConnections();
    await step("close", close);
    clearTimeout(force);
    log(failed ? "error" : "info", "Stopped", {
      durationMs: Date.now() - started,
    });
    exit(failed ? 1 : 0);
  }
  const onSignal = (signal: NodeJS.Signals) => void shutdown(signal);
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  return {
    get stopping() {
      return stopping;
    },
    shutdown,
    dispose() {
      process.off("SIGTERM", onSignal);
      process.off("SIGINT", onSignal);
    },
  };
}
