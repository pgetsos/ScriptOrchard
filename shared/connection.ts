import type { Message } from "./message.ts";

/**
 * Why another computer could not be reached, or what it answered. The server
 * keeps these sentences in English in its database and its log.
 */
// i18n
export const connection = {
  refused: "Nothing answers at {host}. Check the address and port.",
  unknown: "The name {host} is not known. Check the address.",
  lookup: "The name {host} could not be looked up. Try again later.",
  slowLookup: "The name {host} could not be looked up in time.",
  ended: "{host} ended the connection too early.",
  unreachable: "{host} can’t be reached from this server.",
  late: "{host} did not answer in time.",
  expired: "The certificate of {host} has expired.",
  unsigned: "The certificate of {host} is not signed by a known authority.",
  otherName: "The certificate belongs to another name than {host}.",
  failedCode: "The connection to {host} failed. ({code})",
  failed: "The connection to {host} failed.",
  never: "{host} leads to an address that is never used for such a service.",
  private:
    "{host} is on a private network. Allow private addresses if this service is yours.",
  partly: "{host} did not take the whole file.",
  status: "The address answered with status {status}.",
  storageCode: "The storage answered with {status} {code}.",
  storage: "The storage answered with {status}.",
  older: "Older copies could not be removed. {reason}",
};

const known = Object.values(connection).map((text) => {
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]);
  const parts = text
    .split(/\{\w+\}/)
    .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // Only the reason of another sentence has spaces in it.
  const value = names.includes("reason") ? "(.+)" : "(\\S+)";
  return { text, names, whole: RegExp(`^${parts.join(value)}$`, "s") };
});
/** The pattern and the values of such a sentence. */
export function recognise(said: string): Message | undefined {
  for (const { text, names, whole } of known) {
    const found = whole.exec(said);
    if (found)
      return {
        text,
        values: Object.fromEntries(names.map((x, i) => [x, found[i + 1]])),
      };
  }
  return undefined;
}
