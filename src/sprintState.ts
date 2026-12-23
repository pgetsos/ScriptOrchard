import type { Sprint } from "../shared/writingDays";
import { countWords } from "../shared/text";
import { keep, recall } from "./local";
import { channel } from "./ui";

// The sprint that is running. The browser remembers it, so it goes on after a
// reload, in another project and in a second tab. Everything else about sprints
// is in Sprint.tsx, which only loads when somebody starts one.

export const sprint = channel<Sprint | undefined>(undefined);
let key = "";
/** Finished sprints that the server doesn't have yet. */
export const waitingKey = () => key + ":done";
const stored = () => recall<Sprint | undefined>(key, undefined);

/** Continues the sprint of this person. */
export function openSprint(name: string) {
  key = "sprint:" + name;
  sprint.set(stored());
  const other = (e: StorageEvent) => {
    if (e.key === key) sprint.set(stored());
  };
  addEventListener("storage", other);
  return () => removeEventListener("storage", other);
}
export function setSprint(next?: Sprint) {
  keep(key, next ?? "");
  sprint.set(next);
}
/** Counts what was written in an editor, if a sprint is running. */
export function wroteWords(before: () => string, after: () => string) {
  if (!sprint.get()) return;
  const words = countWords(after()) - countWords(before());
  // Another tab may have counted words meanwhile.
  const now = stored() ?? sprint.get()!;
  if (words) setSprint({ ...now, words: now.words + words });
}
