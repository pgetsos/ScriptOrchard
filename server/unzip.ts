import { inflateRawSync } from "node:zlib";

/**
 * Reads the wanted files of a ZIP archive. The sizes an archive states are only
 * claims, so decompression itself stops at `maxBytes` in total.
 */
export function unzip(
  archive: Buffer,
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
  // The end record is 22 bytes plus a comment of up to 64 KB.
  const end = archive.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (end < 0 || archive.length - end < 22) throw Error("Not a ZIP archive");
  const count = archive.readUInt16LE(end + 10);
  if (count > maxFiles) throw Error("Too many files in the archive");
  const files = new Map<string, Buffer>();
  let at = archive.readUInt32LE(end + 16),
    left = maxBytes;
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw Error("Damaged archive");
    const flags = archive.readUInt16LE(at + 8),
      method = archive.readUInt16LE(at + 10),
      packed = archive.readUInt32LE(at + 20),
      nameEnd = at + 46 + archive.readUInt16LE(at + 28),
      local = archive.readUInt32LE(at + 42);
    const name = archive.toString(
      flags & 0x800 ? "utf8" : "latin1",
      at + 46,
      nameEnd,
    );
    at =
      nameEnd + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    if (name.endsWith("/") || !wanted(name)) continue;
    if (flags & 1) throw Error("Encrypted archive");
    const start =
      local +
      30 +
      archive.readUInt16LE(local + 26) +
      archive.readUInt16LE(local + 28);
    const data = archive.subarray(start, start + packed);
    if (data.length !== packed || (method && method !== 8))
      throw Error("Unsupported archive");
    if (!method && packed > left) throw Error("Archive too large");
    // Throws ERR_BUFFER_TOO_LARGE as soon as the output passes the limit.
    const body = method
      ? inflateRawSync(data, { maxOutputLength: Math.max(1, left) })
      : data;
    left -= body.length;
    if (left < 0) throw Error("Archive too large");
    files.set(name, body);
  }
  return files;
}
