// Which cookies carry a session, and over which connections.
import type { Request, Response } from "express";
import { hostName, isHttps, isLocalName } from "./network.ts";
import type { Session } from "./sessions.ts";

const plain = "nw_session",
  // Browsers only take a cookie with this prefix from the site itself over
  // HTTPS, so no neighbouring site or plain connection can plant one.
  locked = "__Host-nw_session",
  known = "nw_device";
const read = (req: Request, name: string, value: string) =>
  req.headers.cookie?.match(
    new RegExp("(?:^|;\\s*)" + name + "=(" + value + ")(?:;|$)"),
  )?.[1];

const always = process.env.SECURE_COOKIE === "true";
/** Node's fetch, which the Desktop Bridge and scripts use, never sends this. */
const fromBrowser = (req: Request) => !!req.get("sec-fetch-site");
/**
 * The Desktop Bridge and the Desktop app look for the plain name, so only
 * browsers on HTTPS get the locked one.
 */
const useLocked = (req: Request) =>
  fromBrowser(req) &&
  (isHttps(req) || (always && !isLocalName(hostName(req.get("host")))));

const base = { httpOnly: true, sameSite: "strict" as const };
const plainOptions = (req: Request) => ({
  ...base,
  secure: always || isHttps(req),
  path: "/api",
});
const lockedOptions = { ...base, secure: true, path: "/" };

export function setSession(
  req: Request,
  res: Response,
  token: string,
  expiry: number,
) {
  const maxAge = expiry - Date.now();
  if (!useLocked(req))
    return res.cookie(plain, token, { ...plainOptions(req), maxAge });
  res.cookie(locked, token, { ...lockedOptions, maxAge });
  if (read(req, plain, "[^;]*")) res.clearCookie(plain, plainOptions(req));
}
export function clearSession(req: Request, res: Response) {
  res.clearCookie(plain, plainOptions(req));
  if (useLocked(req)) res.clearCookie(locked, lockedOptions);
  // Images and recordings may be cached. Offline drafts are not part of this.
  res.set("Clear-Site-Data", '"cache"');
}

/**
 * Finds the session of a request. A session from before the locked name keeps
 * working and moves to it. Any other plain cookie on an HTTPS site was not set
 * by this server and is ignored.
 */
export function readSession(
  req: Request,
  res: Response,
  find: (token: string) => Session | undefined,
) {
  const token = read(req, locked, "[a-f0-9]{64}");
  if (token) return find(token);
  const old = read(req, plain, "[a-f0-9]{64}");
  const found = old ? find(old) : undefined;
  if (!found || !useLocked(req)) return found;
  if (!found.legacy) return;
  setSession(req, res, old!, found.expiry);
  return found;
}

/** Marks a browser that has signed in before. See guesses.ts. */
export const readDevice = (req: Request) => read(req, known, "[\\w.-]{20,200}");
export function setDevice(req: Request, res: Response, value: string) {
  // The Desktop Bridge passes on one cookie only.
  if (fromBrowser(req))
    res.cookie(known, value, {
      ...plainOptions(req),
      path: "/api/login",
      maxAge: 180 * 86400000,
    });
}
