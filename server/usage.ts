// Who may use the models of this workspace, how often, and who did.
import type { DatabaseSync } from "node:sqlite";
import { can, type Role, type User } from "./access.ts";
import { settings } from "./settings.ts";
import { spare } from "./spare.ts";

const DAY = 86400000,
  keepDays = 90;
/**
 * The owner always may and people who can't write never can, so neither is a
 * choice. Co-owners count as editors here: the models are the owner's.
 */
const choices = ["editor"] as const satisfies Role[];
type Choice = (typeof choices)[number];
export type AiRules = {
  roles: Record<Choice, boolean>;
  /** Requests per person and day, or 0 for no limit. The owner has none. */
  daily: number;
};
const today = (back = 0) =>
  new Date(Date.now() - back * DAY).toISOString().slice(0, 10);

export function aiAccess(db: DatabaseSync) {
  const { read, write } = settings(db);
  db.exec(
    "CREATE TABLE IF NOT EXISTS ai_usage(name TEXT NOT NULL,day TEXT NOT NULL,requests INTEGER NOT NULL,PRIMARY KEY(name,day))",
  );
  /** Until the owner decides, editors may use AI as before. */
  function rules(): AiRules {
    const saved = read<Partial<AiRules>>("ai-access");
    return {
      roles: { editor: saved?.roles?.editor !== false },
      daily: saved?.daily || 0,
    };
  }
  const allowed = (role: Role) =>
    can(role, "manage") || (can(role, "write") && rules().roles.editor);
  const used = (name: string) =>
    Number(
      db
        .prepare("SELECT requests FROM ai_usage WHERE name=? AND day=?")
        .get(name, today())?.requests ?? 0,
    );
  return {
    rules,
    allowed,
    used,
    save(input: { roles?: Record<string, unknown>; daily?: unknown }) {
      const next = rules();
      for (const role of choices)
        if (typeof input.roles?.[role] === "boolean")
          next.roles[role] = input.roles[role];
      if (input.daily !== undefined) {
        const daily = input.daily;
        if (
          !Number.isInteger(daily) ||
          Number(daily) < 0 ||
          Number(daily) > 1e5
        )
          throw Error("Enter a whole number of requests, or 0 for no limit.");
        next.daily = Number(daily);
      }
      write("ai-access", next);
      return next;
    },
    /** Counts one request, or says why it is refused. */
    take(user: User): { status: number; error: string } | undefined {
      if (!allowed(user.role))
        return {
          status: 403,
          error: "The workspace owner has turned off AI for your role.",
        };
      const { daily } = rules();
      if (daily && !can(user.role, "manage") && used(user.name) >= daily)
        return {
          status: 429,
          error:
            "You have reached today’s limit of " +
            daily +
            (daily === 1 ? " AI request" : " AI requests") +
            ". The count starts again at 00:00 UTC.",
        };
      db.prepare(
        "INSERT INTO ai_usage VALUES(?,?,1) ON CONFLICT(name,day) DO UPDATE SET requests=requests+1",
      ).run(user.name, today());
    },
    /** Requests per person, for the owner. */
    usage() {
      spare(db, "AI requests", () =>
        db.prepare("DELETE FROM ai_usage WHERE day<?").run(today(keepDays)),
      );
      return db
        .prepare(
          `SELECT name,sum(CASE WHEN day=? THEN requests ELSE 0 END) AS today,
           sum(CASE WHEN day>? THEN requests ELSE 0 END) AS week,
           sum(requests) AS month
           FROM ai_usage WHERE day>? GROUP BY name ORDER BY month DESC,name LIMIT 200`,
        )
        .all(today(), today(7), today(30));
    },
    forget: (name: string) =>
      db.prepare("DELETE FROM ai_usage WHERE name=?").run(name),
  };
}
