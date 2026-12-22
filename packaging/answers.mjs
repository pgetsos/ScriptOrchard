// Limits on what the Bridge accepts from the server it is connected to.
import { pipeline, Readable, Transform } from "node:stream";

const megabyte = 1024 * 1024;
export const mediaLimit = 64 * megabyte;
const jsonLimit = 256 * megabyte,
  passLimit = 2048 * megabyte;
// What the server may show inside the page. Anything else becomes a download,
// so a page or script from the server never runs on this computer's address.
const shown =
  /^(application\/(json|x-ndjson|pdf|zip|epub\+zip|octet-stream|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)|text\/(event-stream|plain|markdown)|image\/(png|jpeg|webp|gif)|audio\/[a-z0-9.+-]+) *(;|$)/i;

/** The headers to pass on for a server answer of this type. */
export function safeHeaders(type, disposition) {
  if (!type) return {};
  if (shown.test(type))
    return {
      "Content-Type": type,
      ...(disposition && { "Content-Disposition": disposition }),
    };
  return {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": /^attachment\b/i.test(disposition || "")
      ? disposition
      : "attachment",
  };
}
const tooLarge = () => Error("The server sent more than the bridge accepts.");
/** Reads a whole answer, up to `most` bytes. */
export async function readBody(r, most) {
  if (Number(r.headers.get("content-length")) > most) {
    await r.body?.cancel();
    throw tooLarge();
  }
  const parts = [];
  let size = 0;
  for await (const part of r.body || []) {
    size += part.length;
    if (size > most) throw tooLarge();
    parts.push(part);
  }
  return Buffer.concat(parts);
}
export const readJson = async (r, most = jsonLimit) =>
  JSON.parse((await readBody(r, most)).toString("utf8"));
/** Streams an answer to the browser. A cut connection marks it as incomplete. */
export function passOn(r, res, most = passLimit) {
  if (!r.body) return res.end();
  // Live updates stay open all day.
  const endless = /^text\/event-stream/i.test(
    r.headers.get("content-type") || "",
  );
  let size = 0;
  const limited = new Transform({
    transform(part, _encoding, done) {
      size += part.length;
      if (size > most && !endless) done(tooLarge());
      else done(null, part);
    },
  });
  pipeline(Readable.fromWeb(r.body), limited, res, () => {});
}
