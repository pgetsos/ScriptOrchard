import { useEffect, useState } from "react";
import { api } from "./store";
import { Group } from "./ui";

/** What the owner should change about how the server is set up. */
export function ServerNotes() {
  const [proxy, set] = useState("");
  useEffect(() => {
    api<{ proxy: string | null }>("notices")
      .then((x) => set(x.proxy || ""))
      .catch(() => {});
  }, []);
  if (!proxy) return null;
  return (
    <Group title="Name your reverse proxy" name="proxy">
      <p>
        Requests reach this server through a proxy at <code>{proxy}</code>, but{" "}
        <code>TRUST_PROXY</code> is not set. Until it is, all writers share one
        limit for sign-in attempts and the logs show the proxy’s address instead
        of theirs.
      </p>
      <small>
        Set <code>TRUST_PROXY</code> to that address, or to the number of
        proxies in front of the server, and restart it. If you run no proxy, you
        can ignore this.
      </small>
    </Group>
  );
}
