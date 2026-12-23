import { Inflate } from "fflate";

// ZIP files from strangers, in the browser. server/unzip.ts does the same with
// the faster zlib of Node.

const table = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});
function checksum(bytes: Uint8Array) {
  let sum = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    sum = (sum >>> 8) ^ table[(sum ^ bytes[i]) & 255];
  return ~sum >>> 0;
}
const tooLarge = () =>
  Error("This file holds more data than can be read at once.");
/** Unpacks one file and stops as soon as it gets larger than it may. */
function inflate(data: Uint8Array, most: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const stream = new Inflate((part) => {
    size += part.length;
    if (size > most) throw tooLarge();
    parts.push(part);
  });
  // A step of 16 KB can't grow beyond 17 MB before the size is looked at.
  const step = 16384;
  for (let at = 0; at < data.length; at += step)
    stream.push(data.subarray(at, at + step), at + step >= data.length);
  const out = new Uint8Array(size);
  let to = 0;
  for (const part of parts) {
    out.set(part, to);
    to += part.length;
  }
  return out;
}
export const isZip = (bytes: Uint8Array) =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
/**
 * Reads the wanted files of a ZIP archive. The sizes an archive states are
 * only claims, so unpacking itself stops at `maxBytes` in total.
 */
export function unzip(
  bytes: Uint8Array,
  {
    wanted,
    maxBytes,
    maxFiles,
  }: {
    wanted: (name: string) => boolean;
    maxBytes: number;
    maxFiles: number;
  },
) {
  const damaged = () => Error("This file is damaged, so it can’t be read.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const short = (at: number) => view.getUint16(at, true),
    long = (at: number) => view.getUint32(at, true);
  const files = new Map<string, Uint8Array>();
  try {
    // The end record is 22 bytes plus a comment of up to 64 KB.
    let end = bytes.length - 22;
    const first = Math.max(0, end - 65535);
    while (end >= first && long(end) !== 0x06054b50) end--;
    if (end < first) throw damaged();
    const count = short(end + 10);
    if (count > maxFiles) throw tooLarge();
    let at = long(end + 16),
      left = maxBytes;
    for (let i = 0; i < count; i++) {
      if (long(at) !== 0x02014b50) throw damaged();
      const flags = short(at + 8),
        method = short(at + 10),
        sum = long(at + 16),
        packed = long(at + 20),
        nameEnd = at + 46 + short(at + 28),
        local = long(at + 42);
      const name = new TextDecoder(flags & 0x800 ? "utf-8" : "latin1").decode(
        bytes.subarray(at + 46, nameEnd),
      );
      at = nameEnd + short(at + 30) + short(at + 32);
      if (name.endsWith("/") || !wanted(name)) continue;
      if (flags & 1)
        throw Error("This file is protected with a password. Remove it first.");
      const start = local + 30 + short(local + 26) + short(local + 28);
      const data = bytes.subarray(start, start + packed);
      if (data.length !== packed || (method && method !== 8)) throw damaged();
      if (!method && packed > left) throw tooLarge();
      const body = method ? inflate(data, left) : data.slice();
      if (checksum(body) !== sum) throw damaged();
      left -= body.length;
      files.set(name, body);
    }
  } catch (e) {
    // Positions outside the file, and data that is no DEFLATE stream.
    if (e instanceof RangeError || (e as { code?: number }).code !== undefined)
      throw damaged();
    throw e;
  }
  return files;
}
