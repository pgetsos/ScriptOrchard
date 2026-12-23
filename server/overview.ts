// What the owner's Server page shows about storage, devices and backups.
import { statfsSync } from "node:fs";
import type { Services } from "./app.ts";
import { backupFiles } from "./backupFiles.ts";
import { missingFiles } from "./verification.ts";
import pkg from "../package.json" with { type: "json" };

const started = Date.now();

export function overview(tools: Services) {
  const { db, store, users } = tools;
  const read = (name: string) =>
    Number(Object.values(db.prepare("PRAGMA " + name).get()!)[0]);
  const page = read("page_size");
  const sums = (table: string) =>
    new Map(
      db
        .prepare(
          `SELECT book,count(*) AS files,sum(octet_length(body)) AS size FROM ${table} GROUP BY book`,
        )
        .all()
        .map((row) => [
          String(row.book),
          { files: Number(row.files), size: Number(row.size) },
        ]),
    );
  const history = sums("revisions"),
    media = sums("media"),
    none = { files: 0, size: 0 };
  const disk = statfsSync(tools.dir);
  const backups = backupFiles(tools.backupDir);
  const devices = new Map(
    tools.sessions.people().map((x) => [x.name, x] as const),
  );
  return {
    version: pkg.version,
    revision: process.env.WRITER_REVISION || "development",
    node: process.versions.node,
    started,
    database: {
      size: read("page_count") * page,
      /** Room inside the file that new writing uses first. */
      spare: read("freelist_count") * page,
      free: disk.bavail * disk.bsize,
    },
    projects: store.books().map(({ id }) => {
      const head = store.head(id);
      return {
        id,
        title: head?.project.title ?? id,
        text: head?.size ?? 0,
        history: history.get(id) ?? none,
        media: media.get(id) ?? none,
      };
    }),
    people: ["owner", ...users.list().map((u) => u.name)].map((name) => ({
      name,
      devices: devices.get(name)?.devices ?? 0,
      used: devices.get(name)?.used ?? null,
    })),
    backups: {
      ...tools.backupPlan,
      count: backups.length,
      size: backups.reduce((sum, file) => sum + file.size, 0),
      latest: backups[0],
      failed: tools.backupState.failed,
      missing: missingFiles(store),
    },
    offsite: tools.offsite.status(),
    ai: tools.ai.usage(),
    features: tools.features.all(),
    updates: tools.updates.status(),
  };
}
