import "./statistics.css";
import {
  useEffect,
  useEffectEvent,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { Square, Timer } from "lucide-react";
import { sprintMinutes, type Sprint } from "../shared/writingDays";
import { keep, recall, recallText } from "./local";
import { setSprint, sprint, waitingKey } from "./sprintState";
import { api, type Studio } from "./store";
import { notify } from "./ui";

const minute = 60_000;
const useSprint = () => useSyncExternalStore(sprint.subscribe, sprint.get);
const number = (n: number) => n.toLocaleString().replace("-", "\u2212");
const words = (n: number) => number(n) + (n === 1 ? " word" : " words");
const minutes = (n: number) => n + (n === 1 ? " minute" : " minutes");
const end = (now: Sprint) => now.start + now.minutes * minute;

function waiting() {
  const list = recall<unknown>(waitingKey(), []);
  return Array.isArray(list) ? (list as Sprint[]) : [];
}
/** Sends finished sprints. Without a connection they stay for the next time. */
async function send() {
  const list = waiting();
  if (!list.length) return;
  try {
    await api("writing/sprints", "POST", { sprints: list });
  } catch (e) {
    // Offline, or signed out. The server refuses only what is damaged.
    if (e instanceof TypeError || !navigator.onLine) return;
    if (!/can’t be saved/.test((e as Error).message)) return;
  }
  const sent = new Set(list.map((x) => x.id));
  const rest = waiting().filter((x) => !sent.has(x.id));
  keep(waitingKey(), rest.length ? rest : "");
}
/** Ends the sprint, in time or early, without getting in the way. */
function finish(flush: () => void) {
  // The last words are still on their way from the editor.
  flush();
  const now = sprint.get();
  if (!now) return;
  setSprint();
  const spent = Math.round((Date.now() - now.start) / minute);
  if (spent < 1) return notify("The sprint ended before it was a minute old.");
  const done = { ...now, minutes: Math.min(now.minutes, spent) };
  keep(waitingKey(), [...waiting(), done].slice(-200));
  void send();
  notify(`Sprint finished: ${words(done.words)} in ${minutes(done.minutes)}.`, {
    seconds: 15,
  });
}

export function SprintRunner({ s }: { s: Studio }) {
  const now = useSprint();
  const stop = useEffectEvent(() => finish(s.flushEdits));
  const due = now && end(now);
  useEffect(() => {
    if (!due) return;
    // A device that slept wakes up late, so the clock decides.
    const timer = setTimeout(stop, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [due]);
  useEffect(() => {
    void send();
    const online = () => void send();
    addEventListener("online", online);
    return () => removeEventListener("online", online);
  }, []);
  return null;
}

/** The minutes that are left, without seconds that call for attention. */
function useLeft(now: Sprint | undefined) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!now) return;
    const timer = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, [now]);
  return now ? Math.max(1, Math.ceil((end(now) - Date.now()) / minute)) : 0;
}
export function SprintClock({ s }: { s: Studio }) {
  const now = useSprint(),
    left = useLeft(now);
  if (!now) return null;
  return (
    <div className="sprint-clock" role="group" aria-label="Sprint">
      <Timer aria-hidden="true" />
      <span>
        {left} min<span className="sr-only"> left</span> · {number(now.words)}
        <span className="sprint-unit">
          {now.words === 1 ? " word" : " words"}
        </span>
      </span>
      <button
        className="icon"
        title="End sprint"
        aria-label="End sprint"
        onClick={() => finish(s.flushEdits)}
      >
        <Square />
      </button>
    </div>
  );
}

/** Starts a sprint, among the writing goals. */
export function SprintStart({ s, close }: { s: Studio; close: () => void }) {
  const now = useSprint(),
    left = useLeft(now),
    id = useId();
  const lastKey = "sprint-minutes";
  const [length, setLength] = useState(recallText(lastKey) || "25");
  const { least, most } = sprintMinutes;
  function start() {
    const n = Math.round(Number(length));
    if (!(n >= least && n <= most)) return;
    keep(lastKey, String(n));
    // What was typed before doesn't belong to the sprint.
    s.flushEdits();
    setSprint({
      id: crypto.randomUUID(),
      start: Date.now(),
      minutes: n,
      words: 0,
    });
    close();
    document
      .querySelector<HTMLElement>(".tiptap[contenteditable=true]")
      ?.focus();
  }
  return (
    <section className="sprint-start" aria-labelledby={id}>
      <strong id={id}>Sprint</strong>
      {now ? (
        <div className="flow">
          <span>
            {minutes(left)} left · {words(now.words)}
          </span>
          <button className="secondary" onClick={() => finish(s.flushEdits)}>
            End sprint
          </button>
        </div>
      ) : s.user.role === "viewer" ? null : (
        <form
          className="flow"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <label>
            Minutes
            <input
              type="number"
              required
              min={least}
              max={most}
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
          </label>
          <button className="secondary">Start sprint</button>
        </form>
      )}
      <button
        className="sprint-more"
        onClick={() => s.open("Writing statistics")}
      >
        Writing statistics
      </button>
    </section>
  );
}
