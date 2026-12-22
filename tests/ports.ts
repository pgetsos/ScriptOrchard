import { createServer, type AddressInfo } from "node:net";

/** Ask the system for unused ports, so two checkouts can be tested at once. */
export async function freePorts(count: number) {
  const servers = Array.from({ length: count }, () => createServer());
  try {
    return await Promise.all(
      servers.map(
        (server) =>
          new Promise<number>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () =>
              resolve((server.address() as AddressInfo).port),
            );
          }),
      ),
    );
  } finally {
    await Promise.all(
      servers.map((server) => new Promise((done) => server.close(done))),
    );
  }
}
export const freePort = async () => (await freePorts(1))[0];
