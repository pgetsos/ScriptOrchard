// Asks the browser for a passkey. The library is loaded with the first use.
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";

import { t } from "./i18n";

const library = () => import("@simplewebauthn/browser");

/** Why this browser can't use passkeys of a site, or undefined if it can. */
export function unsupported(site?: string) {
  if (!window.isSecureContext || !window.PublicKeyCredential)
    return t(
      "This browser can’t use passkeys here. They need HTTPS, or localhost, and an up-to-date browser.",
    );
  const here = location.hostname;
  if (site && here !== site && !here.endsWith("." + site))
    return t(
      "Passkeys of this workspace belong to {site}. Open it at that address to use them.",
      { site },
    );
}

/** What went wrong, in words for the person in front of the device. */
function explain(error: unknown): Error {
  const { name, message } = error as Error;
  if (name === "InvalidStateError")
    return Error("This device already has a passkey for your account.");
  if (name === "NotAllowedError" || name === "AbortError")
    return Error("No passkey was confirmed. Try again when you are ready.");
  if (name === "SecurityError")
    return Error(
      "The browser refused this address. Open the workspace at its usual address.",
    );
  return Error(message || "The passkey could not be used. Try again.");
}
export async function create(options: PublicKeyCredentialCreationOptionsJSON) {
  const { startRegistration } = await library();
  return startRegistration({ optionsJSON: options }).catch((e) => {
    throw explain(e);
  });
}
export async function confirm(options: PublicKeyCredentialRequestOptionsJSON) {
  const { startAuthentication } = await library();
  return startAuthentication({ optionsJSON: options }).catch((e) => {
    throw explain(e);
  });
}

async function post(path: string, data: unknown) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "X-Writer": "1", "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return { status: r.status, reply: await r.json().catch(() => ({})) };
}
/** Signs in with nothing but a passkey. */
export async function signIn() {
  const asked = await post("login/passkey/options", {});
  if (asked.status !== 200)
    throw Error(asked.reply.error || "Try again in a minute.");
  const answer = await confirm(asked.reply);
  const { status, reply } = await post("login/passkey", answer);
  if (status !== 200) throw Error(reply.error || "Try again in a minute.");
}
/** Signs in with a password and a passkey instead of a code. */
export async function signInSecond(name: string, password: string) {
  const first = await post("login", { name, password });
  if (first.status === 200) return;
  if (first.status === 401) throw Error("Check your username and password.");
  if (!first.reply.passkey)
    throw Error(first.reply.error || "Try again in a minute.");
  const passkey = await confirm(first.reply.passkey);
  const { status, reply } = await post("login", { name, password, passkey });
  if (status !== 200) throw Error(reply.error || "Try again in a minute.");
}
