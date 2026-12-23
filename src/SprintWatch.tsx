import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { recallText } from "./local";
import { openSprint, sprint, waitingKey } from "./sprintState";
import type { Studio } from "./store";

const SprintRunner = lazy(() =>
  import("./Sprint").then((m) => ({ default: m.SprintRunner })),
);
const Clock = lazy(() =>
  import("./Sprint").then((m) => ({ default: m.SprintClock })),
);
const useSprint = () => useSyncExternalStore(sprint.subscribe, sprint.get);

/** Ends a sprint in time, whatever page is open. */
export function SprintWatch({ s }: { s: Studio }) {
  const [late, setLate] = useState(false);
  const { name } = s.user;
  useEffect(() => {
    const close = openSprint(name);
    setLate(!!recallText(waitingKey()));
    return close;
  }, [name]);
  const running = !!useSprint();
  // Once loaded it stays, to send what was written.
  const [used, use] = useState(false);
  if (running && !used) use(true);
  return used || late ? (
    <Suspense fallback={null}>
      <SprintRunner s={s} />
    </Suspense>
  ) : null;
}
/** Time and words of a sprint below the text. */
export function SprintInFooter({ s }: { s: Studio }) {
  return useSprint() ? (
    <Suspense fallback={null}>
      <Clock s={s} />
    </Suspense>
  ) : null;
}
