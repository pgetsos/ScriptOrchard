// Invitations: making, sending and withdrawing them, and accepting one.
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { strongPassword } from "../accounts.ts";
import {
  accountRole,
  can,
  givenRoles,
  refusals,
  type GivenRole,
  type User,
} from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { readSession, setDevice, setSession } from "../cookies.ts";
import { deviceName } from "../device.ts";
import { higher, type Invitation, type Place } from "../invitations.ts";
import { isAddress } from "../mail.ts";
import { audit, transaction } from "../migrate.ts";
import { projectSummary } from "../projects.ts";
import { plainName } from "../linkTokens.ts";
import { refusal } from "../../shared/message.ts";

// i18n
const ended: Record<string, string> = {
  used: "This invitation has been used. If that was you, sign in. If not, tell the person who invited you.",
  expired:
    "This invitation has expired. Ask the person who invited you for a new one.",
  withdrawn:
    "This invitation no longer works. Ask the person who invited you for a new one.",
  unknown:
    "This invitation does not work. Check that you copied all of the link, or ask for a new one.",
};
const open = 200;
const wanted = z.object({
  email: z.string().max(300).default(""),
  /** How the invited person knows the owner. */
  sender: z.string().max(500).default(""),
  projects: z
    .array(z.object({ id: z.string().max(100), role: z.enum(givenRoles) }))
    .min(1)
    .max(200),
});

/** Looks invitations up, with what they are worth now. */
function readers({ access, invitations, store }: Services) {
  /**
   * The projects that an invitation still opens. A co-owner's invitation is
   * worth as much as what they may do now.
   */
  const placesOf = ({ creator, places }: Invitation) =>
    places.filter(
      ({ book, role }) =>
        store.universe(book) &&
        access.mayGive(
          { name: creator, role: creator === "owner" ? "owner" : "viewer" },
          book,
          "none",
          role,
        ),
    );
  /** The invitation behind a token, or an answer that says why there is none. */
  function find(req: Request, res: Response) {
    const found = invitations.byToken(req.body.token);
    const places = found ? placesOf(found) : [];
    const state =
      found?.state === "open" && !places.length ? "withdrawn" : found?.state;
    if (found && state === "open") return { invitation: found, places };
    res
      .status(410)
      .json({ error: ended[state ?? "unknown"], state: state ?? "unknown" });
    return undefined;
  }
  return { placesOf, find };
}

/** Accepting an invitation, before anybody is signed in. */
export function invitationEntry(app: Express, tools: Services) {
  const { db, guesses, invitations, sessions, store, users } = tools;
  const { find } = readers(tools);
  const signedIn = (req: Request, res: Response) =>
    readSession(req, res, (token) =>
      sessions.find(token, deviceName(req.get("user-agent"))),
    )?.user;
  const slow = rateLimit({
    windowMs: 60000,
    limit: 20,
    skipSuccessfulRequests: true,
  });
  app.post("/api/invitation", slow, json("2kb"), (req, res) => {
    const found = find(req, res);
    if (!found) return;
    const { sender, expires } = found.invitation;
    res.json({
      sender,
      expires,
      projects: found.places.map(({ book, role }) => ({
        title: projectSummary(store, book).title,
        role,
      })),
      signedIn: signedIn(req, res)?.name,
    });
  });
  app.post("/api/invitation/accept", slow, json("4kb"), async (req, res) => {
    if (!find(req, res)) return;
    const name = String(req.body.name ?? "")
        .trim()
        .toLowerCase(),
      password = String(req.body.password ?? "");
    if (!users.fits(name))
      return res.status(400).json({
        error:
          "Use 2 to 32 letters, digits, dots, dashes or underscores for the username. “owner” is taken.",
      });
    if (!strongPassword(password))
      return res
        .status(400)
        .json({ error: "Use 16 to 256 characters for the password." });
    const taken = () =>
      res.status(409).json({
        error: "Somebody here has this username. Choose another one.",
      });
    if (users.exists(name)) return taken();
    const sealed = await users.seal(password);
    // Nothing below waits, so an invitation makes one account only.
    const again = find(req, res);
    if (!again) return;
    if (users.exists(name)) return taken();
    const { invitation, places } = again;
    const best = places.reduce<GivenRole>(
      (role, place) => higher(role, place.role),
      "viewer",
    );
    transaction(db, () => {
      users.insert(name, accountRole(best), sealed);
      join(tools, name, places);
      invitations.use(invitation.id, name);
    });
    // Whoever is signed in on this browser stays who they are.
    const other = signedIn(req, res)?.name;
    if (!other) {
      const user = { name, role: accountRole(best) };
      const { token, expiry } = sessions.start(
        user,
        deviceName(req.get("user-agent")),
      );
      audit(db, "*", name, "Sign in", user.role);
      setSession(req, res, token, expiry);
      setDevice(req, res, guesses.remember(name));
    }
    res.json({ name, book: places[0].book, signedIn: other });
  });
}
/** Gives an account the roles of an invitation. Nobody loses one by it. */
function join({ access, db }: Services, name: string, places: Place[]) {
  for (const { book, role } of places) {
    const old = access.role({ name, role: "viewer" }, book);
    access.assign(name, book, higher(old, role));
    audit(db, book, name, "Account", name + " · joined · " + role);
  }
}

export function invitationRoutes(app: Express, tools: Services) {
  const { access, db, invitations, publicUrl, send, store } = tools;
  const { find, placesOf } = readers(tools);
  // Somebody who has an account takes the new projects into it.
  app.post("/api/invitation/join", json("2kb"), (req, res) => {
    const found = find(req, res);
    if (!found) return;
    const { name, role } = res.locals.user;
    if (role === "owner")
      return res.status(400).json({
        error:
          "You are the owner of this workspace, so you have everything already.",
      });
    transaction(db, () => {
      join(tools, name, found.places);
      invitations.use(found.invitation.id, name);
    });
    res.json({ name, book: found.places[0].book });
  });

  /** The invitations somebody looks after: the owner all, others their own. */
  const list = (user: User) =>
    invitations
      .list(can(user.role, "manage") ? undefined : user.name)
      .map((invitation) => {
        const places = placesOf(invitation);
        const { id, email, creator, created, expires, used, name } = invitation;
        return {
          id,
          email,
          creator,
          created,
          expires,
          used,
          name,
          state:
            invitation.state === "open" && !places.length
              ? "withdrawn"
              : invitation.state,
          projects: (invitation.used ? invitation.places : places).map(
            ({ book, role }) => ({
              id: book,
              // Whoever made it may have lost the project since.
              title:
                can(user.role, "manage") || access.role(user, book) !== "none"
                  ? projectSummary(store, book).title
                  : "Another project",
              role,
            }),
          ),
        };
      });
  const all = (user: User) => ({ email: !!send, invitations: list(user) });
  /** Sends the link. Tells in words when that didn't work. */
  async function mail(invitation: Invitation, token: string) {
    if (!invitation.email || !send) return {};
    try {
      await send(
        letter(
          invitation,
          placesOf(invitation).map(({ book, role }) => ({
            title: projectSummary(store, book).title,
            role,
          })),
          new URL("/join#" + token, publicUrl).href,
        ),
      );
      return { sent: true };
    } catch (e: any) {
      return { sent: false, problem: e.message as string };
    }
  }
  // Nobody can use this server to send a flood of messages.
  const mails = rateLimit({
    windowMs: 3600000,
    limit: 30,
    keyGenerator: (_req, res) => String((res as Response).locals.user.name),
    // An invitation without an address is only a link to copy.
    skip: (req) => !!req.body && !req.body.email,
    message: {
      error: "You sent many invitations in the last hour. Try again later.",
    },
  });
  app.get("/api/invitations", (_req, res) => res.json(all(res.locals.user)));
  app.post("/api/invitations", json("32kb"), mails, async (req, res) => {
    const { user } = res.locals,
      asked = wanted.safeParse(req.body);
    if (!asked.success)
      return res.status(400).json({
        error: "Choose at least one project and a role in it.",
      });
    const { projects } = asked.data,
      email = asked.data.email.trim();
    if (email && !isAddress(email))
      return res.status(400).json({ error: "Check the email address." });
    if (email && !send)
      return res.status(409).json({
        error: "This server can’t send email. Copy a link instead.",
      });
    const places = [...new Map(projects.map((p) => [p.id, p.role]))].map(
      ([book, role]) => ({ book, role }),
    );
    if (
      places.some(
        ({ book, role }) =>
          !store.universe(book) || !access.mayGive(user, book, "none", role),
      )
    )
      return res.status(403).json({ error: refusals.people });
    // One co-owner can't use up the places of the others.
    const waiting = (creator?: string) =>
      invitations.list(creator).filter((x) => x.state === "open").length;
    const own = can(user.role, "manage") ? open : open / 4;
    if (waiting(user.name) >= own || waiting() >= open)
      return res
        .status(409)
        .json(
          refusal(
            "Too many invitations are waiting for an answer. Each person can have {own}, and the server {all}. Withdraw some first.",
            { own, all: open },
          ),
        );
    // Others can't write in the name of somebody else.
    const sender =
      (can(user.role, "manage") && plainName(asked.data.sender)) ||
      (user.name === "owner" ? "The owner of this workspace" : user.name);
    const { id, token } = transaction(db, () =>
      invitations.create({ email, sender, creator: user.name }, places),
    );
    for (const { book, role } of places)
      audit(db, book, user.name, "Invitation", role + " · made");
    const sent = await mail(invitations.get(id)!, token);
    res.json({ id, token, ...sent, ...all(user) });
  });
  /** An invitation of this person that nobody has used, or an answer. */
  function own(req: Request<{ id: string }>, res: Response) {
    const { user } = res.locals,
      found = invitations.get(req.params.id);
    if (
      found &&
      (can(user.role, "manage") || found.creator === user.name) &&
      ["open", "expired"].includes(found.state) &&
      placesOf(found).length
    )
      return found;
    res.status(404).json({ error: "This invitation is no longer open." });
    return undefined;
  }
  app.post(
    "/api/invitations/:id/resend",
    mails,
    async (req: Request<{ id: string }>, res) => {
      const found = own(req, res);
      if (!found) return;
      // The link in the last message stops working.
      const token = invitations.renew(found.id);
      const sent = await mail(invitations.get(found.id)!, token);
      res.json({ id: found.id, token, ...sent, ...all(res.locals.user) });
    },
  );
  app.delete("/api/invitations/:id", (req, res) => {
    const found = own(req, res);
    if (!found) return;
    invitations.withdraw(found.id);
    for (const { book, role } of found.places)
      audit(
        db,
        book,
        res.locals.user.name,
        "Invitation",
        role + " · withdrawn",
      );
    res.json(all(res.locals.user));
  });

  app.get("/api/co-owners", (_req, res) =>
    res.json({ people: access.delegates() }),
  );
  app.put("/api/co-owners", json("1kb"), (req, res) => {
    const { people } = req.body;
    if (typeof people !== "boolean")
      return res.status(400).json({ error: "Choose on or off." });
    access.delegate(people);
    audit(
      db,
      "*",
      res.locals.user.name,
      "Co-owners",
      people ? "may manage people" : "may not manage people",
    );
    res.json({ people });
  });
}

const tasks: Record<GivenRole, string> = {
  viewer: "read",
  commenter: "read and comment on",
  editor: "write on",
  "co-owner": "run",
};
/** The whole message, in plain text and without anything that counts readers. */
function letter(
  { sender, email, expires }: Invitation,
  projects: { title: string; role: GivenRole }[],
  link: string,
) {
  const title = (text: string) => plainName(text, 80) || "Untitled";
  const day = new Date(expires).toLocaleDateString("en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  const what =
    projects.length === 1
      ? `${sender} invites you to ${tasks[projects[0].role]} “${title(projects[0].title)}” in Script Orchard, a private writing studio.`
      : `${sender} invites you to Script Orchard, a private writing studio. You can:\n\n` +
        projects
          .map((p) => `- ${tasks[p.role]} “${title(p.title)}”`)
          .join("\n");
  return {
    to: email,
    subject:
      projects.length === 1
        ? `${sender} invites you to “${title(projects[0].title)}”`
        : `${sender} invites you to Script Orchard`,
    text: `Hello,

${what}

Open this link to choose a username and a password:

${link}

The link works once, until ${day}. It is only for you, so please don’t pass it on.

If you didn’t expect this message, you can delete it. Nothing happens until you open the link and choose a password.
`,
  };
}
