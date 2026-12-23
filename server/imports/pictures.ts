import { createHash } from "node:crypto";
import type { Block, Image } from "../../shared/doc.ts";
import type { Left, MediaFile, Tally } from "../../shared/imports.ts";
import type { Project } from "../../shared/model.ts";
import { scenePictures, sniff } from "../media.ts";

// The pictures of a file. They go to the browser with the project that was
// read, and are stored once the writer has said where it should go.

/** Limits for one file. A picture above them is left out and counted. */
const most = { files: 500, bytes: 48 * 1024 * 1024 };
/** Dots of a line of text on the screen, by which small pictures stay small. */
const line = 600;

type Size = { width: number; height: number };
/** The size in the first bytes of a PNG, JPEG or WebP file. */
function sizeOf(data: Buffer, mime: string): Size | undefined {
  const size = (width: number, height: number) =>
    width && height ? { width, height } : undefined;
  if (mime === "image/png")
    return data.length < 24
      ? undefined
      : size(data.readUInt32BE(16), data.readUInt32BE(20));
  if (mime === "image/webp") {
    if (data.length < 30) return;
    const kind = data.toString("latin1", 12, 16);
    if (kind === "VP8X")
      return size(data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1);
    if (kind === "VP8 ")
      return size(
        data.readUInt16LE(26) & 0x3fff,
        data.readUInt16LE(28) & 0x3fff,
      );
    const bits = data.readUInt32LE(21);
    return size((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return;
    const mark = data[at + 1];
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark >= 0xc0 && mark < 0xd0 && ![0xc4, 0xc8, 0xcc].includes(mark))
      return size(data.readUInt16BE(at + 7), data.readUInt16BE(at + 5));
    at += 2 + data.readUInt16BE(at + 2);
  }
}

export function album(left: Tally<Left>) {
  const files = new Map<string, MediaFile & { bytes: Buffer }>();
  let total = 0;
  return {
    /**
     * Keeps a picture. Without a width, as a share of the text's, it is shown
     * as large as its dots say. Returns nothing if it can't be shown.
     */
    add(bytes: Buffer, title: string, percent?: number): Image | undefined {
      const mime = sniff(bytes),
        size = mime.startsWith("image/") ? sizeOf(bytes, mime) : undefined;
      const checksum = createHash("sha256").update(bytes).digest("hex"),
        id = checksum.slice(0, 32);
      if (
        !size ||
        (!files.has(id) &&
          (files.size >= most.files || total + bytes.length > most.bytes))
      ) {
        left.add("picture", 1, title);
        return;
      }
      if (!files.has(id)) {
        total += bytes.length;
        files.set(id, {
          id,
          title: title.slice(0, 120) || "Picture",
          mime,
          data: "",
          checksum,
          bytes,
        });
      }
      const share = Math.max(
        10,
        Math.round(percent ?? (size.width / line) * 100),
      );
      return {
        type: "image",
        src: "/api/media/" + id,
        ...size,
        // Nearly as wide as the text means as wide.
        ...(share < 96 ? { percent: share } : {}),
      };
    },
    /** The files that the finished project shows. */
    list(p: Project): MediaFile[] {
      const used = scenePictures(p);
      return [...files.values()].flatMap(({ bytes, ...file }) => {
        if (used.has(file.id))
          return [{ ...file, data: bytes.toString("base64") }];
        // It stood where the editor has no place for one, such as a table.
        left.add("picture", 1, file.title);
        return [];
      });
    },
  };
}
export type Album = ReturnType<typeof album>;

/** Blocks with something else, or nothing, in place of each picture. */
export function mapPictures(
  blocks: Block[],
  change: (picture: Image) => Image | undefined,
): Block[] {
  const all = (list: Block[]) => mapPictures(list, change);
  return blocks.flatMap((block): Block[] => {
    switch (block.type) {
      case "image": {
        const picture = change(block);
        if (picture) return [picture];
        return block.caption?.length
          ? [{ type: "paragraph", inline: block.caption }]
          : [];
      }
      case "quote":
        return [{ ...block, blocks: all(block.blocks) }];
      case "list":
        return [{ ...block, items: block.items.map(all) }];
      case "table":
        return [
          {
            ...block,
            rows: block.rows.map((row) =>
              row.map((cell) => ({ ...cell, blocks: all(cell.blocks) })),
            ),
          },
        ];
      default:
        return [block];
    }
  });
}
