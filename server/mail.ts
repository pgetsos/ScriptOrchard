// Email through the owner's own mail server. Without SMTP_URL and MAIL_FROM
// nothing is ever sent.
import { log } from "./log.ts";
import { isLocalName } from "./network.ts";

export type MailSettings = { url: string; from: string };
export type Message = { to: string; subject: string; text: string };

/** One plain address, as people type it into a form. */
export const isAddress = (value: string) =>
  value.length <= 254 &&
  /^[^\s"'(),:;<>@[\\\]]+@[^\s"'(),:;<>@[\\\]]+$/.test(value);

/** Checks the settings when the server starts. Never repeats their values. */
export function mailSettings(
  url = "",
  from = "",
  publicUrl = "",
): MailSettings | undefined {
  if (!url && !from) return undefined;
  if (!url || !from)
    // not translated: for the terminal
    throw Error("Set both SMTP_URL and MAIL_FROM to send email, or neither");
  const server = URL.canParse(url) ? new URL(url) : undefined;
  if (!server?.hostname || !/^smtps?:$/.test(server.protocol))
    // not translated: for the terminal
    throw Error("Set SMTP_URL to smtp://user:password@host:port or smtps://…");
  const address = /<([^<>]*)>$/.exec(from)?.[1] ?? from;
  if (!isAddress(address) || /[\r\n]/.test(from))
    // not translated: for the terminal
    throw Error("Set MAIL_FROM to an address, as in Name <name@example.com>");
  if (!publicUrl)
    // not translated: for the terminal
    throw Error("Set PUBLIC_URL too, so that emails can link to this server");
  return { url, from };
}

// i18n
const reasons: Record<string, string> = {
  EAUTH: "The mail server refused the user name or password in SMTP_URL.",
  ENOAUTH: "The mail server asks for a user name and password in SMTP_URL.",
  EENVELOPE: "The mail server refused this address.",
  EMESSAGE: "The mail server refused the message.",
  ETLS: "A safe connection to the mail server wasn’t possible.",
};
/**
 * How to reach the mail server. A password never travels unencrypted, except
 * on this computer. What SMTP_URL says about it, as in ?requireTLS=false, wins.
 */
export function connection(url: string) {
  const { username, hostname } = new URL(url);
  return {
    requireTLS: !!username && !isLocalName(hostname),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    disableFileAccess: true,
    disableUrlAccess: true,
    url,
  };
}
/** Sends a message, or throws an error that people can read. */
export type Send = (message: Message) => Promise<void>;
export function mailer(settings: MailSettings | undefined): Send | undefined {
  if (!settings) return undefined;
  const { url, from } = settings;
  return async ({ to, subject, text }) => {
    const { createTransport } = await import("nodemailer");
    const transport = createTransport(connection(url));
    try {
      await transport.sendMail({
        from,
        to: { name: "", address: to },
        subject: subject.replace(/\s+/g, " "),
        text,
        xMailer: false,
        headers: { "Auto-Submitted": "auto-generated" },
      });
    } catch (e: any) {
      const code = String(e?.code ?? "unknown");
      // The answer of a mail server can repeat the address.
      log("warn", "Email not sent", { code, answer: e?.responseCode });
      throw Error(reasons[code] ?? "The mail server can’t be reached.");
    } finally {
      transport.close();
    }
  };
}
