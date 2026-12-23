// What the bytes of a picture say, without decoding it: its kind, its size and
// where it holds notes about the person who took it. The browser reads files
// with this before it sends them, the server once more before it keeps them.

export type PictureKind =
  "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export type PictureFacts = {
  kind: PictureKind;
  /** Pixels, the way the picture is shown. */
  width: number;
  height: number;
  /** How a camera was held, from 1 (upright) to 8. */
  orientation: number;
  /** It has more than one frame. */
  moving: boolean;
};

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));
const starts = (bytes: Uint8Array, ...values: number[]) =>
  values.every((x, i) => bytes[i] === x);

/** The kind of a picture by its first bytes, or "" for anything else. */
export function pictureKind(bytes: Uint8Array): PictureKind | "" {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return "image/png";
  if (starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (/^GIF8[79]a/.test(ascii(bytes, 0, 6))) return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP")
    return "image/webp";
  return "";
}

/** Why a file can't be used as a picture, in words for the person. */
// i18n
const foreign = {
  avif: "AVIF pictures don’t work here. Use a PNG, JPEG, GIF or WebP picture.",
  heic: "HEIC photos don’t work in most browsers. Export the photo as JPEG, or choose “Most Compatible” in the camera settings of the phone.",
  video:
    "This is a video, not a picture. Use a PNG, JPEG, GIF or WebP picture.",
  tiff: "TIFF and raw camera files don’t work here. Use a PNG, JPEG, GIF or WebP picture.",
  bmp: "BMP pictures don’t work here. Use a PNG, JPEG, GIF or WebP picture.",
  pdf: "This is a PDF, not a picture. Use a PNG, JPEG, GIF or WebP picture.",
  svg: "SVG drawings can contain programs, so they don’t work here. Use a PNG, JPEG, GIF or WebP picture.",
  other: "This file is not a picture. Use a PNG, JPEG, GIF or WebP picture.",
};
export function foreignPicture(bytes: Uint8Array) {
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (/^avi[fs]/.test(brand)) return foreign.avif;
    return /^(?:hei|hev|mif1|msf1)/.test(brand) ? foreign.heic : foreign.video;
  }
  if (starts(bytes, 0x49, 0x49, 0x2a, 0) || starts(bytes, 0x4d, 0x4d, 0, 0x2a))
    return foreign.tiff;
  if (starts(bytes, 0x42, 0x4d)) return foreign.bmp;
  if (ascii(bytes, 0, 5) === "%PDF-") return foreign.pdf;
  const text = ascii(bytes, 0, 2000).trimStart();
  return /^(?:\xef\xbb\xbf)?</.test(text) && /<svg[\s>]/i.test(text)
    ? foreign.svg
    : foreign.other;
}

/** The orientation in a block of camera data, which is a small TIFF file. */
function orientationIn(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14) return 1;
  const little = bytes[0] === 0x49;
  if (view.getUint16(2, little) !== 42) return 1;
  const start = view.getUint32(4, little);
  if (start + 2 > bytes.length) return 1;
  const count = Math.min(view.getUint16(start, little), 500);
  for (let i = 0; i < count; i++) {
    const at = start + 2 + i * 12;
    if (at + 12 > bytes.length) break;
    if (view.getUint16(at, little) !== 0x112) continue;
    const value = view.getUint16(at + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}
/** Camera data that says how to turn the picture and nothing else. */
const onlyOrientation = (value: number) => {
  const data = new Uint8Array(26);
  const view = new DataView(data.buffer);
  data.set([0x49, 0x49, 0x2a, 0, 8]);
  // One entry: tag 0x112, one number of 16 bits.
  view.setUint16(8, 1, true);
  view.setUint16(10, 0x112, true);
  view.setUint16(12, 3, true);
  view.setUint32(14, 1, true);
  view.setUint16(18, value, true);
  return data;
};

function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

type Read = PictureFacts & { clean: Uint8Array };

function readJpeg(bytes: Uint8Array): Read | undefined {
  const kept: Uint8Array[] = [];
  let at = 2,
    width = 0,
    height = 0,
    orientation = 1;
  for (;;) {
    // Fill bytes may stand before a marker.
    while (bytes[at] === 0xff && bytes[at + 1] === 0xff) at++;
    if (at + 2 > bytes.length || bytes[at] !== 0xff) return;
    const marker = bytes[at + 1];
    // The end. Phones put more pictures and even videos behind it.
    if (marker === 0xd9) break;
    if (at + 4 > bytes.length) return;
    const size = bytes[at + 2] * 256 + bytes[at + 3];
    let end = at + 2 + size;
    if (size < 2 || end > bytes.length) return;
    const segment = bytes.subarray(at, end);
    let keep = true;
    if (marker >= 0xe0 && marker <= 0xef) {
      const name = ascii(segment, 4, 12);
      keep =
        // The colours, but no small copy of the picture.
        (marker === 0xe0 && name.startsWith("JFIF\0") && size === 16) ||
        (marker === 0xe2 && name.startsWith("ICC_PROFILE\0")) ||
        (marker === 0xee && name.startsWith("Adobe"));
      if (marker === 0xe1 && name.startsWith("Exif\0"))
        orientation = orientationIn(segment.subarray(10));
    } else if (marker === 0xfe) keep = false;
    else if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      height = segment[5] * 256 + segment[6];
      width = segment[7] * 256 + segment[8];
    }
    if (marker === 0xda) {
      // The picture itself runs to the next marker that is not part of it.
      while (
        end < bytes.length &&
        !(
          bytes[end] === 0xff &&
          bytes[end + 1] !== 0 &&
          !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7)
        )
      )
        end++;
      if (end >= bytes.length) {
        // Cut off. Browsers show what is there.
        kept.push(bytes.subarray(at));
        break;
      }
    }
    if (keep) kept.push(bytes.subarray(at, end));
    at = end;
  }
  if (!width || !height) return;
  const turned = orientation > 4;
  if (orientation > 1) {
    const data = onlyOrientation(orientation);
    const head = Uint8Array.from([0xff, 0xe1, 0, data.length + 8]);
    const part = join([head, Uint8Array.from([69, 120, 105, 102, 0, 0]), data]);
    // Behind the part that has to be the first one, if there is any.
    kept.splice(kept[0]?.[1] === 0xe0 ? 1 : 0, 0, part);
  }
  return {
    kind: "image/jpeg",
    width: turned ? height : width,
    height: turned ? width : height,
    orientation,
    moving: false,
    clean: join([bytes.subarray(0, 2), ...kept, Uint8Array.from([0xff, 0xd9])]),
  };
}

/** Parts of a PNG that change how it looks. Every other one is a note. */
const drawn = new Set(
  "tRNS gAMA cHRM sRGB iCCP sBIT bKGD hIST pHYs sPLT cICP mDCV cLLI acTL fcTL fdAT".split(
    " ",
  ),
);
function readPng(bytes: Uint8Array): Read | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept = [bytes.subarray(0, 8)];
  let at = 8,
    moving = false,
    orientation = 1;
  if (bytes.length < 33 || ascii(bytes, 12, 4) !== "IHDR") return;
  for (;;) {
    if (at + 12 > bytes.length) return;
    const end = at + 12 + view.getUint32(at),
      name = ascii(bytes, at + 4, 4);
    if (end > bytes.length || !/^[A-Za-z]{4}$/.test(name)) return;
    if (name === "acTL") moving = true;
    if (name === "eXIf")
      orientation = orientationIn(bytes.subarray(at + 8, end - 4));
    if (/^[A-Z]/.test(name) || drawn.has(name))
      kept.push(bytes.subarray(at, end));
    at = end;
    if (name === "IEND") break;
  }
  return {
    kind: "image/png",
    width: view.getUint32(16),
    height: view.getUint32(20),
    orientation,
    moving,
    clean: join(kept),
  };
}

function readWebp(bytes: Uint8Array): Read | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [];
  let at = 12,
    width = 0,
    height = 0,
    moving = false,
    orientation = 1,
    flags: Uint8Array | undefined;
  const until = Math.min(bytes.length, 8 + view.getUint32(4, true));
  while (at + 8 <= until) {
    const name = ascii(bytes, at, 4),
      size = view.getUint32(at + 4, true),
      body = at + 8,
      end = Math.min(body + size + (size % 2), bytes.length);
    if (body + size > bytes.length) return;
    let part = bytes.subarray(at, end);
    if (name === "VP8X" && size >= 10) {
      part = flags = part.slice();
      width = 1 + bytes[body + 4] + bytes[body + 5] * 256;
      width += bytes[body + 6] * 65536;
      height = 1 + bytes[body + 7] + bytes[body + 8] * 256;
      height += bytes[body + 9] * 65536;
      moving = !!(bytes[body] & 2);
    } else if (name === "VP8 " && size >= 10 && !width) {
      width = view.getUint16(body + 6, true) & 0x3fff;
      height = view.getUint16(body + 8, true) & 0x3fff;
    } else if (name === "VP8L" && size >= 5 && !width) {
      const bits = view.getUint32(body + 1, true);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    } else if (name === "EXIF") {
      const named = ascii(bytes, body, 6) === "Exif\0\0" ? 6 : 0;
      orientation = orientationIn(bytes.subarray(body + named, body + size));
    }
    if (/^(?:VP8[ LX]|ICCP|ANIM|ANMF|ALPH)$/.test(name)) kept.push(part);
    at = end;
  }
  if (!width || !height) return;
  // Without its camera data the file must not promise any.
  if (flags) flags[8] &= ~0x0c;
  if (flags && orientation > 1) {
    const data = onlyOrientation(orientation);
    flags[8] |= 0x08;
    kept.push(join([Uint8Array.from([69, 88, 73, 70, 26, 0, 0, 0]), data]));
  }
  const clean = join([bytes.slice(0, 12), ...kept]);
  new DataView(clean.buffer).setUint32(4, clean.length - 8, true);
  const turned = orientation > 4;
  return {
    kind: "image/webp",
    width: turned ? height : width,
    height: turned ? width : height,
    orientation,
    moving,
    clean,
  };
}

function readGif(bytes: Uint8Array): Read | undefined {
  const colours = (flags: number) =>
    flags & 0x80 ? 3 << ((flags & 7) + 1) : 0;
  /** The place after a row of blocks, each with its length in front. */
  const blocks = (at: number) => {
    while (bytes[at]) at += bytes[at] + 1;
    return at + 1;
  };
  let at = 13 + colours(bytes[10] ?? 0),
    frames = 0;
  const kept = [bytes.subarray(0, at)];
  while (at < bytes.length && bytes[at] !== 0x3b) {
    let end: number,
      keep = true;
    if (bytes[at] === 0x2c) {
      frames++;
      end = blocks(at + 11 + colours(bytes[at + 9] ?? 0));
    } else if (bytes[at] === 0x21) {
      const label = bytes[at + 1];
      end = blocks(at + 2);
      // How often it repeats is worth keeping. Comments and other data are not.
      keep =
        label === 0xf9 ||
        label === 0x01 ||
        (label === 0xff &&
          /^(?:NETSCAPE2\.0|ANIMEXTS1\.0)/.test(ascii(bytes, at + 3, 11)));
    } else return;
    if (end > bytes.length) {
      // Cut off in this part, which browsers show as far as it goes.
      if (keep) kept.push(bytes.subarray(at));
      break;
    }
    if (keep) kept.push(bytes.subarray(at, end));
    at = end;
  }
  if (!frames) return;
  return {
    kind: "image/gif",
    width: bytes[6] + bytes[7] * 256,
    height: bytes[8] + bytes[9] * 256,
    orientation: 1,
    moving: frames > 1,
    clean: join([...kept, Uint8Array.from([0x3b])]),
  };
}

const readers = {
  "image/png": readPng,
  "image/jpeg": readJpeg,
  "image/gif": readGif,
  "image/webp": readWebp,
};
/**
 * The facts of a picture and its bytes without place, time, camera, name of
 * the author, comments and hidden second pictures. Undefined for a damaged
 * file and for anything that is not a picture.
 */
export function readPicture(bytes: Uint8Array): Read | undefined {
  const kind = pictureKind(bytes);
  return kind ? readers[kind](bytes) : undefined;
}
