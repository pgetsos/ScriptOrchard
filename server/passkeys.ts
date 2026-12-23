// Passkeys of each account. The database holds public keys only, so a copy of
// it signs nobody in. A passkey belongs to the site it was made on: browsers
// refuse it everywhere else, and so does this module.
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { Request } from "express";
import { z } from "zod";
import { log } from "./log.ts";
import { audit } from "./migrate.ts";
import { hostName, isHttps, isLocalName, isLoopback } from "./network.ts";
import { english, message, problem, type Message } from "../shared/message.ts";

/** Loaded when somebody uses a passkey, because it takes a while. */
const webauthn = () => import("@simplewebauthn/server");

/**
 * EdDSA, ES256 and RS256, which every device knows one of. The library would
 * add one that Node still calls experimental, and a passkey has to last.
 */
const algorithms = [-8, -7, -257];

export type Site = {
  /** The host name a passkey is tied to. */
  id: string;
  origin: string;
};
/** Why an address can't have passkeys, with the pattern of a text with values. */
type NoSite = { problem: string; message?: Message };
/** The site a request came to, or why this address can't have passkeys. */
export function siteOf(req: Request, publicUrl = ""): Site | NoSite {
  const host = req.get("host") ?? "",
    name = hostName(host);
  if (isLocalName(name) && !isIP(name))
    return {
      id: name,
      origin: (isHttps(req) ? "https://" : "http://") + host.toLowerCase(),
    };
  const chosen = URL.canParse(publicUrl) ? new URL(publicUrl) : undefined;
  if (chosen?.protocol === "https:" && !isIP(hostName(chosen.host)))
    return { id: hostName(chosen.host), origin: chosen.origin };
  if (isLoopback(name)) {
    const said = message(
      "Passkeys need a name instead of a number. Open {address} on this computer.",
      { address: "http://localhost" + (/:\d+$/.exec(host)?.[0] ?? "") },
    );
    return { problem: english(said), message: said };
  }
  if (!isHttps(req) || !name || isIP(name))
    // i18n
    return {
      problem:
        "Passkeys need HTTPS and a host name. Open the workspace at its https address, or at localhost on the server itself.",
    };
  return { id: name, origin: "https://" + host.toLowerCase() };
}

/** What a passkey is asked for. A challenge serves one of these only. */
type Purpose = "add" | "alone" | "second";
/** Challenges live in memory for a few minutes and work once. */
export function challenges(age = 5 * 60000, most = 5000) {
  type Open = {
    purpose: Purpose;
    who: string;
    site: Site;
    handle: string;
    expiry: number;
  };
  const open = new Map<string, Open>();
  return {
    issue(
      purpose: Purpose,
      who: string,
      site: Site,
      handle = "",
      now = Date.now(),
    ) {
      // The oldest come first, and expire first.
      for (const [value, item] of open) {
        if (item.expiry > now && open.size < most) break;
        open.delete(value);
      }
      const challenge = randomBytes(32).toString("base64url");
      open.set(challenge, { purpose, who, site, handle, expiry: now + age });
      return challenge;
    },
    take(challenge: string, purpose: Purpose, who: string, now = Date.now()) {
      const item = open.get(challenge);
      if (!item) return;
      open.delete(challenge);
      return item.purpose === purpose && item.who === who && item.expiry > now
        ? item
        : undefined;
    },
  };
}

const encoded = (most: number) =>
  z
    .string()
    .max(most)
    .regex(/^[\w-]*$/);
const credential = z.object({
  id: encoded(2000).min(1),
  rawId: encoded(2000),
  type: z.literal("public-key"),
  clientExtensionResults: z
    .object({ credProps: z.object({ rk: z.boolean().optional() }).optional() })
    .catch({}),
});
const answer = credential.extend({
  response: z.object({
    clientDataJSON: encoded(8000),
    authenticatorData: encoded(8000),
    signature: encoded(12000),
    userHandle: encoded(200).nullish(),
  }),
});
const creation = credential.extend({
  response: z.object({
    clientDataJSON: encoded(8000),
    attestationObject: encoded(60000),
    transports: z.array(z.string().max(20)).max(10).optional(),
  }),
});
/** The challenge an answer was made for. The signature is checked later. */
function challengeOf(clientData: string) {
  try {
    const data = JSON.parse(Buffer.from(clientData, "base64url").toString());
    return String(data.challenge);
  } catch {
    return "";
  }
}

/** Refused, with a message for the person who tried. */
export class PasskeyError extends Error {}
const expired = "This took too long. Try your passkey again.",
  unknown =
    "This passkey is not known here. It may have been removed, or belong to another account.";

export const passkeyLimit = 20;
export function passkeyTables(db: DatabaseSync) {
  db.exec(`
CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY,name TEXT NOT NULL,handle TEXT NOT NULL,site TEXT NOT NULL,key BLOB NOT NULL,counter INTEGER NOT NULL,transports TEXT NOT NULL,label TEXT NOT NULL,alone INTEGER NOT NULL,synced INTEGER NOT NULL,created INTEGER NOT NULL,used INTEGER);
CREATE INDEX IF NOT EXISTS passkey_name ON passkeys(name);
CREATE TRIGGER IF NOT EXISTS passkey_account AFTER DELETE ON writers BEGIN DELETE FROM passkeys WHERE name=old.name; END;
`);
}
export const labelOf = (value: unknown) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);

export function passkeys(db: DatabaseSync, publicUrl = "") {
  passkeyTables(db);
  const open = challenges();
  const rows = (name: string) =>
    db
      .prepare("SELECT * FROM passkeys WHERE name=? ORDER BY created")
      .all(name);
  const count = (name: string) =>
    Number(
      db.prepare("SELECT count(*) AS n FROM passkeys WHERE name=?").get(name)!
        .n,
    );
  const site = (req: Request) => siteOf(req, publicUrl);
  function siteFor(req: Request) {
    const found = site(req);
    if ("problem" in found)
      throw found.message
        ? problem(found.message.text, found.message.values, PasskeyError)
        : new PasskeyError(found.problem);
    return found;
  }
  const known = (list: ReturnType<typeof rows>) =>
    list.map((row) => ({
      id: String(row.id),
      transports: JSON.parse(String(row.transports)) as string[],
    }));

  /**
   * Checks an answer and returns the account it belongs to. Alone, the passkey
   * must have checked the person as well, by fingerprint, face or PIN.
   */
  async function verify(
    input: unknown,
    purpose: "alone" | "second",
    who: string,
  ) {
    const parsed = answer.safeParse(input);
    if (!parsed.success) throw new PasskeyError(unknown);
    const { response } = parsed.data;
    const challenge = challengeOf(response.clientDataJSON);
    // From here on the challenge is used up, whatever happens next.
    const from = open.take(challenge, purpose, who)?.site;
    if (!from) throw new PasskeyError(expired);
    const row = db
      .prepare("SELECT * FROM passkeys WHERE id=?")
      .get(parsed.data.id);
    if (
      !row ||
      (who && row.name !== who) ||
      row.site !== from.id ||
      (response.userHandle && response.userHandle !== row.handle)
    )
      throw new PasskeyError(unknown);
    const name = String(row.name);
    const { verifyAuthenticationResponse } = await webauthn();
    let counter: number;
    try {
      const { verified, authenticationInfo } =
        await verifyAuthenticationResponse({
          response: parsed.data as AuthenticationResponseJSON,
          expectedChallenge: challenge,
          expectedOrigin: from.origin,
          expectedRPID: from.id,
          requireUserVerification: purpose === "alone",
          credential: {
            id: String(row.id),
            publicKey: new Uint8Array(row.key as Uint8Array),
            // Compared below, where a copy can be told from a bad signature.
            counter: 0,
          },
        });
      if (!verified) throw Error("Wrong signature");
      counter = authenticationInfo.newCounter;
    } catch (error) {
      log("warn", "Passkey refused", { user: name, error });
      throw new PasskeyError(
        "This passkey could not be checked. Use the device’s fingerprint, face or PIN, and open the workspace at its usual address.",
      );
    }
    // Devices that count go up by at least one each time. A number seen before
    // means that somebody has a copy.
    const last = Number(row.counter);
    if ((counter || last) && counter <= last) {
      audit(db, "*", name, "Passkey refused", row.label + " · may be a copy");
      log("warn", "Passkey counter went back", { user: name });
      throw new PasskeyError(
        "This passkey may have been copied, so it was refused. Sign in another way, remove it and add a new one.",
      );
    }
    const saved = db
      .prepare(
        "UPDATE passkeys SET counter=?,used=? WHERE id=? AND name=? AND counter=?",
      )
      .run(counter, Date.now(), row.id, name, last);
    if (!saved.changes) throw new PasskeyError(unknown);
    return { name, label: String(row.label) };
  }

  /** Asks for one of the passkeys of an account, or for any on the device. */
  async function ask(purpose: "alone" | "second", who: string, from: Site) {
    const { generateAuthenticationOptions } = await webauthn();
    return generateAuthenticationOptions({
      rpID: from.id,
      challenge: Buffer.from(open.issue(purpose, who, from), "base64url"),
      timeout: 120000,
      userVerification: purpose === "alone" ? "required" : "discouraged",
      allowCredentials: who
        ? known(rows(who).filter((row) => row.site === from.id))
        : [],
    });
  }
  return {
    site,
    count,
    /** Whether anybody could sign in here with nothing but a passkey. */
    ready: (id: string) =>
      !!db
        .prepare("SELECT 1 FROM passkeys WHERE site=? AND alone=1 LIMIT 1")
        .get(id),
    list: (name: string) =>
      rows(name).map((row) => ({
        id: String(row.id),
        label: String(row.label),
        site: String(row.site),
        /** Kept on the device itself, so it works without a user name. */
        alone: !!row.alone,
        synced: !!row.synced,
        created: Number(row.created),
        used: row.used === null ? null : Number(row.used),
      })),
    /** The first part of adding one, for the session that asked. */
    async begin(name: string, session: string, req: Request) {
      const from = siteFor(req),
        list = rows(name);
      if (list.length >= passkeyLimit)
        throw problem(
          "An account can have {n} passkeys. Remove one first.",
          { n: passkeyLimit },
          PasskeyError,
        );
      // Tells accounts apart on the device without naming them.
      const handle = list.length
        ? String(list[0].handle)
        : randomBytes(24).toString("base64url");
      const { generateRegistrationOptions } = await webauthn();
      return generateRegistrationOptions({
        rpName: "Script Orchard",
        rpID: from.id,
        userName: name,
        userDisplayName: name,
        userID: new Uint8Array(Buffer.from(handle, "base64url")),
        challenge: Buffer.from(
          open.issue("add", session, from, handle),
          "base64url",
        ),
        timeout: 180000,
        attestationType: "none",
        supportedAlgorithmIDs: algorithms,
        excludeCredentials: known(list.filter((row) => row.site === from.id)),
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "preferred",
        },
      });
    },
    /** The second part: stores what the device made. */
    async finish(name: string, session: string, input: unknown, label: string) {
      const parsed = creation.safeParse(input);
      if (!parsed.success)
        throw new PasskeyError("The device sent no usable passkey. Try again.");
      const { response, clientExtensionResults } = parsed.data;
      const challenge = challengeOf(response.clientDataJSON);
      const asked = open.take(challenge, "add", session);
      if (!asked) throw new PasskeyError(expired);
      const { site: from, handle } = asked;
      const { verifyRegistrationResponse } = await webauthn();
      const made = await verifyRegistrationResponse({
        response: parsed.data as Parameters<
          typeof verifyRegistrationResponse
        >[0]["response"],
        expectedChallenge: challenge,
        expectedOrigin: from.origin,
        expectedRPID: from.id,
        requireUserVerification: false,
        supportedAlgorithmIDs: algorithms,
      }).catch((error) => {
        log("warn", "Passkey not added", { user: name, error });
        return undefined;
      });
      if (!made?.verified)
        throw new PasskeyError(
          "This passkey could not be checked. Open the workspace at its usual address and try again.",
        );
      const { credential, credentialBackedUp, userVerified } =
        made.registrationInfo;
      const list = rows(name);
      // The device chose where to keep it. Older browsers don't say.
      const alone = clientExtensionResults.credProps?.rk ?? userVerified;
      try {
        db.prepare(
          "INSERT INTO passkeys VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)",
        ).run(
          credential.id,
          name,
          handle,
          from.id,
          credential.publicKey,
          credential.counter,
          JSON.stringify(response.transports ?? []),
          label || "Passkey " + (list.length + 1),
          alone ? 1 : 0,
          credentialBackedUp ? 1 : 0,
          Date.now(),
        );
      } catch {
        throw new PasskeyError("This passkey was added before.");
      }
      return credential.id;
    },
    rename: (name: string, id: string, label: string) =>
      !!db
        .prepare("UPDATE passkeys SET label=? WHERE name=? AND id=?")
        .run(label, name, id).changes,
    remove(name: string, id: string) {
      const row = db
        .prepare("DELETE FROM passkeys WHERE name=? AND id=? RETURNING label")
        .get(name, id);
      return row && String(row.label);
    },
    /** Removes all of somebody's passkeys and returns how many there were. */
    removeAll: (name: string) =>
      Number(db.prepare("DELETE FROM passkeys WHERE name=?").run(name).changes),
    ask: (req: Request) => ask("alone", "", siteFor(req)),
    /** Undefined when the account has no passkey for this address. */
    async askSecond(name: string, req: Request) {
      const from = site(req);
      if ("problem" in from || !rows(name).some((row) => row.site === from.id))
        return;
      return ask("second", name, from);
    },
    verify,
  };
}
