/** Time for tests that only passes when they say so. */
export function fakeClock() {
  let now = Date.parse("2026-01-01T12:00:00Z"),
    count = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  };
  return {
    now: () => now,
    random: () => 0.5,
    after(ms: number, run: () => void) {
      const key = ++count;
      timers.set(key, { at: now + ms, run });
      return () => void timers.delete(key);
    },
    async pass(ms: number) {
      const end = now + ms;
      for (;;) {
        await settle();
        const [next] = [...timers].sort((a, b) => a[1].at - b[1].at);
        if (!next || next[1].at > end) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].run();
      }
      now = end;
    },
  };
}
export type FakeClock = ReturnType<typeof fakeClock>;
