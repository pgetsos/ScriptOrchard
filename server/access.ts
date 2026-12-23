import type { DatabaseSync } from "node:sqlite";
import type { RequestHandler } from "express";
import type { Identity } from "./accounts.ts";
import { settings } from "./settings.ts";

/** What a person can be in a project. */
export type Role = "viewer" | "commenter" | "editor" | "co-owner" | "owner";
/** Somebody who came with a reader link and has no account. */
export type Guest = {
  link: string;
  /** Who this is, for what they write and how often they ask. */
  person: string;
  book: string;
  role: "viewer" | "commenter";
  /** The chapters the link is for. Undefined for all of them. */
  chapters?: readonly string[];
};
export type User = {
  name: string;
  /** Of the account at first, then the one in the project of a request. */
  role: Role;
  guest?: Guest;
};

/**
 * What a role may do in a project. Code asks for an ability, never for a role
 * name, so a new role is one more line here.
 */
// i18n: keys
const abilities = {
  // Reads the copy that shared/reader.ts makes, and nothing else.
  viewer: ["read"],
  // The same copy with the open comments, and a voice in them.
  commenter: ["read", "comment"],
  // Also sees unfinished work: drafts, notes, history and shared rooms, and
  // may let a program in with an access token.
  editor: ["read", "comment", "desk", "write", "program"],
  // Runs this project like the owner. "people" only while the owner agrees.
  "co-owner": ["read", "comment", "desk", "write", "program", "lead", "people"],
  // Also runs the workspace: accounts, backups, AI connections, settings.
  owner: [
    "read",
    "comment",
    "desk",
    "write",
    "program",
    "lead",
    "people",
    "manage",
  ],
} as const satisfies Record<Role, readonly string[]>;
export type Ability = (typeof abilities)["owner"][number];
export const roles = Object.keys(abilities) as Role[];
export const can = (role: Role, ability: Ability) =>
  (abilities[role] as readonly Ability[] | undefined)?.includes(ability) ??
  false;

// i18n
export const refusals: Record<Ability | "account", string> = {
  read: "Your account has no access to this project.",
  comment: "Your account can read this project, but not its comments.",
  desk: "Your account can read this project, but not its drafts, notes or history.",
  write: "This project is read only.",
  program: "Choose a project you can write in.",
  lead: "Only the owner and co-owners of this project can do this.",
  people: "Only the owner can manage people here.",
  manage: "Only the workspace owner can do this.",
  account: "Sign in with an account to do this.",
};

/** What an access token can be good for. */
export const scopes = ["read", "write", "export"] as const;
export type Scope = (typeof scopes)[number];

type Need =
  /** Answers strangers too, before anybody signs in. */
  | "anyone"
  /** The paired computer, which has a key of its own. */
  | "computer"
  /** Everybody who came in, also with a reader link. */
  | "visitor"
  /** Every account, whatever it may do in a project. */
  | "account"
  | Ability
  /** A program with an access token that has this permission. */
  | `token:${Scope}`;
type Rule = {
  needs: Need;
  /** Reader links may use this too. Everything else is closed to them. */
  guests?: true;
  /** The part of the address that names the project, instead of X-Project. */
  project?: string;
};
const guests = (needs: Ability): Rule => ({ needs, guests: true });
const named = (needs: Ability): Rule => ({ needs, project: "id" });

/**
 * Who may use which route. `guard` refuses everything that is not listed, and
 * tests/permissions.test.ts tries every route with every kind of visitor.
 */
export const routes: Record<string, Need | Rule> = {
  // Before signing in
  "GET /health": "anyone",
  "POST /csp-report": "anyone",
  "GET /api/bridge-check": "anyone",
  "POST /api/login": "anyone",
  "POST /api/link": "anyone",
  "POST /api/invitation": "anyone",
  "POST /api/invitation/accept": "anyone",
  "POST /api/compute/:op": "computer",
  // Has a token of its own, see metrics.ts.
  "GET /api/metrics": "anyone",
  "GET /api/login/passkey": "anyone",
  "POST /api/login/passkey": "anyone",
  "POST /api/login/passkey/options": "anyone",

  // One's own account
  "GET /api/source": "visitor",
  "DELETE /api/link": "visitor",
  "POST /api/logout": "account",
  "GET /api/factor": "account",
  "POST /api/factor": "account",
  "POST /api/password": "account",
  "GET /api/sessions": "account",
  "DELETE /api/sessions": "account",
  "DELETE /api/sessions/:id": "account",
  "POST /api/sessions/revoke-others": "account",
  "PUT /api/writing-tools": "account",
  "PUT /api/prompts": "account",
  "PUT /api/dictionary": "account",
  "PUT /api/language": "account",
  "GET /api/projects": "account",
  // Only ever about the person who asks.
  "GET /api/writing": "account",
  "DELETE /api/writing": "account",
  "PUT /api/writing/rest": "account",
  "POST /api/writing/sprints": "account",
  "POST /api/thesaurus": "account",
  "GET /api/thesaurus/licence": "account",
  "POST /api/invitation/join": "account",
  "GET /api/passkeys": "account",
  "POST /api/passkeys": "account",
  "PATCH /api/passkeys": "account",
  "DELETE /api/passkeys": "account",
  "POST /api/passkeys/options": "account",
  "POST /api/passkeys/check": "account",
  // Which project a token is for stands in the request, see "program".
  "GET /api/tokens": "account",
  "POST /api/tokens": "account",
  "DELETE /api/tokens": "account",

  // Reading. What somebody gets depends on `view` in app.ts.
  "GET /api/reading": guests("read"),
  "GET /api/project": "read",
  "GET /api/project/changes": "read",
  "GET /api/workspace": "read",
  "GET /api/live": "read",
  "GET /api/changes": guests("read"),
  "GET /api/comments": guests("comment"),
  "POST /api/comments": guests("comment"),
  "GET /api/media": "read",
  "GET /api/media/:id": guests("read"),
  "GET /api/pdf": "read",
  "GET /api/epub": "read",
  "GET /api/word": "read",
  "GET /api/manuscript": "read",
  "GET /api/final-draft": "read",
  "GET /api/chapters": "read",
  "GET /api/text": "read",
  // They only read, but say so much that they need a body.
  "POST /api/export": "read",
  "POST /api/export/preview": "read",
  "GET /api/godot-status": "read",
  "GET /api/providers": "read",
  "GET /api/models": "read",
  "GET /api/ai-access": "read",

  // The writers' desk
  "GET /api/activity": "desk",
  "GET /api/history": "desk",
  "GET /api/history/:id": "desk",
  "GET /api/room/:scene": "desk",
  // Whole projects. A reader's copy would look like a backup and lose
  // everything else when somebody restored it.
  "GET /api/backup": "desk",
  "GET /api/portable": "desk",
  "POST /api/recall": "desk",
  "POST /api/passages": "desk",

  // Looking after people
  "GET /api/links": "people",
  "POST /api/links": "people",
  "DELETE /api/links/:id": "people",
  "GET /api/invitations": "people",
  "POST /api/invitations": "people",
  "POST /api/invitations/:id/resend": "people",
  "DELETE /api/invitations/:id": "people",

  // Writing
  "PUT /api/project": "write",
  "POST /api/room/:scene": "write",
  "POST /api/media": "write",
  "POST /api/media/copy": "write",
  "POST /api/preview": "write",
  "POST /api/proof": "write",
  "POST /api/proof/word": "write",
  "POST /api/chat": "write",
  "POST /api/prompt": "write",

  // Running a project
  "PATCH /api/projects/:id": named("lead"),
  "DELETE /api/projects/:id": named("lead"),
  "GET /api/media-usage": "lead",
  "DELETE /api/media": "lead",
  "GET /api/audit": "lead",
  "GET /api/accounts": "people",
  "POST /api/accounts": "people",

  // Running the workspace
  "POST /api/accounts/password": "manage",
  "GET /api/co-owners": "manage",
  "PUT /api/co-owners": "manage",
  "POST /api/projects": "manage",
  "POST /api/projects/portable": "manage",
  "GET /api/notices": "manage",
  "GET /api/copies": "manage",
  "POST /api/copies": "manage",
  "DELETE /api/copies/:name": "manage",
  "POST /api/copies/preview": "manage",
  "GET /api/backup-health": "manage",
  "GET /api/server": "manage",
  "GET /api/server/features": "manage",
  "PUT /api/server/features": "manage",
  "POST /api/server/updates": "manage",
  "GET /api/server/offsite": "manage",
  "PUT /api/server/offsite": "manage",
  "DELETE /api/server/offsite": "manage",
  "POST /api/server/offsite/test": "manage",
  "POST /api/server/offsite/send": "manage",
  "POST /api/server/sign-out": "manage",
  "GET /api/server/webhooks": "manage",
  "POST /api/server/webhooks": "manage",
  "PUT /api/server/webhooks": "manage",
  "DELETE /api/server/webhooks": "manage",
  "POST /api/server/webhooks/test": "manage",
  // Jobs run on the models that the owner connected.
  "ALL /api/jobs": "manage",
  "PUT /api/ai-access": "manage",
  "GET /api/ai-endpoint": "manage",
  "PUT /api/ai-endpoint": "manage",
  "POST /api/ai-endpoint/test": "manage",

  // For programs, see routes/api.ts. A token works in one project, for as long
  // as its person has the ability "program" there.
  "GET /api/v1/projects": "token:read",
  "GET /api/v1/projects/:project": "token:read",
  "GET /api/v1/projects/:project/outline": "token:read",
  "GET /api/v1/projects/:project/words": "token:read",
  "GET /api/v1/projects/:project/scenes/:scene": "token:read",
  "PUT /api/v1/projects/:project/scenes/:scene": "token:write",
  "GET /api/v1/projects/:project/codex": "token:read",
  "GET /api/v1/projects/:project/codex/:entry": "token:read",
  "GET /api/v1/projects/:project/exports/:format": "token:export",

  // Only in the Desktop app
  "POST /api/desktop-recover": "manage",
  "GET /api/desktop-backups": "read",
  "POST /api/providers/sign-in": "manage",
  "POST /api/storyboard": "manage",
  "POST /api/sync-game": "manage",
};

type Match = Rule & { params: Record<string, string> };
const table = Object.entries(routes).map(([route, rule]) => {
  const [method, path] = route.split(" ");
  return {
    method,
    parts: path.split("/"),
    rule: typeof rule === "string" ? { needs: rule } : rule,
  };
});
/** The rule for a request. Fixed addresses win over those with a name in them. */
export function ruleFor(method: string, path: string): Match | undefined {
  // Express answers HEAD with GET, and accepts a slash at the end.
  const verb = method === "HEAD" ? "GET" : method,
    parts = path.replace(/(?<=[^/])\/$/, "").split("/");
  let found: Match | undefined;
  for (const { method: wanted, parts: pattern, rule } of table) {
    if (
      (wanted !== verb && wanted !== "ALL") ||
      pattern.length !== parts.length
    )
      continue;
    const params: Record<string, string> = {};
    const fits = pattern.every((part, i) => {
      if (part[0] !== ":" || !parts[i]) return part === parts[i];
      try {
        params[part.slice(1)] = decodeURIComponent(parts[i]);
        return true;
      } catch {
        return false;
      }
    });
    if (!fits) continue;
    if (!Object.keys(params).length) return { ...rule, params };
    found ??= { ...rule, params };
  }
  return found;
}

/** Roles that can be given to somebody in a project. */
export const givenRoles = [
  "viewer",
  "commenter",
  "editor",
  "co-owner",
] as const satisfies Role[];
export type GivenRole = (typeof givenRoles)[number];
export const isGiven = (role: unknown): role is GivenRole =>
  givenRoles.some((x) => x === role);

export function permissions(db: DatabaseSync) {
  const { read, write } = settings(db);
  /** Whether the owner lets co-owners manage the people of their projects. */
  const delegates = () =>
    read<{ people?: boolean }>("co-owners")?.people === true;
  function assign(name: string, book: string, role: string) {
    if (
      (role !== "none" && !isGiven(role)) ||
      !db.prepare("SELECT 1 FROM writers WHERE name=?").get(name) ||
      !db.prepare("SELECT 1 FROM books WHERE id=?").get(book)
    )
      throw Error("Invalid permission");
    db.prepare("INSERT OR REPLACE INTO project_access VALUES(?,?,?)").run(
      name,
      book,
      role,
    );
  }
  function role(user: User, book: string): Role | "none" {
    if (user.guest) return user.guest.book === book ? user.guest.role : "none";
    if (user.role === "owner") return "owner";
    const found = db
      .prepare("SELECT role FROM project_access WHERE name=? AND book=?")
      .get(user.name, book)?.role;
    return isGiven(found) ? found : "none";
  }
  /** Whether somebody has an ability in a project, now. */
  function may(user: User, book: string, ability: Ability) {
    const now = role(user, book);
    return (
      now !== "none" &&
      can(now, ability) &&
      (ability !== "people" || now === "owner" || delegates())
    );
  }
  /**
   * Whether somebody may change a role in a project from one to another. Who
   * is a co-owner stays the owner's decision.
   */
  function mayGive(user: User, book: string, from: string, to: string) {
    return (
      may(user, book, "people") &&
      (role(user, book) === "owner" || ![from, to].includes("co-owner"))
    );
  }
  /**
   * Somebody's role in a project, as the browser is told. `role` is one of the
   * three that pages know, `may` has everything else.
   */
  function told(user: User, book: string) {
    const now = role(user, book);
    return {
      role: now === "owner" || now === "none" ? now : accountRole(now),
      access: now,
      may: abilities.owner.filter((ability) => may(user, book, ability)),
    };
  }
  return {
    assign,
    role,
    told,
    may,
    mayGive,
    delegates,
    delegate: (people: boolean) => write("co-owners", { people }),
    forget: (name: string) =>
      db.prepare("DELETE FROM project_access WHERE name=?").run(name),
  };
}

const isForPrograms = (needs: Need): needs is `token:${Scope}` =>
  needs.startsWith("token:");
/** What a token has to be good for at an address for programs. */
export function scopeFor(method: string, path: string) {
  const needs = ruleFor(method, path)?.needs;
  return scopes.find((scope) => needs === `token:${scope}`);
}

/**
 * Stands before every route under /api that needs somebody to be signed in.
 * Finds the project of the request and the person's role in it, and refuses
 * what the table does not allow.
 */
export function guard({
  access,
  store,
}: {
  access: ReturnType<typeof permissions>;
  store: {
    universe(book: string): string | undefined;
    books(): { id: string }[];
  };
}): RequestHandler {
  return (req, res, next) => {
    const rule = ruleFor(req.method, req.baseUrl + req.path);
    // Programs don't come through here, and people don't use their addresses.
    if (!rule || isForPrograms(rule.needs))
      return res.status(404).json({ error: "Not found" });
    const { user } = res.locals,
      { needs } = rule;
    if (user.guest && needs !== "visitor" && !rule.guests)
      return res.status(403).json({ error: refusals.account });
    if (
      needs === "anyone" ||
      needs === "computer" ||
      needs === "visitor" ||
      needs === "account"
    )
      return next();
    const book =
      user.guest?.book ??
      (rule.project
        ? rule.params[rule.project]
        : String(req.get("X-Project") || req.query.book || "main"));
    const role = store.universe(book) ? access.role(user, book) : undefined;
    if (!role || role === "none") {
      // A deleted or mistyped project opens the first one the writer can use.
      if (req.path === "/workspace" && req.method === "GET") {
        const first = store
          .books()
          .find((b) => access.role(user, b.id) !== "none");
        return res.json(first ? { redirectBook: first.id } : null);
      }
      return role
        ? res.status(403).json({ error: refusals.read })
        : res.status(404).json({ error: "Project unavailable" });
    }
    if (!access.may(user, book, needs))
      return res.status(403).json({ error: refusals[needs] });
    res.locals.user = { ...user, role };
    res.locals.book = book;
    next();
  };
}

/** The role an account has before it opens a project. */
export const accountRole = (role: GivenRole): Identity["role"] =>
  can(role, "write") ? "editor" : "viewer";
