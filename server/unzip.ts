import { inflateRawSync } from "node:zlib";

const strict = new TextDecoder("utf-8", { fatal: true });
/** A name as written. Some programs use UTF-8 without saying so. */
function readName(bytes: Uint8Array) {
  try {
    return strict.decode(bytes);
  } catch {
    return Buffer.from(bytes).toString("latin1");
  }
}
/** The files an archive lists, in its order. Folders are left out. */
function* listed(archive: Buffer, maxFiles: number) {
  // The end record is 22 bytes plus a comment of up to 64 KB.
  const end = archive.lastIndexOf("PK\x05\x06", undefined, "latin1");
  if (end < 0 || archive.length - end < 22) throw Error("Not a ZIP archive");
  const count = archive.readUInt16LE(end + 10);
  if (count > maxFiles) throw Error("Too many files in the archive");
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw Error("Damaged archive");
    const start = at + 46,
      nameEnd = start + archive.readUInt16LE(at + 28);
    const file = {
      name: readName(archive.subarray(start, nameEnd)),
      encrypted: !!(archive.readUInt16LE(at + 8) & 1),
      method: archive.readUInt16LE(at + 10),
      packed: archive.readUInt32LE(at + 20),
      local: archive.readUInt32LE(at + 42),
    };
    at =
      nameEnd + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    if (!file.name.endsWith("/")) yield file;
  }
}
/** Files that macOS and Windows add on their own. Nobody misses them. */
export const isSystemFile = (name: string) =>
  /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|\._|Thumbs\.db$|desktop\.ini$)/i.test(
    name,
  );
/** The names of the files in an archive. */
export const zipNames = (archive: Buffer, maxFiles = 20_000) =>
  Array.from(listed(archive, maxFiles), (file) => file.name);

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
  const files = new Map<string, Buffer>();
  let left = maxBytes;
  for (const file of listed(archive, maxFiles)) {
    const { name, method, packed, local } = file;
    if (!wanted(name)) continue;
    if (file.encrypted) throw Error("Encrypted archive");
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
