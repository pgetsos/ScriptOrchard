// What each person wrote on which day, and their sprints. These belong to that
// person alone: every function takes the name of the one who is signed in.
import type { DatabaseSync } from "node:sqlite";
import {
  isDay,
  noRest,
  type Rest,
  type Sprint,
} from "../shared/writingDays.ts";
import { settings } from "./settings.ts";

/** Sprints kept for one person. The oldest go first. */
const most = 2000;
const restKey = (name: string) => "rest-days:" + name;

export function writing(db: DatabaseSync) {
  const { read, write } = settings(db);
  const known = db
    .prepare("SELECT 1 FROM sqlite_master WHERE name='writing_days'")
    .get();
  db.exec(`
CREATE TABLE IF NOT EXISTS writing_days(name TEXT NOT NULL,book TEXT NOT NULL,day TEXT NOT NULL,words INTEGER NOT NULL,PRIMARY KEY(name,book,day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sprints(name TEXT NOT NULL,id TEXT NOT NULL,start INTEGER NOT NULL,minutes INTEGER NOT NULL,words INTEGER NOT NULL,PRIMARY KEY(name,id)) WITHOUT ROWID;
`);
  // Until now words were only counted for a project. Where nobody else has an
  // account, all of them are the owner's.
  if (!known && !db.prepare("SELECT 1 FROM writers LIMIT 1").get())
    db.exec(
      "INSERT INTO writing_days SELECT 'owner',book,day,words FROM activity WHERE book IS NOT NULL AND day IS NOT NULL AND words IS NOT NULL",
    );
  const add = db.prepare(
    "INSERT INTO writing_days VALUES(?,?,?,?) ON CONFLICT(name,book,day) DO UPDATE SET words=words+excluded.words",
  );
  return {
    /** Counts words of a save. Its transaction is the caller's. */
    wrote: (name: string, book: string, day: string, words: number) =>
      void add.run(name, book, day, words),
    days: (name: string) =>
      db
        .prepare(
          "SELECT book,day,words FROM writing_days WHERE name=? ORDER BY day,book",
        )
        .all(name) as { book: string; day: string; words: number }[],
    sprints: (name: string) =>
      db
        .prepare(
          "SELECT id,start,minutes,words FROM sprints WHERE name=? ORDER BY start DESC,id",
        )
        .all(name) as Sprint[],
    /** Stores finished sprints. One that arrives twice counts once. */
    addSprints(name: string, list: Sprint[]) {
      const insert = db.prepare(
        "INSERT INTO sprints VALUES(?,?,?,?,?) ON CONFLICT(name,id) DO NOTHING",
      );
      for (const { id, start, minutes, words } of list)
        insert.run(name, id, start, minutes, words);
      db.prepare(
        "DELETE FROM sprints WHERE name=? AND id NOT IN (SELECT id FROM sprints WHERE name=? ORDER BY start DESC,id LIMIT ?)",
      ).run(name, name, most);
    },
    rest(name: string): Rest {
      const saved = read<Partial<Rest>>(restKey(name));
      return {
        weekdays: saved?.weekdays ?? noRest.weekdays,
        days: (saved?.days ?? noRest.days).filter(isDay),
      };
    },
    setRest: (name: string, rest: Rest) => write(restKey(name), rest),
    /** Keeps the days of a project that is deleted, without saying which. */
    leaveProject(book: string) {
      db.prepare(
        "INSERT INTO writing_days SELECT name,'',day,sum(words) FROM writing_days WHERE book=? GROUP BY name,day ON CONFLICT(name,book,day) DO UPDATE SET words=words+excluded.words",
      ).run(book);
      db.prepare("DELETE FROM writing_days WHERE book=?").run(book);
    },
    /** Everything above about one person. */
    forget(name: string) {
      db.prepare("DELETE FROM writing_days WHERE name=?").run(name);
      db.prepare("DELETE FROM sprints WHERE name=?").run(name);
      db.prepare("DELETE FROM settings WHERE key=?").run(restKey(name));
    },
  };
}
