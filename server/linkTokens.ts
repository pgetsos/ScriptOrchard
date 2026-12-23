// Secrets in the addresses of reader links and invitations, and names of
// people without an account.
import { createHash, randomBytes } from "node:crypto";

/** 256 random bits. Only `fingerprint` of it is ever stored. */
export const newToken = () => randomBytes(32).toString("base64url");
export const isToken = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{43}$/.test(value);
/** A token has too many possibilities to be guessed from this. */
export const fingerprint = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const newId = () => randomBytes(8).toString("hex");

/**
 * A name as others will see it, or "" when it can't be one. Characters that
 * nobody sees could make it look like another name or turn the text around.
 */
export function plainName(value: unknown, longest = 40) {
  if (typeof value !== "string") return "";
  const name = value
    .slice(0, 500)
    .normalize("NFC")
    // Two of them join letters in some scripts.
    .replace(/(?![\u200c\u200d\s])\p{C}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(name)
    ? [...name].slice(0, longest).join("").trim()
    : "";
}
