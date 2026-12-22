import type { Studio } from "./store";

// Another project opens as a new page, which ends everything that runs here.
// Work that would be lost registers itself, to be put away first.

const tasks = new Set<() => void>();
/** Whether the page is going away, so requests must outlive it. */
export let leaving = false;

/** Calls this before the page goes away. Returns how to take it back. */
export function beforeLeaving(putAway: () => void) {
  tasks.add(putAway);
  return () => void tasks.delete(putAway);
}
const putAll = () => {
  for (const putAway of tasks) putAway();
};
/** Puts work away and saves, before another project opens in this tab. */
export function saveAndLeave(s: Studio) {
  putAll();
  return s.save();
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    leaving = true;
    putAll();
  });
  window.addEventListener("pageshow", () => {
    leaving = false;
  });
}
