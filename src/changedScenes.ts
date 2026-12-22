import type { Studio } from "./store";
import { chapterTask, clean, factsTask, type Work } from "./workTasks.ts";

// Which scenes the automatic team has not received yet, and when to send them.

type Rows = Studio["rows"];
const pause = 12_000,
  longest = 10 * 60_000;

/** How long to wait after the last edit, or after a number of failures. */
export const waitFor = (failures: number) =>
  Math.min(longest, pause * 2 ** failures);
/** What matters to the team in every scene. */
export const scenesNow = (rows: Rows) =>
  new Map(rows.map((r) => [r.scene.id, r.scene.body + "|" + r.scene.status]));
/** Requests for the scenes that are not as they were when last sent. */
export function changedWork(rows: Rows, sent: Map<string, string>) {
  const now = scenesNow(rows),
    chapters = new Set<string>(),
    work: Work[] = [];
  for (const r of rows) {
    if (sent.get(r.scene.id) === now.get(r.scene.id) || !clean(r.scene.body))
      continue;
    work.push({ ...factsTask(r), key: "facts:" + r.scene.id });
    if (
      !chapters.has(r.chapter.id) &&
      r.chapter.scenes.every((x) => x.status === "Complete")
    ) {
      work.push({ ...chapterTask(r), key: "summary:" + r.chapter.id });
      chapters.add(r.chapter.id);
    }
  }
  return { work, now };
}
