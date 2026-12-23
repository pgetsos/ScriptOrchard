import type { TestContext } from "node:test";

type Step = () => unknown;
const lists = new WeakMap<TestContext, Step[]>();
/**
 * Does this when the test ends, the last step first. t.after() starts with the
 * first one, but Windows can't delete a folder while a server has it open.
 * Every step runs, so a failure leaves nothing behind that keeps Node.js going.
 */
export function atEnd(t: TestContext, step: Step) {
  const known = lists.get(t);
  if (known) return void known.push(step);
  const steps = [step];
  lists.set(t, steps);
  t.after(async () => {
    const problems: unknown[] = [];
    for (const step of steps.reverse())
      try {
        await step();
      } catch (error) {
        problems.push(error);
      }
    if (problems.length) throw problems[0];
  });
}
