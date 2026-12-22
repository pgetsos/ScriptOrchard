import test from "node:test";
import assert from "node:assert/strict";
import { totp } from "../server/factors.ts";
import { startApp, until } from "./inProcess.ts";

/** The bytes behind the key an authenticator app shows. */
function fromBase32(key: string) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...key]
    .map((c) => letters.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
}

test("whatever signs a device out ends its stream, and only its own", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    let password = "a first long password";
    await app.services.users.add("ann", password, "editor");
    app.services.access.assign("ann", "main", "editor");
    const code = () => totp(secret, Math.floor(Date.now() / 30000));
    let secret = Buffer.alloc(0);
    const bystander = await app.listen(owner);
    /** Does something on one device and expects the other to be cut off. */
    async function cuts(
      what: string,
      act: (cookie: string) => Promise<Response>,
      { staysSignedIn = true } = {},
    ) {
      const here = await app.login("ann", password),
        there = await app.login("ann", password);
      const [mine, other] = [await app.listen(here), await app.listen(there)];
      assert.deepEqual([mine.status, other.status], [200, 200], what);
      const r = await act(here);
      assert.equal(r.status, 200, what + ": " + (await r.clone().text()));
      // The next check of every stream would only come after 20 seconds.
      await until(() => other.ended, 3000).catch(() => {
        throw Error(what + " left the stream open");
      });
      if (staysSignedIn) assert.equal(mine.ended, false, what);
      else await until(() => mine.ended, 3000);
      assert.equal(bystander.ended, false, what);
      mine.close();
    }

    await cuts("signing out one device", async (here) => {
      const { sessions } = await (await app.call("/api/sessions", here)).json();
      const [{ id }] = sessions.filter((x: any) => !x.current);
      return app.call("/api/sessions/" + id, here, {}, "DELETE");
    });
    await cuts("signing out the others", (here) =>
      app.call("/api/sessions", here, {}, "DELETE"),
    );
    await cuts("a new password", async (here) => {
      const current = password;
      password = "a second long password";
      return app.call("/api/password", here, { current, password });
    });
    await cuts(
      "a password reset by the owner",
      () => {
        password = "a third long password";
        return app.call("/api/accounts/password", owner, {
          name: "ann",
          password,
        });
      },
      { staysSignedIn: false },
    );
    await cuts("two-step sign-in", async (here) => {
      const setup = await app.call("/api/factor", here, {
        action: "setup",
        password,
      });
      secret = fromBase32((await setup.json()).key);
      return app.call("/api/factor", here, {
        action: "confirm",
        password,
        code: code(),
      });
    });
    bystander.close();
  } finally {
    await app.stop();
  }
});
