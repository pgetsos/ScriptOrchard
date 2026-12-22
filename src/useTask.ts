import { useState } from "react";

/** Runs one task at a time for a dialogue, and keeps what went wrong. */
export function useTask() {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function run(task: () => Promise<unknown>) {
    wait(true);
    fail("");
    try {
      await task();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  return { busy, error, run };
}
