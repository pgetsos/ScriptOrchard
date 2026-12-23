import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/** The copies in the backup folder, the last name first. */
export function backupNames(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (x) =>
        x.isFile() &&
        /^writer-(?:\d{4}-\d\d-\d\d(?:T\d\d)?|manual-\d+)\.sqlite$/.test(
          x.name,
        ),
    )
    .map((x) => x.name)
    .sort()
    .reverse();
}
/**
 * The same with time and size, the newest first. Copies from a clock that was
 * ahead come last. Otherwise they would be the newest for good, and the ones
 * made since would be removed in their place.
 */
export function backupFiles(dir: string, now = Date.now()) {
  // The folder can be on another computer, with a slightly different time.
  const ahead = (time: number) => Number(time > now + 3600000);
  return backupNames(dir)
    .map((name) => {
      const { mtimeMs, size } = statSync(join(dir, name));
      return { name, modified: mtimeMs, size };
    })
    .sort(
      (a, b) =>
        ahead(a.modified) - ahead(b.modified) || b.modified - a.modified,
    );
}
/** Copies from the schedule. The others were asked for. */
export const isScheduled = ({ name }: { name: string }) =>
  !name.startsWith("writer-manual-");
/**
 * Removes copies that were not finished because the server was stopped. Each
 * takes as much room as the workspace. A new one can be another server's.
 */
export function removeUnfinished(dir: string, now = Date.now()) {
  if (!existsSync(dir)) return;
  const left = readdirSync(dir).filter((name) =>
    /^(?:writer-.+\.sqlite\.partial(?:-journal)?|\.verify-\w{6})$/.test(name),
  );
  for (const name of left) {
    const path = join(dir, name),
      age = now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now);
    if (Math.abs(age) > 86400000)
      rmSync(path, { force: true, recursive: true });
  }
}
