import { mkdirSync, readdirSync, statSync } from "node:fs";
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
/** The same with time and size, the newest first. */
export const backupFiles = (dir: string) =>
  backupNames(dir)
    .map((name) => {
      const { mtimeMs, size } = statSync(join(dir, name));
      return { name, modified: mtimeMs, size };
    })
    .sort((a, b) => b.modified - a.modified);
