import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Studio } from "./store";
import { changedWork, scenesNow, waitFor } from "./changedScenes";
import {
  automatic,
  delayed,
  queue,
  readAutomatic,
  run,
  send,
  submitting,
} from "./workQueue";
import type { Job } from "./workTasks";

/** Whether this writer sees a job. Game work is hidden with the game tools. */
export const visibleJob = (s: Studio, j: Job) =>
  s.gameTools || (!j.line && j.type !== "playtest");

/**
 * The part of Workshop that runs on every page: it follows the queue, says
 * when results are ready and sends changed scenes to the automatic team.
 */
export function AutoTeam({ s }: { s: Studio }) {
  const owner = s.user.role === "owner",
    current = s.page === "Workshop";
  const key = "notify:" + s.user.name;
  const [alerts, enableAlerts] = useState(localStorage.getItem(key) === "on");
  const auto = useSyncExternalStore(automatic.subscribe, automatic.get);
  useEffect(() => readAutomatic(s.user.name), [s.user.name]);
  useEffect(() => {
    const refresh = () => enableAlerts(localStorage.getItem(key) === "on");
    window.addEventListener("orchard-notify", refresh);
    return () => window.removeEventListener("orchard-notify", refresh);
  }, [key]);

  // The results that were ready before are not news.
  const seen = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    seen.current = undefined;
  }, [alerts, s.gameTools]);
  const announce = useEffectEvent(() => {
    if (!alerts) return;
    const ready = new Set(
      queue
        .get()!
        .jobs.filter((j) => visibleJob(s, j) && j.state === "ready")
        .map((j) => j.id),
    );
    const fresh =
      seen.current && Array.from(ready).some((id) => !seen.current!.has(id));
    seen.current = ready;
    if (!fresh) return;
    if (window.orchard) void window.orchard.jobDone().catch(() => {});
    else if ("Notification" in window && Notification.permission === "granted")
      new Notification("Script Orchard", {
        body: "New results are ready in Workshop.",
      });
  });
  useEffect(() => {
    const stop = queue.subscribe(() => announce());
    return () => void stop();
  }, []);
  useEffect(() => {
    if ((!current && !alerts) || !owner) return;
    void run();
    const timer = setInterval(() => void run(), current ? 3000 : 10000);
    return () => clearInterval(timer);
  }, [current, owner, alerts]);

  // Scenes as they were when the team last received them.
  const sent = useRef<Map<string, string> | null>(null);
  if (!sent.current) sent.current = scenesNow(s.rows);
  const [next, plan] = useState({ failures: 0, at: 0 });
  const start = useEffectEvent(() => {
    sent.current = scenesNow(s.rows);
    delayed.set("");
    plan({ failures: 0, at: 0 });
  });
  useEffect(() => {
    start();
    return () => delayed.set("");
  }, [auto]);
  const queueChanges = useEffectEvent(async () => {
    // Someone is sending work from the page. Look again after a pause.
    if (submitting.get()) return plan({ ...next });
    const { work, now } = changedWork(s.rows, sent.current!),
      before = sent.current;
    try {
      if (work.length) await send(s, work, auto);
      // Another model was chosen meanwhile, or none.
      if (sent.current !== before) return;
      // Only now, so a scene that did not arrive is sent again.
      sent.current = now;
      delayed.set("");
      if (next.failures) plan({ failures: 0, at: 0 });
    } catch (e: any) {
      if (sent.current !== before) return;
      const failures = next.failures + 1,
        at = Date.now() + waitFor(failures);
      delayed.set(
        "Changed scenes are waiting. " +
          e.message +
          " Trying again at " +
          new Date(at).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }) +
          ".",
      );
      plan({ failures, at });
    }
  });
  useEffect(() => {
    if (!auto || !owner) return;
    const timer = setTimeout(
      () => void queueChanges(),
      Math.max(waitFor(0), next.at - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [auto, owner, s.p.acts, next]);
  return null;
}
