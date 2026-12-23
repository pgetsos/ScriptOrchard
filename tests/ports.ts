import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

/**
 * Unused ports, so two checkouts can be tested at once. They lie below those
 * that the system gives away itself, or another test could get one of them
 * before the program that it is for has started.
 */
export async function freePorts(count: number) {
  const free = new Set<number>();
  for (let tries = 0; free.size < count; tries++) {
    if (tries > 200) throw Error("No free port found.");
    const port = randomInt(15_000, 32_000),
      server = createServer();
    try {
      await once(server.listen(port, "127.0.0.1"), "listening");
      free.add(port);
    } catch {
      continue;
    } finally {
      await new Promise((done) => server.close(done));
    }
  }
  return [...free];
}
export const freePort = async () => (await freePorts(1))[0];
