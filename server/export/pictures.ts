import { inflateSync } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import { pictureIds } from "../../shared/doc.ts";
import type { Format } from "../../shared/exports.ts";

// Pictures as exports need them. What a file is, is read from its first bytes:
// names and stored types can be wrong, and one bad picture must not spoil a
// book. Nothing is converted.

const kinds = {
  png: { mime: "image/png", extension: "png" },
  jpeg: { mime: "image/jpeg", extension: "jpg" },
  gif: { mime: "image/gif", extension: "gif" },
  webp: { mime: "image/webp", extension: "webp" },
} as const;
export type Kind = keyof typeof kinds;
export type Picture = {
  /** Its media id, or "cover". */
  id: string;
  kind: Kind;
  mime: string;
  extension: string;
  data: Buffer;
  /** Size in dots, as people see it. */
  width: number;
  height: number;
  /** How a camera was held, from 1 to 8 as in EXIF. 1 is upright. */
  turned: number;
};
/** Why a picture is not in the file. */
export type Reason = "missing" | "damaged" | "large" | "together" | "kind";

/** Limits for one picture, and for all pictures of a file together. */
export const limits = {
  bytes: 20 * 1024 * 1024,
  dots: 50_000_000,
  together: 100 * 1024 * 1024,
  count: 5000,
};
/** The pictures each format can hold. */
export const shows: Record<Format, readonly Kind[]> = {
  epub: ["png", "jpeg", "gif", "webp"],
  pdf: ["png", "jpeg"],
  word: ["png", "jpeg", "gif"],
  screenplay: [],
  finalDraft: [],
  markdown: [],
  chapters: [],
  text: [],
};

const ascii = (data: Buffer, from: number, to: number) =>
  data.toString("latin1", from, to);

/** How the camera was held, from the EXIF part of a JPEG. */
function orientation(part: Buffer) {
  if (ascii(part, 0, 6) !== "Exif\0\0" || part.length < 14) return 1;
  const tiff = part.subarray(6),
    little = ascii(tiff, 0, 2) === "II";
  const short = (at: number) =>
    at + 2 > tiff.length
      ? 0
      : little
        ? tiff.readUInt16LE(at)
        : tiff.readUInt16BE(at);
  const from = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  const count = Math.min(short(from), 200);
  for (let i = 0; i < count; i++) {
    const at = from + 2 + i * 12;
    if (short(at) !== 0x0112) continue;
    const value = short(at + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}
type Size = { width: number; height: number; turned?: number };
function jpegSize(data: Buffer): Size | undefined {
  let turned = 1;
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return;
    const marker = data[at + 1];
    // Any number of these bytes may stand before a marker.
    if (marker === 0xff) {
      at++;
      continue;
    }
    const size = data.readUInt16BE(at + 2);
    if (marker === 0xe1 && turned === 1)
      turned = orientation(data.subarray(at + 4, at + 2 + size));
    // Baseline, extended and progressive. Programs refuse the other kinds.
    if (marker >= 0xc0 && marker <= 0xc2) {
      const height = data.readUInt16BE(at + 5),
        width = data.readUInt16BE(at + 7);
      if (data[at + 4] !== 8 || ![1, 3, 4].includes(data[at + 9])) return;
      return turned > 4
        ? { width: height, height: width, turned }
        : { width, height, turned };
    }
    if (marker === 0xda || marker === 0xd9 || size < 2) return;
    at += size + 2;
  }
}
function webpSize(data: Buffer): Size | undefined {
  if (data.length < 30) return;
  const part = ascii(data, 12, 16);
  if (part === "VP8 ")
    return {
      width: data.readUInt16LE(26) & 0x3fff,
      height: data.readUInt16LE(28) & 0x3fff,
    };
  if (part === "VP8L") {
    const bits = data.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (part === "VP8X")
    return {
      width: data.readUIntLE(24, 3) + 1,
      height: data.readUIntLE(27, 3) + 1,
    };
}
/** What a file is and how large, without reading its dots. */
export function measure(data: Buffer): (Size & { kind: Kind }) | undefined {
  let kind: Kind | undefined, size: Size | undefined;
  if (
    data.length > 32 &&
    data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
  ) {
    kind = "png";
    size = { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  } else if (data.subarray(0, 3).toString("hex") === "ffd8ff") {
    kind = "jpeg";
    size = jpegSize(data);
  } else if (/^GIF8[79]a$/.test(ascii(data, 0, 6)) && data.length > 13) {
    kind = "gif";
    size = { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  } else if (ascii(data, 0, 4) === "RIFF" && ascii(data, 8, 12) === "WEBP") {
    kind = "webp";
    size = webpSize(data);
  }
  return kind && size?.width && size.height ? { kind, ...size } : undefined;
}
/** Whether the dots of a PNG can be unpacked. */
function wholePng(data: Buffer) {
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= data.length;) {
    const size = data.readUInt32BE(at);
    if (ascii(data, at + 4, at + 8) === "IDAT")
      parts.push(data.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  try {
    // At most four channels of two bytes each, and a byte for every row.
    inflateSync(Buffer.concat(parts), { maxOutputLength: limits.dots * 9 });
    return parts.length > 0;
  } catch {
    return false;
  }
}
/** A picture that programs can show, or the reason why there is none. */
export function readPicture(id: string, bytes: Uint8Array): Picture | Reason {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!data.length) return "missing";
  const found = measure(data);
  if (!found) return "damaged";
  const { kind, width, height, turned = 1 } = found;
  if (width * height > limits.dots) return "large";
  if (kind === "png" && !wholePng(data)) return "damaged";
  return { id, kind, ...kinds[kind], data, width, height, turned };
}

type Scenes = {
  acts: readonly {
    chapters: readonly {
      scenes: readonly { html: boolean; body: string }[];
    }[];
  }[];
};
/**
 * The pictures that a manuscript shows, from the media of its project. Files
 * are read one by one, and only while there is room for them.
 */
export function loadPictures(
  db: DatabaseSync,
  book: string,
  { acts }: Scenes,
  format: Format,
) {
  const found = new Map<string, Uint8Array | Reason>();
  if (!shows[format].length) return found;
  const size = db.prepare(
    "SELECT length(body) AS bytes FROM media WHERE book=? AND id=?",
  );
  const read = db.prepare("SELECT body FROM media WHERE book=? AND id=?");
  let room = limits.together;
  const load = (id: string): Uint8Array | Reason => {
    const bytes = size.get(book, id)?.bytes;
    if (typeof bytes !== "number" || !bytes) return "missing";
    if (bytes > limits.bytes) return "large";
    if (bytes > room || found.size >= limits.count) return "together";
    room -= bytes;
    return read.get(book, id)!.body as Uint8Array;
  };
  for (const { chapters } of acts)
    for (const { scenes } of chapters)
      for (const { html, body } of scenes)
        if (html)
          for (const id of pictureIds(body))
            if (!found.has(id)) found.set(id, load(id));
  return found;
}

/** A sentence for one picture, and one for several. "#" is their number. */
const sentences: Record<Reason, readonly [string, string]> = {
  missing: [
    "One picture is missing from this project, so it was left out.",
    "# pictures are missing from this project, so they were left out.",
  ],
  damaged: [
    "One picture is damaged or not a PNG, JPEG, GIF or WebP file, so it was left out.",
    "# pictures are damaged or not PNG, JPEG, GIF or WebP files, so they were left out.",
  ],
  large: [
    "One picture is larger than 20 MB or 50 megapixels, so it was left out.",
    "# pictures are larger than 20 MB or 50 megapixels, so they were left out.",
  ],
  together: [
    "One picture was left out, as the pictures are too large for one file together.",
    "# pictures were left out, as the pictures are too large for one file together.",
  ],
  kind: [
    "One picture was left out, as this kind of file can't show it. Use PNG or JPEG instead.",
    "# pictures were left out, as this kind of file can't show them. Use PNG or JPEG instead.",
  ],
};
/** What was left out of a file, for its writer. */
export const leftOut = (reasons: ReadonlyMap<string, Reason>) => {
  const counts = new Map<Reason, number>();
  for (const reason of reasons.values())
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts]
    .map(([reason, n]) =>
      n === 1
        ? sentences[reason][0]
        : sentences[reason][1].replace("#", "" + n),
    )
    .join(" ");
};
